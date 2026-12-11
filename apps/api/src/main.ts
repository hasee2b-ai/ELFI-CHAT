import "dotenv/config";
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { ConsoleLogger, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { json, urlencoded } from "express";
import helmet from "helmet";
import type { NextFunction, Request, Response } from "express";
import { AppModule } from "./app.module.js";
import { parseEnvironment } from "./config/environment.js";
import { ErrorFilter } from "./http/error.filter.js";

async function bootstrap(): Promise<void> {
  const config = parseEnvironment(process.env);
  const logger = new ConsoleLogger({ json: true });
  const app = await NestFactory.create(AppModule, {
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
      response.on("finish", () => {
        logger.log(
          JSON.stringify({
            requestId,
            method: request.method,
            route:
              typeof request.route?.path === "string"
                ? request.route.path
                : "unmatched",
            status: response.statusCode,
            durationMs: Math.round(performance.now() - started),
          }),
        );
      });
      next();
    },
  );
  app.use(json({ limit: "32kb" }));
  app.use(urlencoded({ extended: false, limit: "32kb" }));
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
}

void bootstrap();
