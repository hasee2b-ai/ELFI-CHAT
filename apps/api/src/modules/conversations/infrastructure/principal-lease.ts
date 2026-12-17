import { createHash } from "node:crypto";
import { Client } from "pg";

/** One dedicated PostgreSQL session owns this lock until shutdown or connection loss. */
export class PrincipalLease {
  private readonly client: Client;
  private healthy = false;
  private backendProcessId?: number;
  private heartbeat?: ReturnType<typeof setInterval>;
  private readonly key: [number, number];

  constructor(
    databaseUrl: string,
    ownerId: string,
    private readonly onLost: () => void,
    namespace = "elfi-local-principal",
  ) {
    this.client = new Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 2_000,
    });
    const bytes = createHash("sha256")
      .update(`${namespace}:${ownerId}`)
      .digest();
    this.key = [bytes.readInt32BE(0), bytes.readInt32BE(4)];
    this.client.on("error", () => this.lose());
    this.client.on("end", () => this.lose());
  }

  get active(): boolean {
    return this.healthy;
  }
  get processId(): number | undefined {
    return this.backendProcessId;
  }

  async acquire(): Promise<boolean> {
    await this.client.connect();
    const result = await this.client.query<{ acquired: boolean; pid: number }>(
      "SELECT pg_backend_pid() AS pid, pg_try_advisory_lock($1, $2) AS acquired",
      this.key,
    );
    this.healthy = result.rows[0]?.acquired === true;
    this.backendProcessId = result.rows[0]?.pid;
    if (this.healthy) {
      this.heartbeat = setInterval(() => {
        void this.client.query("SELECT 1").catch(() => this.lose());
      }, 2_000);
      this.heartbeat.unref?.();
    }
    return this.healthy;
  }

  private lose(): void {
    if (!this.healthy) return;
    this.healthy = false;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.onLost();
  }

  async close(): Promise<void> {
    const held = this.healthy;
    this.healthy = false;
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (held)
      await this.client
        .query("SELECT pg_advisory_unlock($1, $2)", this.key)
        .catch(() => undefined);
    await this.client.end().catch(() => undefined);
  }
}
