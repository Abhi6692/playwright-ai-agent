import type { Page } from '@playwright/test';
import type { Plan } from './types.js';
import { execute } from './browser.js';
import { stepToCode } from './codegen.js';

export interface ReplayResult {
  ok: boolean;
  failedStep?: number;
  error?: string;
}

/**
 * Replay a plan in a fresh page. The agent already ran every step once, but a fresh session
 * catches hidden dependencies on earlier state (cookies, leftover cart items, timing luck).
 */
export async function replay(page: Page, plan: Plan, log: (s: string) => void = () => {}): Promise<ReplayResult> {
  for (let i = 0; i < plan.steps.length; i++) {
    try {
      await execute(page, plan.steps[i], plan.baseUrl);
      log(`  ✔ ${stepToCode(plan.steps[i], plan.baseUrl)}`);
    } catch (err) {
      const error = (err as Error).message.split('\n')[0];
      log(`  ✘ ${stepToCode(plan.steps[i], plan.baseUrl)}\n    ${error}`);
      return { ok: false, failedStep: i, error };
    }
  }
  return { ok: true };
}
