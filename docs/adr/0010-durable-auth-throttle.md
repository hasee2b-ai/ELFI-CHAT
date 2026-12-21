# ADR 0010 — Durable authentication throttling

Use the existing PostgreSQL authority for account login and registration windows. A process-local map lost its state on restart and could never coordinate replicas. A separate cache or queue would add an operational dependency for the same atomic update requirement.

Store only the scope-qualified identity digest, shard, attempt count and expiration. Transactions use the database clock and a shard-scoped advisory lock. There are 128 shards with at most 32 live or obsolete rows each. Check the cap under lock before insertion, reclaim expired entries in that shard at capacity, and reject new allocation when the shard is full. Maintenance deletes at most 200 expired rows per pass. Requests rejected by the attempt counter do not update it. Counters are independent of account existence. Shared storage outage and contention fail closed. The fixed-window policy and Argon2id limits are unchanged.

The source dimension is the socket peer only. Reverse-proxy clients share a bucket until an independently trusted ingress policy is configured and tested. This safety choice affects fairness for NAT and proxy users. A per-account bucket remains active across peers. The durable admission ledger remains separate from this short-lived table.
