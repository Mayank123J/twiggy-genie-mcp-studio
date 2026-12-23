# Architecture

## Big picture

```mermaid
flowchart LR
    Web[Genie browser] -->|Bearer + SSE| Chat[Chat API]
    Ext[External MCP client] -->|Bearer + Streamable HTTP| MCP[MCP server]
    Chat -->|Typed interpretation only| LLM[Optional LLM provider]
    Chat -->|Official SDK client over HTTP| MCP
    REST[Commerce REST] --> Policy[Commerce domain + policy]
    MCP --> Policy
    Policy --> Store[SQLite local / PostgreSQL hosted]
    Catalogue[Organizer catalogue JSON] --> Policy
    Guest[Group link guest] -->|Add-only token| Policy
```

One Node.js/Express origin serves HTML, CSS and JS, `/api/*`, and `/mcp`. Every ordering operation goes through the same domain rules. The browser and generic MCP clients never talk directly to the database. The external provider receives only a request and limited language context, not bearer tokens, user addresses, or dataset descriptions.

## Source map

- `src/catalog.ts` loads and validates organizer data; maps raw Jain and egg flags into a four-value diet; strips free-text descriptions; retains dataset IDs and coordinates.
- `src/domain.ts` is the single source of truth for availability, filter results, cart prices, diet, allergens, budgets, ETA, preview signature, order states and cancellation.
- `src/storage.ts` implements isolated request-level snapshots inside transactions; SQLite for development; PostgreSQL for production. `withCommerce` only loads the authenticated owner's state.
- `src/mcp.ts` registers eight tools with Zod input and output schemas and writes structured results; catches policy errors without returning stack traces.
- `src/server.ts` serves auth, REST, MCP Streamable HTTP, group-link routes, and SSE tracking/chat.
- `src/genie.ts` interprets requests, calls the **actual same remote MCP endpoint** through the SDK, and manages dialogue state and approvals. The optional LLM outputs only a constrained intent; deterministic code handles all ordering.
- `public/` contains the responsive browser UI, session-scoped bearer token, visible tool trace, cart, preview and order cards.
- `eval/run.ts` evaluates sample intent outcomes through the actual HTTP endpoint and checks resulting stored state rather than scoring prose alone.
- `test/` covers pure policies, official MCP integration, chat and group flows, and browser smoke tests.

## Data model

| Entity | Key / contents |
| --- | --- |
| Users | generated UUID, normalized unique email (demo eval user may omit email), salted password hash, profile: city/address/lat/lng/diet/allergens/budget |
| Sessions | SHA-256 hash of high-entropy bearer token, user_id FK, expires_at |
| Cart + confirmations + orders | user_id PK + transactional JSON snapshot; cart version, immutable line references, confirmation signature/expiry/consumption, order ID/ownership/status times, group-share hash/expiry |
| Chat state | user_id PK, language, active filters, choices, pending confirmation, latest order, short lease to serialize turns |
| Group-link index | SHA-256 hash of random link code → user_id; owner snapshot verifies expiry and revocation inside order transaction |

The static restaurant and dish catalogues use maps keyed by original IDs. All price totals are computed from server catalogue values, not client-supplied prices. For this challenge's small dataset, in-memory lookup keeps operations simple. PostgreSQL uses a dedicated owner-row lock for mutating operations, so even requests landing on separate instances cannot redeem the same confirmation twice. The local SQLite adapter uses BEGIN IMMEDIATE, rolls back failed operations, and persists the whole user snapshot atomically. The cost of the snapshot approach is whole-state read/write for one user's history; a higher-scale service would normalize cart items, orders, and confirmations into individual tables with indexes and retention.

## Guardrail details

- Diet: Jain ⊂ vegetarian ⊂ eggetarian ⊂ nonvegetarian. No caller can relax the stored diet when searching or adding.
- Allergens: exact canonical names from dataset; any intersection blocks a dish. Unknown profile allergen is rejected instead of silently discarded.
- Budget: server validates every cart line and sum; chat may further lower per-request cap. Missing optional cap means no cap. Explicit budget constraints cannot be relaxed by model output.
- Availability: filter and mutation check the restaurant's `is_open` flag and same city every time. ETA = preparation minutes + straight-line distance at assumed 25 km/h, rounded up; city-center coordinates are a fallback, not a geocoded address or traffic estimate.
- Injection: raw descriptions never reach the agent, tool output or UI. Only allowlisted structural fields are mapped through the catalogue. The LLM does not get access to the ordering tool.
- Confirmation: preview makes an unpredictable UUID, stores owner/cart version/snapshot/profile/price signature and expiry (5 minutes). A new preview revokes prior IDs. Place revalidates all rules, recomputes signature, atomically marks consumption and creates order; changed cart/profile, wrong user, stale/expired ID or replay are rejected. More than ₹2,000 requires an additional acknowledgement in the MCP contract and two separate exact affirmative user turns in Genie. No model prediction counts as consent.
- Group link: random code grants only view of eligible options and adding limited quantity to the owner's cart. It exposes no address, token, profile ID or order history. Placement/revocation invalidates the code, and guest edits stale any prior preview.

## Ask vs act

The interpreter extracts only a possible intent and restrictions. Missing/ambiguous input asks one question, no exact matches return alternatives rather than silently overriding diet/allergies, and selected candidates must satisfy explicit limits. Quantity edits use set mode; swap adds the replacement only if it remains within the same restaurant and budget. The chat stores a pending preview and accepts exact affirmative text (`yes`, `haan`, etc.) only while it is valid; every different turn invalidates this UI pending approval. External MCP clients must themselves present preview and obtain human consent before using place; the server validates the capability but cannot independently know what a third-party client displayed.

## Simulator

Status is derived from the elapsed time since an order timestamp, not fragile in-process timers: PLACED (0–9 s), ACCEPTED (10–24 s), PREPARING (25–44 s), OUT_FOR_DELIVERY (45–74 s), DELIVERED (75 s+). SSE pushes status changes; after terminal status the stream stops. The short simulated times are intentionally independent of realistic ETA for demo. Only PLACED or ACCEPTED orders may cancel.

## Known limitations and next steps

- The local test suite does not guarantee hidden-test success. The PostgreSQL path passed integration tests on real local PostgreSQL 17.12, including process restart persistence. The remote PostgreSQL host and actual LLM need live verification.
- Optional provider calls use tool calling to extract intent, not an autonomous general-purpose planner. English and a subset of Hinglish are available without a key; broader language is provider-dependent. Speech features require browser support and permission.
- The public evaluation token path needs requester rate limits in a real production system; the included single-process limiter is not global across serverless instances. Use a hosted abuse-control service at scale. Use artificial demo information, not real addresses or payment details.
- For large-scale deployment: normalize data tables, add real delivery routing, secure session revocation, audit logs and data retention, use distributed rate limits, and run broader evaluations across dialects and paraphrases.
