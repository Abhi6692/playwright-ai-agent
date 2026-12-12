import { describe, expect, it } from 'vitest';
import { toCode } from '../src/locators.js';
import { slug, stepToCode, toSpec } from '../src/codegen.js';
import { compact, toStep } from '../src/agent.js';
import type { Snapshot } from '../src/types.js';

describe('locator code generation', () => {
  it('prefers user-facing locators and escapes quotes', () => {
    expect(toCode({ by: 'role', role: 'button', name: "Don't save" })).toBe("page.getByRole('button', { name: 'Don\\'t save', exact: true })");
    expect(toCode({ by: 'label', value: 'Email' })).toBe("page.getByLabel('Email', { exact: true })");
    expect(toCode({ by: 'testid', value: 'cart-badge' })).toBe("page.getByTestId('cart-badge')");
  });
});

describe('spec generation', () => {
  const plan = {
    title: 'user can sign in',
    scenario: 'Log in\nSee products',
    baseUrl: 'http://localhost:4173',
    steps: [
      { action: 'goto' as const, url: 'http://localhost:4173/#/login' },
      { action: 'fill' as const, target: { by: 'label' as const, value: 'Username' }, value: 'standard_user' },
      { action: 'expectUrl' as const, contains: '#/products' },
    ],
  };
  it('writes a readable spec with relative URLs and web-first assertions', () => {
    const spec = toSpec(plan);
    expect(spec).toContain("test('user can sign in', async ({ page }) => {");
    expect(spec).toContain("await page.goto('/#/login');");
    expect(spec).toContain('// See products');
    expect(spec).toContain('await expect(page).toHaveURL(/#\\/products/);');
  });
  it('keeps URLs on other origins absolute', () => {
    expect(stepToCode({ action: 'goto', url: 'https://other.example.com/x' }, plan.baseUrl)).toContain('https://other.example.com/x');
  });
});

describe('agent helpers', () => {
  const snap: Snapshot = {
    url: 'u', title: 't', text: '',
    elements: [{ ref: 'e1', role: 'button', name: 'Sign in', target: { by: 'role', role: 'button', name: 'Sign in' } }],
  };
  it('maps refs to stable locators, never to refs or CSS', () => {
    expect(toStep('click', { ref: 'e1' }, snap)).toEqual({ action: 'click', target: { by: 'role', role: 'button', name: 'Sign in' } });
  });
  it('explains unknown refs so the model can recover', () => {
    expect(() => toStep('click', { ref: 'e9' }, snap)).toThrow(/Unknown ref "e9"/);
  });
  it('drops old snapshots from history but keeps the newest', () => {
    const marker = '\n\n--- page snapshot ---\n';
    const tr = (id: string) => ({ role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: id, content: `OK${marker}BIG PAGE` }] });
    const out = compact([tr('a'), { role: 'assistant', content: 'x' }, tr('b')]);
    expect(JSON.stringify(out[0])).not.toContain('BIG PAGE');
    expect(JSON.stringify(out[2])).toContain('BIG PAGE');
  });
  it('makes short, readable file names', () => {
    expect(slug('Checkout with two items shows the right total and confirms the order')).toBe('checkout-with-two-items-shows-the-right-total-and-confirms');
  });
});
