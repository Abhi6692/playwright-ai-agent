import Anthropic from '@anthropic-ai/sdk';
import type { Page } from '@playwright/test';
import type { Plan, Snapshot, Step } from './types.js';
import { formatSnapshot, takeSnapshot } from './snapshot.js';
import { execute, settle } from './browser.js';
import { stepToCode } from './codegen.js';

type Block = Anthropic.ContentBlockParam | Anthropic.ContentBlock;
export interface Message { role: 'user' | 'assistant'; content: string | Block[] }
export interface LLMResponse { content: Anthropic.ContentBlock[] }

/** The only thing the agent needs from a model. Real runs use Claude; tests plug in a scripted model. */
export interface LLM {
  complete(req: { system: string; tools: Anthropic.Tool[]; messages: Message[] }): Promise<LLMResponse>;
}

export class ClaudeLLM implements LLM {
  private client: Anthropic;
  constructor(readonly model = process.env.PW_AGENT_MODEL || 'claude-sonnet-5-5', apiKey = process.env.ANTHROPIC_API_KEY) {
    this.client = new Anthropic({ apiKey });
  }
  async complete(req: { system: string; tools: Anthropic.Tool[]; messages: Message[] }): Promise<LLMResponse> {
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system: req.system,
      tools: req.tools,
      messages: req.messages as Anthropic.MessageParam[],
    });
    return { content: res.content };
  }
}

export const SYSTEM_PROMPT = `You are a senior SDET writing one end-to-end test with Playwright.
You control a real browser through tools. After every action you receive a fresh snapshot of the page.

Rules:
- Only act on elements listed in the latest snapshot, using their [ref].
- Do exactly what the scenario asks. Don't explore unrelated pages.
- Assert what a user would check: visible messages, headings, counts, totals, URLs. Add an assertion after each important state change, and always end with an assertion that proves the scenario's outcome.
- If an action fails, read the error and the new snapshot and try a different approach. Never repeat the identical failing call.
- If the scenario cannot be completed because the app behaves differently than described, call give_up and explain what you saw. That is a finding, not a failure on your part.
- When done, call finish with a short, specific test title.`;

const ref = { type: 'string', description: 'Element [ref] from the latest snapshot, e.g. "e4"' };
export const TOOLS: Anthropic.Tool[] = [
  { name: 'click', description: 'Click an element', input_schema: { type: 'object', properties: { ref }, required: ['ref'] } },
  { name: 'fill', description: 'Type into a text field (replaces its content)', input_schema: { type: 'object', properties: { ref, value: { type: 'string' } }, required: ['ref', 'value'] } },
  { name: 'select_option', description: 'Choose an option in a dropdown by its visible label', input_schema: { type: 'object', properties: { ref, label: { type: 'string' } }, required: ['ref', 'label'] } },
  { name: 'press_key', description: 'Press a key, e.g. Enter, optionally focused on an element', input_schema: { type: 'object', properties: { key: { type: 'string' }, ref }, required: ['key'] } },
  { name: 'navigate', description: 'Go to a URL or a path relative to the app', input_schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
  { name: 'expect_visible', description: 'Assert an element is visible', input_schema: { type: 'object', properties: { ref }, required: ['ref'] } },
  { name: 'expect_text', description: 'Assert an element contains text', input_schema: { type: 'object', properties: { ref, text: { type: 'string' } }, required: ['ref', 'text'] } },
  { name: 'expect_url', description: 'Assert the current URL contains a string', input_schema: { type: 'object', properties: { contains: { type: 'string' } }, required: ['contains'] } },
  { name: 'finish', description: 'The scenario is complete and verified by assertions', input_schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'give_up', description: 'The scenario cannot be completed as described', input_schema: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] } },
];

const ASSERTIONS = new Set(['expectVisible', 'expectText', 'expectUrl']);
const SNAPSHOT_MARKER = '\n\n--- page snapshot ---\n';

export class GiveUpError extends Error {}

