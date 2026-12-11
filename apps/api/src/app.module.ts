import { Module } from "@nestjs/common";
import { HealthController } from "./health/health.controller.js";
import { DatabaseConnection } from "./database/database-connection.js";

@Module({
  controllers: [HealthController],
  providers: [
    DatabaseConnection,
    { provide: "DATABASE_READINESS", useExisting: DatabaseConnection },
  ],
})
export class AppModule {}
