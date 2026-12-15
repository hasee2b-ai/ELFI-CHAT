import { cp } from "node:fs/promises";

// TypeScript does not emit the generated client's JavaScript and WASM assets.
await cp(
  new URL("../src/generated/prisma/", import.meta.url),
  new URL("../dist/generated/prisma/", import.meta.url),
  { recursive: true },
);
