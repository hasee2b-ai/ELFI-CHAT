import "dotenv/config";
import { NestFactory } from "@nestjs/core";
import { bootstrap } from "../dist/bootstrap.js";

void bootstrap(undefined, (rootModule, options) =>
  NestFactory.create(rootModule, options),
);
