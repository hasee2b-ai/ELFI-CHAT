import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { PrismaClient } from "../../../generated/prisma/index.js";
import type { PrismaConversationRepository } from "../../conversations/infrastructure/prisma-conversation-repository.js";
import { PersistenceError } from "../../conversations/application/contracts.js";
import type { PublicModel } from "../../generation/application/contracts.js";
import { handlePreparedGenerationStream } from "../../generation/presentation/sse-transport.js";
import { AuthError, unavailable } from "../application/policy.js";
import type {
  Authentication,
  SessionIdentity,
} from "../application/authentication.js";
import type { AuthenticatedGeneration } from "../infrastructure/authenticated-generation.js";
import { emptyBody, readSessionCookie, sessionCookie } from "./auth-http.js";

export const authenticatedServices = Symbol("authenticated services");
type HttpRequest = Request & { requestId?: string };
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthenticatedServices {
  auth: Authentication;
  client: PrismaClient;
  conversations: PrismaConversationRepository;
  secure: boolean;
  registration: boolean;
  executor?: AuthenticatedGeneration;
  model?: PublicModel;
  onApplicationShutdown(): Promise<void>;
}

@Controller("v1")
export class AuthenticatedController {
  constructor(
    @Inject(authenticatedServices)
    private readonly services: AuthenticatedServices,
  ) {}

  private token(request: Request): string | undefined {
    return readSessionCookie(request.headers.cookie, this.services.secure);
  }

  private async identity(request: Request): Promise<SessionIdentity> {
    try {
      return await this.services.auth.require(this.token(request));
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw unavailable();
    }
  }

  private summary(identity: SessionIdentity) {
    return {
      email: identity.email,
      idleExpiresAt: identity.idleExpiresAt,
      absoluteExpiresAt: identity.absoluteExpiresAt,
      generationAvailable: Boolean(
        identity.generationEnabled &&
        this.services.executor?.allows(identity.principalId),
      ),
    };
  }

  @Post("auth/register")
  @HttpCode(202)
  async register(@Body() body: unknown, @Req() request: Request) {
    if (!this.services.registration) throw notFound();
    await this.services.auth.register(
      body,
      request.socket.remoteAddress ?? "unknown",
    );
    return { data: { message: "Registration request received." } };
  }

  @Get("auth/registration")
  registration() {
    return { data: { enabled: this.services.registration } };
  }

