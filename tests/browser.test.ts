import { readFileSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launch } from '../src/browser.js';
import { takeSnapshot } from '../src/snapshot.js';
import { GiveUpError, runAgent } from '../src/agent.js';
import { replay } from '../src/verify.js';
import { toSpec } from '../src/codegen.js';
import type { Plan } from '../src/types.js';
import { ScriptedLLM } from './scripted-llm.js';

let server: Server;
let browser: Browser;
let base: string;

beforeAll(async () => {
  const html = readFileSync('demo-app/index.html');
  server = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  browser = await launch();
}, 30_000);
afterAll(async () => {
  await browser?.close();
  server?.close();
});

const page = async () => (await browser.newContext()).newPage();

describe('snapshot', () => {
  it('lists actionable elements with unique, user-facing locators', async () => {
    const p = await page();
    await p.goto(`${base}/#/login`);
    const s = await takeSnapshot(p);
    expect(s.elements.map((e) => e.target)).toEqual(
      expect.arrayContaining([
        { by: 'role', role: 'textbox', name: 'Username' },
        { by: 'role', role: 'button', name: 'Sign in' },
      ]),
    );
  });
});

describe('agent loop (scripted model, real browser)', () => {
  const login = [
    { tool: 'fill', el: 'Username', input: { value: 'standard_user' } },
    { tool: 'fill', el: 'Password', input: { value: 'secret123' } },
    { tool: 'click', el: 'Sign in', role: 'button' },
  ];

  it('turns tool calls into a verified plan and spec', async () => {
    const llm = new ScriptedLLM([
      ...login,
      { tool: 'click', el: 'Add Trail Backpack to cart' },
      { tool: 'expect_text', el: 'cart-badge', input: { text: '1' } },
      { tool: 'finish', input: { title: 'adds a backpack to the cart' } },
    ]);
    const plan = await runAgent(await page(), { scenario: 'Add a backpack to the cart', startUrl: `${base}/#/login`, llm });
    expect(plan.steps).toHaveLength(6);
    expect(toSpec(plan)).toContain("await page.getByRole('button', { name: 'Add Trail Backpack to cart', exact: true }).click();");
    expect((await replay(await page(), plan)).ok).toBe(true);
  }, 30_000);

  it('feeds failures back to the model instead of crashing', async () => {
    const llm = new ScriptedLLM([
      ...login,
      { tool: 'click', el: 'Element that does not exist' },
      { tool: 'expect_url', input: { contains: '#/products' } },
      { tool: 'finish', input: { title: 'logs in' } },
    ]);
    const plan = await runAgent(await page(), { scenario: 'log in', startUrl: `${base}/#/login`, llm });
    const errorTurn = JSON.stringify(llm.seen[4]);
    expect(errorTurn).toContain('Unknown ref');
    expect(plan.steps.map((s) => s.action)).toEqual(['goto', 'fill', 'fill', 'click', 'expectUrl']);
  }, 30_000);

  it('refuses to finish a test with no assertions', async () => {
    const llm = new ScriptedLLM([...login, { tool: 'finish', input: { title: 'x' } }, { tool: 'expect_url', input: { contains: 'products' } }, { tool: 'finish', input: { title: 'x' } }]);
    const plan = await runAgent(await page(), { scenario: 'log in', startUrl: `${base}/#/login`, llm });
    expect(JSON.stringify(llm.seen[4])).toContain('without assertions proves nothing');
    expect(plan.steps.at(-1)).toEqual({ action: 'expectUrl', contains: 'products' });
  }, 30_000);

  it('surfaces give_up as a finding', async () => {
    const llm = new ScriptedLLM([{ tool: 'give_up', input: { reason: 'There is no "Wishlist" button on the products page' } }]);
    await expect(runAgent(await page(), { scenario: 'add to wishlist', startUrl: `${base}/#/login`, llm })).rejects.toBeInstanceOf(GiveUpError);
  });
});

describe('example plans', () => {
  for (const f of readdirSync('examples/plans')) {
    it(`replays ${f}`, async () => {
      const plan: Plan = JSON.parse(readFileSync(`examples/plans/${f}`, 'utf8'));
      expect(await replay(await page(), { ...plan, baseUrl: base })).toEqual({ ok: true });
    }, 30_000);
  }
});
