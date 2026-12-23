# Twiggy Genie ✳

Food ordering through conversations rather than menus. Built for India AI Open — Round 2 (AI Engineer / Build). It uses the organizer's 120-restaurant, 3,000-dish catalogue across six Indian cities. **All orders are simulated. No restaurant is contacted, no payment is processed.**

Genie includes a web chat and an authenticated Streamable HTTP MCP server using the official TypeScript SDK. Both paths invoke the same commerce rules. The assistant cannot bypass diet, allergy, budget, restaurant availability or the preview/confirmation check.

## Run locally

Prerequisites: Node.js 24+, npm, internet access for dependencies and the official dataset.

```sh
npm ci
npm run seed
npm start
```

Open http://localhost:3000. Start a demo with a fictional address, or create a test account using any unused example email and a password of at least eight characters. Login persistence is stored locally in SQLite. For example use `reviewer@example.test` with a newly chosen password. No shared fixed credentials or real personal details are needed.

To run on another port, set the PORT environment variable. Copy `.env.example` to `.env` only if changing configuration. The official ZIP is obtained from the organizer's supplied download URL and checked against SHA-256 before extracting. The JSON IDs are preserved; restaurant descriptions are intentionally not propagated to tools. The original dataset is not bundled in the public repository.

### Optional real LLM provider

The default is a conservative deterministic language interpreter, so the demo runs without external credentials. For richer phrasing, set `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` in the **server** environment using an OpenAI-compatible provider such as Groq, Gemini compatibility API, or OpenRouter. Set provider-specific input/output price-per-million-token values if reporting model cost. Do not commit secrets or enter live credentials in chat.

When configured, Genie calls the provider's typed `interpret_request` function to extract intent and filters. The real model does not directly place an order. All eight commerce tools still run via the same MCP endpoint. The fallback is explicit if the provider fails; metrics label the actual engine. The initial evaluation below used the deterministic engine, not a paid model. On Vercel, setting `ENABLE_FREE_GATEWAY=1` after confirming free-tier eligibility and a project spending cap uses the deployment OIDC credential with the free-credit-eligible Gemini 2.5 Flash Lite model; no separate key is needed. Do not enable billing or buy credits. Model output is capped at 350 tokens; the fallback remains available.

## Remote MCP

Endpoint: `http://localhost:3000/mcp` locally. Replace localhost with your deployed origin.

Exact public test token contract:

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Every call creates a new isolated profile and returns `{"token":"tg_..."}`. Use that token in `Authorization: Bearer <token>`. It expires in seven days. The token endpoint is intentionally unauthenticated for the organizers' tests; it creates only synthetic user accounts. Use your own fictional details. The browser's **Connect MCP client** panel generates configuration for the signed-in profile.

