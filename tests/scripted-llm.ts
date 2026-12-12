import type Anthropic from '@anthropic-ai/sdk';
import type { LLM, LLMResponse, Message } from '../src/agent.js';

/** One intended tool call. `el` is the element's visible name; the scripted model looks up its [ref] in the latest snapshot. */
export interface Intent { tool: string; el?: string; role?: string; input?: Record<string, string> }

/**
 * Stands in for Claude in tests: it reads the same snapshots Claude would and answers with real tool_use blocks,
 * so the agent loop, ref resolution, error handling and code generation are exercised end to end in a real browser.
 */
export class ScriptedLLM implements LLM {
  calls = 0;
  seen: Message[][] = [];
  constructor(private intents: Intent[]) {}

  async complete(req: { messages: Message[] }): Promise<LLMResponse> {
    this.seen.push(req.messages);
    const intent = this.intents[this.calls++];
    if (!intent) return { content: [{ type: 'text', text: 'nothing left to do', citations: null } as Anthropic.TextBlock] };
    const input: Record<string, string> = { ...intent.input };
    if (intent.el) input.ref = findRef(latestSnapshot(req.messages), intent.el, intent.role);
    return { content: [{ type: 'tool_use', id: `t${this.calls}`, name: intent.tool, input } as Anthropic.ToolUseBlock] };
  }
}

function latestSnapshot(messages: Message[]): string {
  const last = messages[messages.length - 1];
  if (typeof last.content === 'string') return last.content;
  return last.content.map((b) => ('content' in b && typeof b.content === 'string' ? b.content : '')).join('\n');
}

function findRef(snapshot: string, name: string, role?: string): string {
  const line = snapshot
    .split('\n')
    .find((l) => (l.includes(`${role ?? ''} "${name}"`) && /^\[e\d+\]/.test(l)) || l.includes(`testid=${name}`));
  if (!line) return 'e999';
  return line.match(/^\[(e\d+)\]/)![1];
}
