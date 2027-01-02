import { imageLimits } from "../../conversations/application/image-policy.js";
import { normalizeImage } from "../../conversations/infrastructure/normalize-image.js";
import type { PrismaImageStore } from "../../conversations/infrastructure/prisma-image-store.js";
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
  LoginStage,
  SessionIdentity,
} from "../application/authentication.js";
import { loginDiagnostic } from "./login-diagnostic.js";
import type { AuthenticatedExecutor } from "../application/authenticated-executor.js";
import { emptyBody, readSessionCookie, sessionCookie } from "./auth-http.js";
import { throttlePeer } from "./remote-ingress.js";
import {
  uploadChunkBytes,
  type ImageUploadStore,
} from "../infrastructure/image-upload-store.js";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseConversationUpdate } from "../../conversations/application/conversation-update.js";
import {
  exportDisposition,
  serializeConversationExport,
} from "../../conversations/application/conversation-export.js";

export const authenticatedServices = Symbol("authenticated services");
type HttpRequest = Request & { requestId?: string };
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthenticatedServices {
  auth: Authentication;
  client: PrismaClient;
  images: PrismaImageStore;
  uploads?: ImageUploadStore;
  conversations: PrismaConversationRepository;
  secure: boolean;
  registration: boolean;
  executor?: AuthenticatedExecutor;
  models: readonly PublicModel[];
  onApplicationShutdown(): Promise<void>;
  beforeApplicationShutdown(): void;
}

@Controller("v1")
export class AuthenticatedController {
  constructor(
    @Inject(authenticatedServices)
    private readonly services: AuthenticatedServices,
  ) {}

  private uploadsInFlight = 0;
  private uploadWindow = 0;
  private uploadAttempts = 0;
  private downloadsInFlight = 0;

  @Post("attachments")
  async uploadImage(@Req() request: Request) {
    if (this.services.uploads) throw notFound();
    const { principalId } = await this.identity(request);
    const size = Number(request.headers["content-length"]);
    if (
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > imageLimits.fileBytes ||
      request.headers["content-encoding"] ||
      request.headers["transfer-encoding"]
    )
      throw new AuthError(
        413,
        "INVALID_IMAGE",
        "Choose a JPEG or PNG image up to 5 MiB.",
      );
    const now = Date.now();
    if (now >= this.uploadWindow) {
      this.uploadWindow = now + 60_000;
      this.uploadAttempts = 0;
    }
    if (this.uploadsInFlight >= 2 || this.uploadAttempts >= 30)
      throw new AuthError(
        429,
        "UPLOAD_LIMIT",
        "Too many uploads. Try again shortly.",
      );
    this.uploadsInFlight++;
    this.uploadAttempts++;
    const timeout = setTimeout(() => request.destroy(), 15_000);
    try {
      const bytes = Buffer.alloc(size);
      let used = 0;
      for await (const chunk of request as AsyncIterable<unknown>) {
        if (!Buffer.isBuffer(chunk) || used + chunk.length > size)
          throw new AuthError(
            413,
            "INVALID_IMAGE",
            "The upload exceeded the image size limit.",
          );
        chunk.copy(bytes, used);
        used += chunk.length;
      }
      if (used !== size)
        throw new AuthError(400, "INVALID_IMAGE", "The upload was incomplete.");
      clearTimeout(timeout);
      const rawName = request.headers["x-elfi-filename"];
      let name = "image";
      if (typeof rawName === "string" && rawName.length <= 1024) {
        try {
          name = decodeURIComponent(rawName);
        } catch {
          /* Use a safe generic filename. */
        }
      }
      const image = await normalizeImage(bytes, name).catch(() => {
        throw new AuthError(
          400,
          "INVALID_IMAGE",
          "Choose a valid, non-animated JPEG or PNG within the image limits.",
        );
      });
      await this.identity(request);
      const saved = await this.services.images.stage(principalId, image);
      if (!saved)
        throw new AuthError(
          429,
          "IMAGE_STORAGE_LIMIT",
          "Your private image storage limit was reached.",
        );
      return { data: saved };
    } finally {
      clearTimeout(timeout);
      this.uploadsInFlight--;
    }
  }

  private uploadStore(id?: string) {
    if (!this.services.uploads || (id !== undefined && !uuid.test(id)))
      throw notFound();
    return this.services.uploads;
  }

