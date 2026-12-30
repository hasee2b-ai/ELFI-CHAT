import { PrismaImageStore } from "../conversations/infrastructure/prisma-image-store.js";
import { randomBytes } from "node:crypto";
import { Module } from "@nestjs/common";
import type { DynamicModule } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/index.js";
import type { Environment } from "../../config/environment.js";
import { PrismaConversationRepository } from "../conversations/infrastructure/prisma-conversation-repository.js";
import type {
  AIProvider,
  ModelCatalog,
  PublicModel,
} from "../generation/application/contracts.js";
import type { GenerationLimits } from "../generation/application/validation.js";
import { Authentication } from "./application/authentication.js";
import {
  authSettings,
  pilotQuotaOverrides,
} from "./infrastructure/auth-config.js";
import { AuthenticatedGeneration } from "./infrastructure/authenticated-generation.js";
import {
  executionMode,
  hostedSyntheticDatabase,
} from "./infrastructure/execution-mode.js";
import { RequestScopedGeneration } from "./infrastructure/request-scoped-generation.js";
import {
  syntheticCatalog,
  syntheticDailyLimit,
  syntheticDelay,
} from "./infrastructure/request-execution-fixture.js";
import { authGenerationPolicy } from "./infrastructure/auth-generation-policy.js";
import type { AuthenticatedExecutor } from "./application/authenticated-executor.js";
import { PasswordHasher } from "./infrastructure/password-hasher.js";
import { PrismaAuthRepository } from "./infrastructure/prisma-auth-repository.js";
import { PrismaAuthThrottle } from "./infrastructure/prisma-auth-throttle.js";
import { ImageUploadStore } from "./infrastructure/image-upload-store.js";
import {
  AuthenticatedController,
  authenticatedServices,
} from "./presentation/authenticated-controller.js";
import type { AuthenticatedServices } from "./presentation/authenticated-controller.js";

export interface ExecutionSettings {
  provider: AIProvider;
  catalog: ModelCatalog;
  publicModel: PublicModel;
  publicModels?: readonly PublicModel[];
  dailyLimit: number | null;
  disableRollingQuota?: boolean;
  limits?: GenerationLimits;
  allowedPrincipalId?: string;
}

@Module({})
export class AuthenticatedModule {
  static async configure(
    environment: Environment,
    values: NodeJS.ProcessEnv,
    execution?: ExecutionSettings,
    blockedPasswords?: ReadonlySet<string>,
  ): Promise<DynamicModule> {
    const { secure, registration } = authSettings(environment, values);
    const mode = executionMode(environment, values, execution !== undefined);
    const requestScoped = mode !== "persistent";
    const overrides = pilotQuotaOverrides(
      values,
      Boolean(execution?.allowedPrincipalId),
    );
    if (
      (execution?.dailyLimit === null || execution?.disableRollingQuota) &&
      (environment.nodeEnv !== "development" ||
        secure ||
        registration ||
        environment.webOrigin !== "http://127.0.0.1:3000" ||
        !execution?.allowedPrincipalId ||
        !overrides.disableDailyQuota ||
        (execution.disableRollingQuota && !overrides.disableRollingQuota))
    )
      throw new Error(
        "Generation quota overrides require a restricted loopback development account",
      );
    const client = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: environment.databaseUrl,
        max: requestScoped ? 2 : 5,
        connectionTimeoutMillis: requestScoped ? 1_500 : 2_000,
        statement_timeout: requestScoped ? 2_500 : 10_000,
      }),
    });
    const sessions = new PrismaAuthRepository(client);
    const throttle = new PrismaAuthThrottle(client);
    const images = new PrismaImageStore(client);
    const uploads =
      values.ELFI_AUTH_RELAY_MODE === "remote"
        ? new ImageUploadStore(client)
        : undefined;
    const executor: AuthenticatedExecutor | undefined = requestScoped
      ? new RequestScopedGeneration(
          client,
          authGenerationPolicy(values).limits,
          syntheticDailyLimit(values),
          syntheticDelay(values),
          mode === "hosted-synthetic"
            ? hostedSyntheticDatabase(environment.databaseUrl)
            : undefined,
        )
      : execution &&
        new AuthenticatedGeneration(
          client,
          environment.databaseUrl,
          execution.provider,
          execution.catalog,
          execution.dailyLimit,
          execution.allowedPrincipalId,
          execution.limits,
          execution.disableRollingQuota,
        );
    const hasher = new PasswordHasher();
    let dummyHash: string;
    try {
      await client.$connect();
      dummyHash = await hasher.hash(randomBytes(32).toString("base64url"));
      await executor?.start();
    } catch {
      await executor?.close();
      await client.$disconnect();
      throw new Error("Authenticated services could not start safely.");
    }
    let runningCleanup: Promise<void> | undefined;
    const cleanup =
      requestScoped || uploads
        ? undefined
        : setInterval(() => {
            if (runningCleanup) return;
            runningCleanup = Promise.allSettled([
              images.cleanup(),
              sessions.cleanup(),
              throttle.cleanup(),
            ]).then(([attachments, sessions, throttles]) => {
              process.stdout.write(
                JSON.stringify({
                  event: "auth_maintenance",
                  attachments:
                    attachments.status === "fulfilled"
                      ? attachments.value
                      : null,
                  sessions:
                    sessions.status === "fulfilled" ? sessions.value : null,
                  throttleBuckets:
                    throttles.status === "fulfilled" ? throttles.value : null,
                }) + "\n",
              );
              runningCleanup = undefined;
            });
          }, 60_000);
    cleanup?.unref();
    const services: AuthenticatedServices = {
      auth: new Authentication(
        sessions,
        hasher,
        dummyHash,
        (ids) => executor?.revokeSessions(ids),
        throttle,
        blockedPasswords,
      ),
      client,
      images,
      uploads,
      conversations: new PrismaConversationRepository(client),
      secure,
      registration,
      executor,
      models: requestScoped
        ? syntheticCatalog.publicModels
        : (execution?.publicModels ??
          (execution ? [execution.publicModel] : [])),
      beforeApplicationShutdown() {
        clearInterval(cleanup);
        executor?.drain();
      },
      async onApplicationShutdown() {
        await runningCleanup;
        await executor?.close();
        await client.$disconnect();
      },
    };
    return {
      module: AuthenticatedModule,
      controllers: [AuthenticatedController],
      providers: [{ provide: authenticatedServices, useValue: services }],
    };
  }
}
