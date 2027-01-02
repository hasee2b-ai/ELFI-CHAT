import { expect, it } from "vitest";
import { invalidCredentials, unavailable } from "../application/policy.js";
import { loginDiagnostic } from "./login-diagnostic.js";

it("logs only allowlisted login metadata, including a nested driver SQLSTATE", () => {
  const requestId = "85bb8084-ef81-4783-a0d1-6e5ee8f43c5c";
  const cause = {
    code: "P2010",
    message: "fixture-private-url",
    stack: "fixture-private-cookie",
    meta: {
      driverAdapterError: {
        cause: { originalCode: "55P03", password: "fixture-private-password" },
      },
    },
  };
  expect(
    loginDiagnostic(unavailable({ cause }), "peer-throttle", requestId, 15.4),
  ).toEqual({
    event: "authentication_login_unavailable",
    stage: "peer-throttle",
    category: "AUTH_UNAVAILABLE",
    requestId,
    elapsedMs: 15,
    prismaCode: "P2010",
    sqlstate: "55P03",
  });
  expect(
    loginDiagnostic(
      { code: "fixture-private-value" },
      "account-lookup",
      "fixture-private-id",
      1,
    ),
  ).toEqual({
    event: "authentication_login_unavailable",
    stage: "account-lookup",
    category: "SERVICE_UNAVAILABLE",
    requestId: "unknown",
    elapsedMs: 1,
  });
  expect(
    loginDiagnostic(invalidCredentials(), "password-work", requestId, 1),
  ).toBeUndefined();
});