  @Post("uploads")
  async createUpload(@Req() request: Request, @Body() body: unknown) {
    const { principalId } = await this.identity(request);
    const uploads = this.uploadStore();
    if (
      !body ||
      typeof body !== "object" ||
      Object.keys(body).length !== 2 ||
      !("size" in body) ||
      typeof body.size !== "number" ||
      !Number.isSafeInteger(body.size) ||
      body.size < 1 ||
      body.size > imageLimits.fileBytes ||
      !("filename" in body) ||
      typeof body.filename !== "string" ||
      body.filename.length > 240 ||
      body.filename.includes("\0")
    )
      throw new AuthError(
        400,
        "INVALID_IMAGE",
        "Choose a JPEG or PNG image up to 5 MiB.",
      );
    await this.services.images.cleanup(1);
    return {
      data: await uploads.create(
        principalId,
        body.size,
        Buffer.from(body.filename).toString("utf8"),
      ),
    };
  }

  @Post("uploads/:id/chunks/:position")
  @HttpCode(204)
  async uploadChunk(
    @Req() request: Request,
    @Param("id") id: string,
    @Param("position") position: string,
  ) {
    const { principalId } = await this.identity(request);
    const uploads = this.uploadStore(id);
    const size = Number(request.headers["content-length"]);
    if (
      !/^[0-2]$/.test(position) ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > uploadChunkBytes ||
      request.headers["transfer-encoding"] ||
      request.headers["content-encoding"]
    )
      throw new AuthError(
        413,
        "INVALID_IMAGE",
        "The image chunk is not allowed.",
      );
    if (this.uploadsInFlight >= 8)
      throw new AuthError(
        429,
        "UPLOAD_LIMIT",
        "Too many uploads. Try again shortly.",
        2,
      );
    this.uploadsInFlight++;
    const timeout = setTimeout(() => request.destroy(), 15_000);
    try {
      const bytes = Buffer.alloc(size);
      let used = 0;
      for await (const chunk of request as AsyncIterable<unknown>) {
        if (!Buffer.isBuffer(chunk) || used + chunk.length > size)
          throw new AuthError(
            413,
            "INVALID_IMAGE",
            "The upload exceeded the image size limit.",
          );
        chunk.copy(bytes, used);
        used += chunk.length;
      }
      if (used !== size)
        throw new AuthError(400, "INVALID_IMAGE", "The upload was incomplete.");
      await this.identity(request);
      await uploads.put(principalId, id, Number(position), bytes);
    } finally {
      clearTimeout(timeout);
      this.uploadsInFlight--;
    }
  }

  @Post("uploads/:id/finalize")
  async completeUpload(
    @Req() request: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { principalId } = await this.identity(request);
    emptyBody(body);
    if (this.normalizationsInFlight >= 2)
      throw new AuthError(
        429,
        "UPLOAD_LIMIT",
        "Too many uploads. Try again shortly.",
        2,
      );
    this.normalizationsInFlight++;
    try {
      return {
        data: await this.uploadStore(id).finalize(principalId, id, () =>
          this.identity(request),
        ),
      };
    } finally {
      this.normalizationsInFlight--;
    }
  }

  private normalizationsInFlight = 0;

  @Post("uploads/:id/cancel")
  @HttpCode(204)
  async cancelUpload(
    @Req() request: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { principalId } = await this.identity(request);
    emptyBody(body);
    await this.uploadStore(id).cancel(principalId, id);
  }

