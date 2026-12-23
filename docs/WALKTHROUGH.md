# Walkthrough preparation (Mayank)

The walkthrough is half of the challenge score. Do not memorize a script you cannot explain. Use the tasks below and make at least one code/test change you can explain before signing the submission declaration.

## Explain in 30 seconds

Twiggy Genie is a simulated food ordering assistant. It has a real catalogue and a safe commerce backend. An MCP server publishes eight tools so external agents and my web Genie can use the same system. The model or local interpreter decides **what** the user wants; the domain code decides **whether** it is safe and authorized. No actual deliveries or payments occur.

## Demo sequence

1. Start a demo profile Bengaluru / veg / peanut allergy / ₹500 budget.
2. Ask for something spicy under ₹300 that arrives in 30 minutes. Show the tool trace and calculated price/ETA. Explain filters are server-side.
3. Say “make it two.” This could exceed budget; show a refusal or an updated preview. Edit again and show that any cart changes invalidate old confirmation.
4. Confirm the visible preview and follow the simulated order in live tracking.
5. Open MCP Inspector, get an eval bearer token and list the exact eight tools. Try a forbidden allergy/diet item and compare a valid D0001 add.
6. Try placing with a fake confirmation ID and repeating a valid ID. Explain why both fail.
7. Use a profile with a budget above ₹2,000, add six D0001 items (₹2,058), and show a preview requiring another acknowledgement.
8. Show group share: invite a second demo browser to add an item; cart changes are visible, guest cannot place, and ordering invalidates link.

## Core questions

**Why not put the rules in the prompt?** An injected restaurant description or accidental model output could bypass a prompt. The same hard backend checks apply to external MCP, direct REST, web chat, and group invite.

**What is MCP?** Model Context Protocol is a standard interface that lets assistants discover structured tools and invoke them. The app uses the official SDK over Streamable HTTP, authenticated with a per-user bearer token.

**How does the confirmation ID work?** In `domain.ts`, `preview()` creates a random ID and binds it to the authenticated identity, cart version/content, price, address/profile, expiry, and large-order flag. `place()` rejects invalid, expired, wrong-user, stale, or consumed IDs. `storage.ts` serializes mutation with a transaction; it does not let simultaneous place calls both succeed.

**How does the agent decide ask versus act?** It extracts constraints; if ambiguous (e.g. “something nice” or “make it two” with no prior dish), it asks one clarifying question. Otherwise it searches, presents eligible options and previews. Only a ground-truth affirmative user turn can place. A more expensive order requires another affirmative response.

**An eval failure and change?** The real data had spice level zero despite the readme's declared 1–5 range, so the initial loader rejected part of the catalogue. We inspected the data, allowed 0–5, and verified 120/3,000 counts and original IDs. The full fallback eval had two retained misses: the office order's ₹400 default budget conflicts with a request for 10 dishes and the >₹2,000 expectation; Genie now explains the conflict rather than silently raising it. A separate test with valid higher budget proves the second confirmation gate. The Hyderabad dessert case has no safe result under the constraints and remains a miss. Report those honestly.

**What did AI do?** The assistant drafted the initial code, test harness, UI and docs. Explain the modifications, tests and understanding you personally contributed. Do not claim you wrote every line manually.

## Your active exercises

- Read `eligible()`, `validate()`, `preview()`, `place()` in domain.ts. Write down what each checks in your own words.
- Change the simulator's delivery time from 75 to 90 seconds. Update the test and run it. Explain the impact: this changes simulation time, not actual ETA.
- Add one test for an explicitly forbidden allergen from `D0010` and one for a replayed confirmation. Run the tests.
- Try adding six D0001 dishes with a ₹3,000 budget; explain why an expensive order is allowed only with an additional confirmation.
- Review the actual eval transcript before quoting 38/40. Describe what is tested and what is not.
- When the live deployment is ready, run MCP Inspector yourself in a separate session, and record which credential and URL you use (do not disclose the real bearer token publicly).

## Three-line submission draft (review after live verification)

Twiggy Genie connects a simulated six-city food catalogue to external assistants using an authenticated eight-tool MCP server and a chat-based ordering UI.
It enforces allergy, diet, budget and confirmation policies in shared server-side TypeScript code, with transactional persistence, live tracking and reproducible evaluations.
Next I would improve language coverage, independently evaluate new prompts, and integrate real routing and production-grade abuse controls.

This is a draft only. Review it for your actual implementation and live test results.
