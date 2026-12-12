# playwright-ai-agent

[![CI](https://github.com/Abhi6692/playwright-ai-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/Abhi6692/playwright-ai-agent/actions/workflows/ci.yml)
![Playwright](https://img.shields.io/badge/Playwright-1.66-2EAD33)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

**Describe a test in plain English. An AI agent drives a real browser, writes the Playwright spec, and proves it passes.**

```bash
npx tsx src/cli.ts write \
  "Log in as standard_user, add the Trail Backpack, check the cart badge shows 1" \
  --url http://localhost:4173/#/login
```

Recorders capture clicks. This agent works toward an **outcome**: it reads the page, decides what to do, recovers when something fails, adds the assertions a tester would, and refuses to finish a test that asserts nothing.

## What comes out

Readable code with user-facing locators and web-first assertions. No CSS selectors, no XPath, no sleeps:

```ts
test('checkout with two items shows the right total and confirms the order', async ({ page }) => {
  await page.goto('/#/login');
  await page.getByLabel('Username', { exact: true }).fill('standard_user');
  await page.getByLabel('Password', { exact: true }).fill('secret123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Add Trail Backpack to cart', exact: true }).click();
  await page.getByRole('button', { name: 'Add Steel Water Bottle to cart', exact: true }).click();
  await expect(page.getByTestId('cart-badge')).toContainText('2');
  await page.getByRole('link', { name: 'Cart', exact: true }).click();
  await expect(page.getByTestId('cart-total')).toContainText('₹3,298');
  // ...checkout form...
  await expect(page.getByRole('heading', { name: 'Thank you for your order!', exact: true })).toBeVisible();
});
```

Every spec is saved with a `.plan.json` next to it: the structured steps the agent recorded. Plans can be replayed against another environment and turned back into code without calling the AI again.

## How it works

```mermaid
flowchart LR
  S[Scenario in<br/>plain English] --> A
  subgraph Loop[Agent loop]
    A[Claude<br/>tool use] -->|click · fill · expect_text ...| B[Real Chromium<br/>via Playwright]
    B --> P[Page snapshot<br/>elements + unique locators]
    P --> A
  end
  A -->|finish| R[Replay in a fresh<br/>browser session]
  R --> C[spec.ts + plan.json]
```

1. **Snapshot.** The agent never sees raw HTML. It gets visible text plus a numbered list of elements (`[e4] button "Sign in"`). For each element the tool picks a locator in Playwright's recommended order (role + name, label, placeholder, test id) and keeps it only if Playwright confirms it matches **exactly one** element.
2. **Act.** Claude calls tools such as `click`, `fill`, `select_option`, `expect_text` and `expect_url` with an element ref. Each call runs in the browser immediately. Failures go back to the model with the error and a fresh snapshot, so it can try another way.
3. **Settle.** After each action the agent waits until the DOM stops changing, so single-page apps don't show it a page from before its own click.
4. **Guardrails.** `finish` is rejected until the test contains an assertion. `give_up` stops with an explanation when the app doesn't behave as described, which is often a real bug.
5. **Verify.** The recorded plan is replayed in a **fresh** browser context. That catches tests that only passed thanks to leftover state. Only then is the spec written.
6. **Token budget.** Old snapshots are dropped from the conversation so long scenarios stay cheap.

## Quick start

```bash
npm install
npx playwright install chromium

npm run demo-app                        # Acme Shop demo on http://localhost:4173

# With an Anthropic API key: let the agent write a new test
export ANTHROPIC_API_KEY=sk-ant-...
npx tsx src/cli.ts write "Try to log in as locked_user and check the error message" --url http://localhost:4173/#/login

# Without a key: replay the example plans and run the generated specs
npx tsx src/cli.ts replay examples/plans/*.plan.json
npx playwright test
```

Against your own app:

```bash
npx tsx src/cli.ts write "Search for 'laptop' and open the first result" --url https://staging.your-app.com
BASE_URL=https://staging.your-app.com npx playwright test
```

## CLI

```text
pw-agent write <scenario> --url <start-url> [--out file.spec.ts] [--model id] [--max-turns 30] [--headed]
pw-agent replay <plan.json...> [--base-url <url>] [--out-dir generated]
```

Exit codes for `write`: `0` spec written and verified, `1` replay failed (spec saved for review), `2` error, `3` the agent gave up (check the app).

## Testing an AI agent without an AI

The test suite runs the **real agent loop in a real browser**, with a scripted model in place of Claude. The scripted model reads the same snapshots Claude would and replies with real `tool_use` blocks. That covers:

- turning tool calls into a verified plan and spec
- failed actions fed back to the model instead of crashing
- `finish` rejected when there are no assertions
- `give_up` surfaced as a finding
- the snapshot choosing unique, user-facing locators

The four plans in [`examples/plans`](examples/plans) are hand-written in the same format the agent records (login, locked user, two-item checkout, invalid PIN validation). CI replays them against the demo shop, regenerates the specs and runs them with `npx playwright test`. When the repo has an `ANTHROPIC_API_KEY` secret, CI also lets the agent write a brand-new test.

## Project layout

```text
src/
  agent.ts      agent loop, tools, system prompt, guardrails
  snapshot.ts   page -> elements with unique locators
  locators.ts   locator model -> Playwright API and source code
  browser.ts    executes steps, waits for the DOM to settle
  codegen.ts    plan -> .spec.ts
  verify.ts     replay in a fresh context
  cli.ts        write / replay
demo-app/       Acme Shop: fictional app to try the agent on
examples/plans/ sample plans used by CI
generated/      specs produced from the sample plans
tests/          vitest: unit + real-browser agent-loop tests
```

## Limits

- One scenario produces one linear test. No loops, data tables or page objects yet.
- Assertions cover visibility, text and URL. Ordering and counts aren't supported yet.
- Treat generated tests like a teammate's PR: read them before you merge.

## License

MIT © Abhishek Sarkar