export function toStep(name: string, input: Record<string, string>, snap: Snapshot): Step {
  const target = () => {
    const el = snap.elements.find((e) => e.ref === input.ref);
    if (!el) throw new Error(`Unknown ref "${input.ref}". Use a [ref] from the latest snapshot.`);
    return el.target;
  };
  switch (name) {
    case 'click': return { action: 'click', target: target() };
    case 'fill': return { action: 'fill', target: target(), value: input.value };
    case 'select_option': return { action: 'select', target: target(), value: input.label };
    case 'press_key': return input.ref ? { action: 'press', key: input.key, target: target() } : { action: 'press', key: input.key };
    case 'navigate': return { action: 'goto', url: input.url };
    case 'expect_visible': return { action: 'expectVisible', target: target() };
    case 'expect_text': return { action: 'expectText', target: target(), text: input.text };
    case 'expect_url': return { action: 'expectUrl', contains: input.contains };
    default: throw new Error(`Unknown tool ${name}`);
  }
}

/** Keep only the newest snapshot in the conversation so long scenarios don't blow up the context window. */
export function compact(messages: Message[]): Message[] {
  return messages.map((m, i) => {
    if (i === messages.length - 1 || typeof m.content === 'string' || m.role !== 'user') return m;
    return {
      ...m,
      content: m.content.map((b) =>
        b.type === 'tool_result' && typeof b.content === 'string' && b.content.includes(SNAPSHOT_MARKER)
          ? { ...b, content: b.content.split(SNAPSHOT_MARKER)[0] + ' (old snapshot omitted)' }
          : b,
      ),
    };
  });
}

export interface AgentOptions {
  scenario: string;
  startUrl: string;
  llm: LLM;
  maxTurns?: number;
  log?: (line: string) => void;
}

export async function runAgent(page: Page, opts: AgentOptions): Promise<Plan> {
  const { scenario, startUrl, llm } = opts;
  const log = opts.log ?? (() => {});
  const baseUrl = new URL(startUrl).origin;
  // Store the start as a path so the plan can be replayed against any environment (--base-url).
  const start = new URL(startUrl);
  const steps: Step[] = [{ action: 'goto', url: start.pathname + start.search + start.hash }];
  await execute(page, steps[0], baseUrl);
  await settle(page);
  let snap = await takeSnapshot(page);

  const messages: Message[] = [
    { role: 'user', content: `Scenario:\n${scenario}\n\nThe browser is open at ${startUrl}.${SNAPSHOT_MARKER}${formatSnapshot(snap)}` },
  ];

  for (let turn = 0; turn < (opts.maxTurns ?? 30); turn++) {
    const res = await llm.complete({ system: SYSTEM_PROMPT, tools: TOOLS, messages: compact(messages) });
    messages.push({ role: 'assistant', content: res.content });
    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (uses.length === 0) {
      messages.push({ role: 'user', content: 'Continue by calling a tool. Call finish when the scenario is verified.' });
      continue;
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const use of uses) {
      const input = use.input as Record<string, string>;
      if (use.name === 'give_up') throw new GiveUpError(input.reason);
      if (use.name === 'finish') {
        if (!steps.some((s) => ASSERTIONS.has(s.action))) {
          results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true, content: 'A test without assertions proves nothing. Add an assertion for the expected outcome, then call finish.' });
          continue;
        }
        log(`✔ finish: ${input.title}`);
        return { title: input.title, scenario, baseUrl, steps };
      }
      try {
        const step = toStep(use.name, input, snap);
        await execute(page, step, baseUrl);
        steps.push(step);
        log(`  ${stepToCode(step, baseUrl)}`);
        results.push({ type: 'tool_result', tool_use_id: use.id, content: 'OK' });
      } catch (err) {
        const msg = (err as Error).message.split('\n').slice(0, 6).join('\n');
        log(`  ✘ ${use.name}: ${msg.split('\n')[0]}`);
        results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true, content: `Failed: ${msg}` });
      }
    }
    await settle(page);
    // Attach one fresh snapshot to the last result so the model always sees the current page.
    snap = await takeSnapshot(page);
    const last = results[results.length - 1];
    last.content = `${last.content}${SNAPSHOT_MARKER}${formatSnapshot(snap)}`;
    messages.push({ role: 'user', content: results });
  }
  throw new Error(`Agent did not finish within ${opts.maxTurns ?? 30} turns`);
}