  @Get("attachments/:id")
  async image(
    @Req() request: Request,
    @Param("id") id: string,
    @Res() response: Response,
  ) {
    const { principalId } = await this.identity(request);
    if (!uuid.test(id)) throw notFound();
    if (this.downloadsInFlight >= 8)
      throw new AuthError(
        429,
        "IMAGE_READ_LIMIT",
        "Image delivery is busy. Try again shortly.",
        1,
      );
    this.downloadsInFlight++;
    let streaming = false;
    const release = () => {
      this.downloadsInFlight--;
    };
    try {
      const image = await this.services.images.read(principalId, id);
      if (!image) throw notFound();
      if (response.destroyed) return;
      response.setHeader("Cache-Control", "private, no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.once("close", release);
      streaming = true;
      if (this.services.uploads) {
        response.type(image.mediaType);
        const bytes = image.bytes;
        await pipeline(
          Readable.from(
            (function* () {
              for (let offset = 0; offset < bytes.length; offset += 64 * 1024)
                yield bytes.subarray(offset, offset + 64 * 1024);
            })(),
          ),
          response,
        );
        return;
      }
      response
        .type(image.mediaType)
        .send(
          Buffer.from(
            image.bytes.buffer,
            image.bytes.byteOffset,
            image.bytes.byteLength,
          ),
        );
    } catch (error) {
      if (streaming && !response.destroyed) {
        response.removeListener("close", release);
        streaming = false;
      }
      throw error;
    } finally {
      if (!streaming) release();
    }
  }

  @Post("attachments/:id/remove")
  @HttpCode(204)
  async removeImage(
    @Req() request: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { principalId } = await this.identity(request);
    emptyBody(body);
    if (
      !uuid.test(id) ||
      !(await this.services.images.discard(principalId, id)).count
    )
      throw notFound();
  }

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

  private async generationAvailable(
    identity: SessionIdentity,
  ): Promise<boolean> {
    const executor = this.services.executor;
    return (
      identity.generationEnabled &&
      !!executor?.allows(identity.principalId) &&
      ((await executor.availableForRequests?.()) ?? true)
    );
  }

  private async summary(identity: SessionIdentity) {
    return {
      email: identity.email,
      idleExpiresAt: identity.idleExpiresAt,
      absoluteExpiresAt: identity.absoluteExpiresAt,
      generationAvailable: await this.generationAvailable(identity),
    };
  }

  @Post("auth/register")
  @HttpCode(202)
  async register(@Body() body: unknown, @Req() request: Request) {
    if (!this.services.registration) throw notFound();
    await this.services.auth.register(body, throttlePeer(request));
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
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    let stage: LoginStage | "request" | "session-response" = "request";
    const started = performance.now();
    try {
      const { token, identity } = await this.services.auth.login(
        body,
        throttlePeer(request),
        this.token(request),
        (current) => {
          stage = current;
        },
      );
      stage = "session-response";
      response.setHeader(
        "Set-Cookie",
        sessionCookie(this.services.secure, token, identity.absoluteExpiresAt),
      );
      return { data: await this.summary(identity) };
    } catch (error) {
      const diagnostic = loginDiagnostic(
        error,
        stage,
        request.requestId,
        performance.now() - started,
      );
      if (diagnostic) process.stderr.write(JSON.stringify(diagnostic) + "\n");
      throw error;
    }
  }

  @Get("auth/session")
  async current(@Req() request: Request) {
    return { data: await this.summary(await this.identity(request)) };
  }

  @Post("auth/session/renew")
  @HttpCode(200)
  async renew(@Body() body: unknown, @Req() request: Request) {
    emptyBody(body);
    return {
      data: await this.summary(
        await this.services.auth.renew(this.token(request)),
      ),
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
    if (!(await this.generationAvailable(identity)))
      return { data: { models: [] } };
    const account = await this.services.client.userAccount.findUnique({
      where: { principalId: identity.principalId },
      select: { preferredModelId: true },
    });
    return {
      data: {
        models: this.services.models.map((model) => ({
          ...model,
          ...(model.id === account?.preferredModelId
            ? { preferred: true }
            : {}),
        })),
      },
    };
  }

  @Post("models/preference")
  @HttpCode(204)
  async preferModel(@Req() request: Request, @Body() body: unknown) {
    const identity = await this.identity(request);
    if (
      !identity.generationEnabled ||
      !this.services.executor?.allows(identity.principalId)
    )
      throw notFound();
    if (
      !body ||
      typeof body !== "object" ||
      Object.keys(body).length !== 1 ||
      !("modelId" in body) ||
      typeof body.modelId !== "string" ||
      !this.services.models.some((model) => model.id === body.modelId)
    )
      throw new AuthError(
        400,
        "UNSUPPORTED_CAPABILITY",
        "This model is unavailable.",
      );
    await this.services.client.userAccount.update({
      where: { principalId: identity.principalId },
      data: { preferredModelId: body.modelId },
    });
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
          true,
        ),
      };
    } catch (error) {
      if (error instanceof PersistenceError && error.code === "CONFLICT")
        throw invalidQuery();
      throw error;
    }
  }

  @Post("conversations/search")
  @HttpCode(200)
  async searchConversations(
    @Req() request: Request,
    @Body() query: Record<string, unknown> | null,
  ) {
    const { principalId } = await this.identity(request);
    if (!query || typeof query !== "object" || Array.isArray(query))
      throw invalidQuery();
    const text = typeof query.q === "string" ? query.q.trim() : "";
    if (
      !text ||
      Array.from(text).length > 120 ||
      /[\p{Cc}\uD800-\uDFFF]/u.test(text) ||
      Object.keys(query).some((key) => !["q", "cursor"].includes(key)) ||
      (query.cursor !== undefined &&
        (typeof query.cursor !== "string" ||
          !/^[\w-]{1,160}$/.test(query.cursor)))
    )
      throw invalidQuery();
    try {
      return {
        data: await this.services.conversations.search(
          principalId,
          text,
          20,
          query.cursor,
        ),
      };
    } catch (error: unknown) {
      if (error instanceof PersistenceError && error.code === "CONFLICT")
        throw invalidQuery();
      throw new AuthError(
        503,
        "CONVERSATION_SEARCH_UNAVAILABLE",
        "Search is temporarily unavailable.",
      );
    }
  }

  @Get("conversations/:id/export")
  async exportConversation(
    @Req() request: Request,
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ) {
    const { principalId } = await this.identity(request);
    if (!uuid.test(id)) throw notFound();
    const format = query.format;
    if (
      Object.keys(query).length !== 1 ||
      (format !== "md" && format !== "txt")
    )
      throw invalidQuery();
    const result = await this.services.conversations.exportConversation(
      principalId,
      id,
    );
    if (!result) throw notFound();
    if (result === "oversized")
      throw new AuthError(
        413,
        "CONVERSATION_EXPORT_TOO_LARGE",
        "This conversation exceeds the export limit.",
      );
    response.setHeader(
      "Content-Type",
      format === "md"
        ? "text/markdown; charset=utf-8"
        : "text/plain; charset=utf-8",
    );
    response.setHeader(
      "Content-Disposition",
      exportDisposition(result.title, format),
    );
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.send(serializeConversationExport(result, format));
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

  @Post("conversations/:id/update")
  @HttpCode(200)
  async updateConversation(
    @Req() request: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { principalId } = await this.identity(request);
    if (!uuid.test(id)) throw notFound();
    const change = parseConversationUpdate(body);
    if (!change)
      throw new AuthError(
        400,
        "INVALID_CONVERSATION_UPDATE",
        "Enter a title of 1 to 120 characters or select a pin state.",
      );
    const result = await this.services.conversations.updateConversation(
      principalId,
      id,
      change,
    );
    if (!result) throw notFound();
    return { data: result };
  }

  @Post("conversations/:id/delete")
  @HttpCode(204)
  async deleteConversation(
    @Req() request: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { principalId } = await this.identity(request);
    if (!uuid.test(id)) throw notFound();
    emptyBody(body);
    const outcome = await this.services.conversations.deleteConversation(
      principalId,
      id,
    );
    if (outcome === "missing") throw notFound();
    if (outcome === "active")
      throw new AuthError(
        409,
        "CONVERSATION_ACTIVE",
        "Stop the current response or wait for it to finish before deleting.",
      );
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
    const { principalId } = await this.identity(request);
    const record = await this.ownedRun(principalId, id);
    if (this.services.executor?.reconcile) {
      await this.services.executor.reconcile();
      return { data: await this.ownedRun(principalId, id) };
    }
    return { data: record };
  }

  @Post("runs/:id/cancel")
  @HttpCode(204)
  async cancel(
    @Req() request: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    emptyBody(body);
    const { principalId, id: sessionId } = await this.identity(request);
    await this.ownedRun(principalId, id);
    await this.services.executor?.cancel(principalId, id, sessionId);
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
        safeErrorCode: true,
        firstTextLatencyMs: true,
        totalDurationMs: true,
        inputTokens: true,
        outputTokens: true,
        totalTokens: true,
        reasoningTokens: true,
        cachedTokens: true,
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
    const { session, persistence, cleanup } = await executor.begin(
      body,
      identity,
      request.headers["idempotency-key"],
    );
    const stream = () =>
      handlePreparedGenerationStream(
        session,
        request,
        response,
        executor.limits,
        request.requestId ?? "unknown",
        persistence,
        true,
        executor.reconcile ? cleanup : undefined,
      );
    if (executor.reconcile) {
      await stream();
      return;
    }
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
        session.cancel("session_invalid");
      deadline = Math.min(
        current.idleExpiresAt.getTime(),
        current.absoluteExpiresAt.getTime(),
      );
    };
    const armExpiry = () => {
      clearTimeout(expiry);
      if (ended) return;
      expiry = setTimeout(
        () => session.cancel("session_invalid"),
        Math.max(0, deadline - Date.now()),
      );
      expiry.unref();
    };
    const schedule = () => {
      if (ended) return;
      const wait = Math.min(5_000, Math.max(0, deadline - Date.now()));
      timer = setTimeout(() => {
        if (Date.now() >= deadline) {
          session.cancel("session_invalid");
          return;
        }
        void check().then(
          () => {
            armExpiry();
            schedule();
          },
          () => session.cancel("session_invalid"),
        );
      }, wait);
      timer.unref();
    };
    try {
      await check().catch(() => session.cancel("session_invalid"));
      armExpiry();
      schedule();
      await stream();
    } finally {
      ended = true;
      clearTimeout(timer);
      clearTimeout(expiry);
      await cleanup();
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
