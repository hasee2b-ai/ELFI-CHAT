import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { ConsoleLogger, ValidationPipe } from "@nestjs/common";
import type { DynamicModule, NestApplicationOptions } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { json, urlencoded } from "express";
import helmet from "helmet";
import type { NextFunction, Request, Response } from "express";
import { AppModule } from "./app.module.js";
import { parseEnvironment } from "./config/environment.js";
import { ErrorFilter } from "./http/error.filter.js";
import { AuthenticatedModule } from "./modules/auth/authenticated-module.js";
import type { ExecutionSettings } from "./modules/auth/authenticated-module.js";
import {
  configuredExecution,
  validateAuthStartup,
} from "./modules/auth/infrastructure/auth-config.js";
import { authBoundary } from "./modules/auth/presentation/auth-http.js";
import {
  relayCredential,
  remoteIngress,
} from "./modules/auth/presentation/remote-ingress.js";

export async function bootstrap(
  execution?: ExecutionSettings,
  createApplication = (
    rootModule: typeof AppModule | DynamicModule,
    options: NestApplicationOptions,
  ) => NestFactory.create(rootModule, options),
) {
  const config = parseEnvironment(process.env);
  const mode = validateAuthStartup(
    config,
    process.env,
    execution !== undefined,
  );
  const relay = relayCredential(process.env, config);
  const logger = new ConsoleLogger({ json: true });
  const authEnabled = process.env.ELFI_AUTH_ENABLED === "true";
  const module = authEnabled
    ? {
        module: AppModule,
        imports: [
          await AuthenticatedModule.configure(
            config,
            process.env,
            mode === "persistent"
              ? (execution ?? configuredExecution(process.env))
              : undefined,
          ),
        ],
      }
    : AppModule;
  const app = await createApplication(module, {
    bodyParser: false,
    logger,
  });
  app.use(helmet());
  app.use(
    (
      request: Request & { requestId?: string },
      response: Response,
      next: NextFunction,
    ) => {
      const requestId = randomUUID();
      const started = performance.now();
      request.requestId = requestId;
      response.setHeader("X-Request-Id", requestId);
      response.once("close", () => {
        logger.log(
          JSON.stringify({
            requestId,
            method: request.method,
            route:
              typeof request.route?.path === "string"
                ? request.route.path
                : "unmatched",
            status: response.statusCode,
            outcome: response.writableFinished ? "finished" : "disconnected",
            durationMs: Math.round(performance.now() - started),
          }),
        );
      });
      next();
    },
  );
  if (relay) app.use("/v1", remoteIngress(relay));
  if (authEnabled) app.use("/v1", authBoundary(config.webOrigin));
  app.use(json({ limit: "32kb", inflate: false }));
  app.use(urlencoded({ extended: false, limit: "32kb", inflate: false }));
  if (!authEnabled)
    app.enableCors({ origin: config.webOrigin, credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: false,
    }),
  );
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  await app.listen(config.port, config.host);
  return app;
}
