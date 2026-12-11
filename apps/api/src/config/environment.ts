export interface Environment {
  readonly nodeEnv: "development" | "test" | "production";
  readonly port: number;
  readonly host: "127.0.0.1" | "0.0.0.0";
  readonly webOrigin: string;
  readonly databaseUrl: string;
}

export function parseEnvironment(values: NodeJS.ProcessEnv): Environment {
  const nodeEnv = values.NODE_ENV ?? "development";
  if (
    nodeEnv !== "development" &&
    nodeEnv !== "test" &&
    nodeEnv !== "production"
  ) {
    throw new Error("NODE_ENV must be development, test, or production");
  }

  const port = Number(values.PORT ?? "4000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer from 1 to 65535");
  }

  const host = values.HOST ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "0.0.0.0") {
    throw new Error("HOST must be 127.0.0.1 or 0.0.0.0");
  }

  const webOrigin = values.WEB_ORIGIN;
  if (!webOrigin || !isHttpOrigin(webOrigin)) {
    throw new Error("WEB_ORIGIN must be one HTTP(S) origin without a path");
  }
  if (nodeEnv === "production" && !webOrigin.startsWith("https://")) {
    throw new Error("WEB_ORIGIN must use HTTPS in production");
  }

  const databaseUrl = values.DATABASE_URL;
  if (!databaseUrl || !isPostgresUrl(databaseUrl)) {
    throw new Error("DATABASE_URL must be a PostgreSQL connection URL");
  }

  return {
    nodeEnv,
    port,
    host,
    webOrigin,
    databaseUrl,
  };
}

function isPostgresUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "postgres:" || url.protocol === "postgresql:") &&
      url.hostname !== "" &&
      url.pathname.length > 1
    );
  } catch {
    return false;
  }
}

function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.origin === value &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}
