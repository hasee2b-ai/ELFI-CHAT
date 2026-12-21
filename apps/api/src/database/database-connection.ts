import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { Pool } from "pg";
import { parseEnvironment } from "../config/environment.js";

@Injectable()
export class DatabaseConnection implements OnApplicationShutdown {
  private readonly pool = new Pool({
    connectionString: parseEnvironment(process.env).databaseUrl,
    max: 1,
    connectionTimeoutMillis: 2000,
    query_timeout: 2000,
    statement_timeout: 1500,
  });

  constructor() {
    this.pool.on("error", () => {
      process.stderr.write('{"event":"readiness_database_connection_lost"}\n');
    });
  }

  async isReady(): Promise<boolean> {
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
