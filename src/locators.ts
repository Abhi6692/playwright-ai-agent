import type { Locator, Page } from '@playwright/test';
import type { Target } from './types.js';

/** Resolve a Target to a live Playwright locator. */
export function resolve(page: Page, t: Target): Locator {
  switch (t.by) {
    case 'role':
      return page.getByRole(t.role as Parameters<Page['getByRole']>[0], t.name ? { name: t.name, exact: t.exact ?? true } : undefined);
    case 'label':
      return page.getByLabel(t.value, { exact: true });
    case 'placeholder':
      return page.getByPlaceholder(t.value, { exact: true });
    case 'testid':
      return page.getByTestId(t.value);
    case 'text':
      return page.getByText(t.value, { exact: t.exact ?? false });
  }
}

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The same Target as TypeScript source, so generated specs read like hand-written ones. */
export function toCode(t: Target): string {
  switch (t.by) {
    case 'role':
      return t.name
        ? `page.getByRole(${q(t.role)}, { name: ${q(t.name)}${t.exact === false ? '' : ', exact: true'} })`
        : `page.getByRole(${q(t.role)})`;
    case 'label':
      return `page.getByLabel(${q(t.value)}, { exact: true })`;
    case 'placeholder':
      return `page.getByPlaceholder(${q(t.value)}, { exact: true })`;
    case 'testid':
      return `page.getByTestId(${q(t.value)})`;
    case 'text':
      return t.exact ? `page.getByText(${q(t.value)}, { exact: true })` : `page.getByText(${q(t.value)})`;
  }
}

export function describe(t: Target): string {
  switch (t.by) {
    case 'role':
      return `${t.role}${t.name ? ` "${t.name}"` : ''}`;
    case 'testid':
      return `[data-testid=${t.value}]`;
    default:
      return `${t.by} "${t.value}"`;
  }
}

export { q as quote };