  @Post("auth/login")
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { token, identity } = await this.services.auth.login(
      body,
      request.socket.remoteAddress ?? "unknown",
      this.token(request),
    );
    response.setHeader(
      "Set-Cookie",
      sessionCookie(this.services.secure, token, identity.absoluteExpiresAt),
    );
    return { data: this.summary(identity) };
  }

  @Get("auth/session")
  async current(@Req() request: Request) {
    return { data: this.summary(await this.identity(request)) };
  }

  @Post("auth/session/renew")
  @HttpCode(200)
  async renew(@Body() body: unknown, @Req() request: Request) {
    emptyBody(body);
    return {
      data: this.summary(await this.services.auth.renew(this.token(request))),
    };
  }

  @Post("auth/logout")
  @HttpCode(204)
  async logout(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    emptyBody(body);
    await this.services.auth.logout(this.token(request));
    response.setHeader("Set-Cookie", sessionCookie(this.services.secure, ""));
  }

  @Get("models")
  async models(@Req() request: Request) {
    const identity = await this.identity(request);
    return {
      data: {
        models:
          identity.generationEnabled &&
          this.services.executor?.allows(identity.principalId) &&
          this.services.model
            ? [this.services.model]
            : [],
      },
    };
  }

  @Get("conversations")
  async list(@Req() request: Request, @Query() query: Record<string, unknown>) {
    const { principalId } = await this.identity(request);
    const limit = pageLimit(query.limit);
    if (
      Object.keys(query).some((key) => key !== "limit" && key !== "cursor") ||
      (query.cursor !== undefined &&
        (typeof query.cursor !== "string" ||
          !/^[\w-]{1,160}$/.test(query.cursor)))
    )
      throw invalidQuery();
    try {
      return {
        data: await this.services.conversations.list(
          principalId,
          limit,
          query.cursor,
        ),
      };
    } catch (error) {
      if (error instanceof PersistenceError && error.code === "CONFLICT")
        throw invalidQuery();
      throw error;
    }
  }

  @Get("conversations/:id")
  async conversation(
    @Req() request: Request,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    if (query.before !== undefined) throw invalidQuery();
    return this.messages(request, id, query);
  }

  @Get("conversations/:id/messages")
  async messages(
    @Req() request: Request,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ) {
    const { principalId } = await this.identity(request);
    if (!uuid.test(id)) throw notFound();
    if (Object.keys(query).some((key) => key !== "limit" && key !== "before"))
      throw invalidQuery();
    const before =
      query.before === undefined ? undefined : positiveInteger(query.before);
    const data = await this.services.conversations.get(
      principalId,
      id,
      pageLimit(query.limit),
      before,
    );
    if (!data) throw notFound();
    return { data };
  }

  @Get("runs/:id")
  async run(@Req() request: Request, @Param("id") id: string) {
    return {
      data: await this.ownedRun((await this.identity(request)).principalId, id),
    };
  }

  @Post("runs/:id/cancel")
  @HttpCode(204)
  async cancel(
    @Req() request: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    emptyBody(body);
    const { principalId } = await this.identity(request);
    await this.ownedRun(principalId, id);
    this.services.executor?.cancel(principalId, id);
  }

  private async ownedRun(ownerId: string, id: string) {
    if (!uuid.test(id)) throw notFound();
    const run = await this.services.client.generationRun.findFirst({
      where: { id, ownerId },
      select: {
        id: true,
        conversationId: true,
        status: true,
        modelId: true,
        reasoningEffort: true,
        acceptedAt: true,
        startedAt: true,
        finishedAt: true,
        firstTextLatencyMs: true,
        totalDurationMs: true,
        inputTokens: true,
        outputTokens: true,
        totalTokens: true,
      },
    });
    if (!run) throw notFound();
    return run;
  }

  @Post("runs")
  async generate(
    @Req() request: HttpRequest,
    @Res() response: Response,
    @Body() body: unknown,
  ) {
    const identity = await this.identity(request);
    const executor = this.services.executor;
    if (!executor?.allows(identity.principalId) || !identity.generationEnabled)
      throw new AuthError(
        403,
        "GENERATION_DISABLED",
        "Generation is unavailable for this account.",
      );
    const { session, persistence } = await executor.generation.begin(
      body,
      identity.principalId,
      request.headers["idempotency-key"],
    );
    const untrack = executor.track(identity.id, identity.principalId, session);
    let ended = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let deadline = Math.min(
      identity.idleExpiresAt.getTime(),
      identity.absoluteExpiresAt.getTime(),
    );
    const check = async () => {
      const current = await this.identity(request);
      if (
        current.id !== identity.id ||
        !current.generationEnabled ||
        !executor.allows(current.principalId)
      )
        session.cancel();
      deadline = Math.min(
        current.idleExpiresAt.getTime(),
        current.absoluteExpiresAt.getTime(),
      );
    };
    const armExpiry = () => {
      clearTimeout(expiry);
      if (ended) return;
      expiry = setTimeout(
        () => session.cancel(),
        Math.max(0, deadline - Date.now()),
      );
      expiry.unref();
    };
    const schedule = () => {
      if (ended) return;
      const wait = Math.min(5_000, Math.max(0, deadline - Date.now()));
      timer = setTimeout(() => {
        if (Date.now() >= deadline) {
          session.cancel();
          return;
        }
        void check().then(
          () => {
            armExpiry();
            schedule();
          },
          () => session.cancel(),
        );
      }, wait);
      timer.unref();
    };
    try {
      await check().catch(() => session.cancel());
      armExpiry();
      schedule();
      await handlePreparedGenerationStream(
        session,
        request,
        response,
        executor.limits,
        request.requestId ?? "unknown",
        persistence,
        true,
      );
    } finally {
      ended = true;
      clearTimeout(timer);
      clearTimeout(expiry);
      untrack();
    }
  }
}

function notFound() {
  return new AuthError(404, "NOT_FOUND", "Resource not found.");
}

function invalidQuery() {
  return new AuthError(400, "INVALID_QUERY", "Invalid pagination parameters.");
}

function positiveInteger(value: unknown): number {
  if (
    typeof value !== "string" ||
    !/^[1-9][0-9]{0,9}$/.test(value) ||
    Number(value) > 2_147_483_647
  )
    throw invalidQuery();
  return Number(value);
}

function pageLimit(value: unknown): number {
  if (value === undefined) return 20;
  const limit = positiveInteger(value);
  if (limit > 50) throw invalidQuery();
  return limit;
}
