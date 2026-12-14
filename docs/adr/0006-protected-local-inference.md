# ADR 0006: Protected local inference composition

Status: accepted for Phase 05 Gate A, 2026-12-13.

Decision: keep production `AppModule` unchanged and add a separately launched Node HTTP composition bound to `127.0.0.1:4100`. Startup requires explicit development flags, one fixed loopback web origin, a long local access secret, a server-only SenseNova key, and an allowlisted documented model. The browser enters the access secret at runtime; it is exchanged for one short-lived HttpOnly, SameSite=Strict local session cookie. State-changing requests require the exact Origin and a custom header. No credential is bundled into the frontend. The local engine retains bounded process-local admission, and cancellation uses transport abort rather than an unauthenticated run-ID endpoint.

Why: the approved roadmap places provider integration before full user authentication. A separate loopback composition permits controlled owner-operated tests while production routes remain absent. CORS and loopback binding supplement the session, rather than substitute for it.

Limits: the session and admission controls reset on restart and are not multi-user security, durable billing quotas, or a public deployment architecture. Plain HTTP is used only on one device's loopback interface. The operator must not forward the port or expose it through a tunnel. Production access still requires Phase 07 identity and ownership enforcement; Phase 06 must add durable state. A local transport abort does not prove upstream cancellation or cost avoidance.
