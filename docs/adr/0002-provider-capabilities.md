# ADR 0002: Evidence-gated model capabilities

Status: accepted for planning, 2026-12-11.

Decision: a server-owned model catalog maps provider/model IDs to verified capabilities and allowed parameter values. UI consumes this catalog. SenseNova 6.7 Flash Lite is the initial documented candidate; 6.8 Flash Lite is preview and disabled by default. Streaming and image input are documented; no verified thinking switch, reasoning-effort values, tool-call format, exact context size, rate limit, or cancellation guarantee is in the referenced guides. Hide the thinking selector until exact provider controls are verified. Do not use sampling presets or system prompts as fake levels.

Why: a false control is a product defect and creates provider incompatibility. Revisit when official platform documentation or authorized account testing establishes parameter mapping and entitlements.
