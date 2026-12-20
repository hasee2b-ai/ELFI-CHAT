# ADR 0009 — Private image storage

## Decision

Store normalized immutable JPEG and PNG bytes in PostgreSQL for Phase 08E. Keep provider-independent image data in the existing generation pipeline. Serialize Base64 only in the SenseNova adapter. Deliver images through same-origin, owner-scoped requests.

## Rationale and consequences

PostgreSQL lets acceptance, fork reference creation, deletion, and abandoned-stage reclamation share transactions and owner locks. A separate filesystem or object store would need reconciliation between committed references and binary writes. Ordered associations let forks share identical immutable attachments within one principal without copying bytes. The application limits size, image count, decoded dimensions, and per-account storage. Larger deployments should measure database growth and backup cost before introducing a private object store, then keep relational ownership and reference checks authoritative.
