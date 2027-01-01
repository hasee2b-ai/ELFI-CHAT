import { expect, it, vi } from "vitest";

const { bootstrap, create } = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  create: vi.fn(),
}));
vi.mock("dotenv/config", () => ({}));
vi.mock("@nestjs/core", () => ({ NestFactory: { create } }));
vi.mock("../dist/bootstrap.js", () => ({ bootstrap }));

it("starts the compiled shared bootstrap once through the Vercel entrypoint", async () => {
  const rootModule = class FixtureModule {};
  const options = { bodyParser: false };
  const application = { fixture: true };
  let created;
  create.mockResolvedValue(application);
  bootstrap.mockImplementation(async (execution, createApplication) => {
    expect(execution).toBeUndefined();
    created = await createApplication(rootModule, options);
  });

  await import("./main.mjs");

  expect(bootstrap).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledExactlyOnceWith(rootModule, options);
  expect(created).toBe(application);
});
