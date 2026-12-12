import { chromium, expect, type Browser, type Page } from '@playwright/test';
import type { Step } from './types.js';
import { describe, resolve } from './locators.js';

/** Launch Chromium. Set CHROME_PATH to use an installed Chrome instead of Playwright's bundled build. */
export async function launch(headless = true): Promise<Browser> {
  return chromium.launch({ headless, executablePath: process.env.CHROME_PATH || undefined });
}

export function absolute(url: string, baseUrl: string): string {
  return /^https?:\/\//.test(url) ? url : new URL(url, baseUrl).toString();
}

/** Execute one step the way the generated test will, so anything the agent records is known to work. */
export async function execute(page: Page, step: Step, baseUrl: string, timeout = 5000): Promise<void> {
  switch (step.action) {
    case 'goto':
      await page.goto(absolute(step.url, baseUrl));
      return;
    case 'click':
      await resolve(page, step.target).click({ timeout });
      return;
    case 'fill':
      await resolve(page, step.target).fill(step.value, { timeout });
      return;
    case 'select':
      await resolve(page, step.target).selectOption({ label: step.value }, { timeout }).catch(() =>
        resolve(page, step.target).selectOption(step.value, { timeout }),
      );
      return;
    case 'press':
      await (step.target ? resolve(page, step.target).press(step.key, { timeout }) : page.keyboard.press(step.key));
      return;
    case 'expectVisible':
      await expect(resolve(page, step.target), `${describe(step.target)} should be visible`).toBeVisible({ timeout });
      return;
    case 'expectText':
      await expect(resolve(page, step.target)).toContainText(step.text, { timeout });
      return;
    case 'expectUrl':
      await expect(page).toHaveURL(new RegExp(escapeRe(step.contains)), { timeout });
      return;
  }
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Wait until the page stops changing (SPA re-renders, hash routing, async UI) before taking a snapshot.
 * Without this the agent can be shown the page from before its own click took effect.
 */
export async function settle(page: Page, { quietMs = 150, maxMs = 3000 } = {}): Promise<void> {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  const deadline = Date.now() + maxMs;
  let last = '';
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    const now = await page.evaluate('location.href + document.body.innerHTML.length').catch(() => '');
    if (now !== last) {
      last = String(now);
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= quietMs) return;
    await page.waitForTimeout(50);
  }
}