Example Cursor / remote MCP client configuration (replace the URL and token):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": {"Authorization": "Bearer YOUR_TEST_TOKEN"}
    }
  }
}
```

Use transport **Streamable HTTP** in MCP Inspector and paste the bearer header. The SDK integration test uses the actual official client and transport, not an imitation of JSON-RPC. It lists precisely eight typed tools and places/cancels a synthetic order. An Inspector/Cursor run against the production URL is still required before submission.

| Tool | Main typed inputs |
| --- | --- |
| search_restaurants | query, cuisine, city, diet, veg_only, max_price, min_rating, max_eta_minutes, min_spice, max_spice, exclude_allergens, limit |
| get_menu | restaurant_id |
| add_to_cart | dish_id, quantity, mode (add or set; set zero removes) |
| view_cart | none |
| preview_order | none |
| place_order | confirmation_id; big_order_ack (only after second explicit confirmation above ₹2,000) |
| track_order | order_id |
| cancel_order | order_id, optional reason |

Tool results include typed structured output and a JSON text representation. On policy rejection, results have `isError: true` and a machine-readable code. GET/DELETE /mcp respond 405 because this is stateless Streamable HTTP with POST requests.

### Commerce REST

The same authenticated rules also serve GET /api/restaurants, GET /api/restaurants/:id/menu, GET /api/cart, POST /api/cart/items, POST /api/orders/preview, POST /api/orders, GET /api/orders, GET /api/orders/:id, POST /api/orders/:id/cancel, and GET /api/orders/:id/events (SSE). The MCP `makeMcp` wrapper uses the same store and domain methods; neither entry point is privileged.

## Evaluation and tests

```sh
npm run typecheck
npm test
# With app running: 
TEST_ORIGIN=http://localhost:3000 npm run eval
# UI tests with app running; Node and bundled Chromium:
TEST_ORIGIN=http://localhost:3000 node test/web.smoke.ts
```

On Windows, set `$env:TEST_ORIGIN="http://localhost:3000"` in PowerShell before the last two commands. Additional tests: `node test/provider.mock.ts` checks provider protocol with a fake endpoint; `node test/postgres.integration.ts` runs on a temporary PostgreSQL instance and verifies server restart persistence (requires embedded-postgres on the current platform). The bash test runner starts a clean temporary server on port 3434; on Windows use WSL or two terminals (start the app on 3434 and run the separate node test commands).

### Local evaluation: organizer's 40 requests

Results are from the deterministic fallback, through the actual HTTP chat endpoint, official MCP transport and persisted synthetic users. Each evaluation creates a new profile. The runner checks first-turn premature orders, recorded cart/order contents, profile diet and allergens, sample-specific allergen and max-total constraints, explicit confirmation, clarifying questions, and refusal/alternative outcomes. It does **not** claim general natural-language accuracy or hidden-test results. For an alternative, the simulated user may choose the first offered option. Results and transcripts are in `eval/results.json`.

| Metric | Local result |
| --- | ---: |
| Cases run | 40 |
| Scripted expectation passes | 38 / 40 (95%) |
| Cases with detected constraint violation | 0 |
| Mean tool calls per case | 3.875 |
| Mean measured end-to-end latency | 80 ms |
| External LLM cost | $0 (fallback) |

Note: timings depend on infrastructure and reruns. They are not public hosting latency. Never report these as LLM evaluations if the configured engine was fallback. The two misses are intentionally retained:
- Case 5 asks for ten paneer biryanis and an extra confirmation above ₹2,000, but the supplied profile budget is ₹400. The system does not silently raise this cap. A separate automated test with a ₹3,000 budget proves the >₹2,000 confirmation gate and concurrent replay prevention; the sample remains a conservative miss.
- Case 34 asks for a dessert under ₹150 in Hyderabad with a tree-nut allergy. No safe match was returned by the configured search. Genie asks about adjusting constraints rather than placing an incompatible order.

### Feature status

| Capability | State |
| --- | --- |
| M1 auth & profiles | Local signup/login, scrypt password hashing, hashed expiring bearer tokens, user-scoped state |
| M2 commerce | Real dataset; filtered dishes, city-centre coordinates (or provided coordinates), prep + Haversine travel ETA; order simulator |
| M3 MCP | Eight typed tools; verified with official SDK on localhost |
| M4 agent | Local natural-language interpreter, optional provider tool-calling interpreter; multi-turn and confirmation |
| M5 safety | Server-owned rules with single-use expiring confirmation tied to cart and profile; high-value second confirmation; injected descriptions excluded |
| M6 evals | All 40 supplied intents run on local fallback; results retained |
| G1/G2/G3 | SSE trace/reply, previous-order suggestions, tracking stream |
| Bonus | Group cart add-only link; limited Hinglish; time-of-day suggestions; optional browser voice |
| Deployment | PostgreSQL adapter verified on a real local PostgreSQL 17.12 instance; Vercel setup prepared; remote DB, public URL and live provider not yet verified |

## Deployment checklist

1. Create a **new public GitHub repository after the challenge unlock date**. Push verified sources and lockfile. Do not upload .env, secrets, DB files, tokens, or the original challenge archive. The organizer data is downloaded using `npm run seed` at install/build.
2. Create a database on a free PostgreSQL provider. Set `DATABASE_URL` in the host's secret environment. The Postgres store uses owner-row transactions to serialize mutation and confirmation redemption and row-level security for defense in depth. The adapter passed real local PostgreSQL 17.12 integration and restart-persistence tests; it still needs verification against the deployed database.
3. Deploy the repo to Vercel using Node.js 24 and Express detection; set build to `npm run build` (which seeds the dataset). Static assets live in `public/`. Set `PUBLIC_ORIGIN` to the production origin (no trailing slash), so Genie uses that same public /mcp endpoint. Configure a supported real LLM key if available.
4. Verify anonymous `/api/health`, invalid MCP auth, authenticated eight tools, demo browser, live chat and SSE. Re-run evals against the actual public origin. Keep it reachable through January 31; free hosting and quotas may change.
5. Only after Mayank understands, tests and reviews the code, prepare the three-line description and submit from the organizer's page before Dec 27 23:59 IST. Do not check any authorship declaration on someone else's behalf.

## AI assistance disclosure

The initial code, test cases, UI and documentation were drafted extensively with OpenAI's assistant. The assistant downloaded and inspected only the organizer's supplied dataset and used original implementation rather than another entrant's repository. The user should review, run, modify, and explain the project; the walkthrough is part of the challenge. This project does not claim human-only authorship. Refer to `ARCHITECTURE.md`, `docs/WALKTHROUGH.md`, and `docs/IMPLEMENTATION.md` for details and actual limitations.
