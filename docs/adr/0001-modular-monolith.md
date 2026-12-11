# ADR 0001: Modular monolith with separate web and API processes

Status: accepted for planning, 2026-12-11.

Decision: Next.js presentation and NestJS REST/SSE API in one repository; PostgreSQL source of truth. API modules own use cases and their adapters; domain has no framework dependencies. Browser-safe contracts may be shared.

Why: streaming, secrets, authorization, and quota controls need one server authority. A separate API process costs deployment complexity but permits independent scaling of long-lived streams. Reject microservices and generic repository layers until measured need. Revisit if operational burden outweighs separation.
