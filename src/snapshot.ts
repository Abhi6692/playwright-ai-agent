import type { Page } from '@playwright/test';
import type { Snapshot, SnapshotElement, Target } from './types.js';
import { resolve } from './locators.js';

interface RawElement {
  role: string;
  name: string;
  label: string;
  placeholder: string;
  testid: string;
  text: string;
  value?: string;
  disabled: boolean;
}

/** Runs inside the page. Kept as plain JavaScript text so bundlers/transpilers can't inject helpers into it. */
const COLLECT_ELEMENTS = `(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && !el.closest('[hidden]');
    };
    const roleOf = (el) => {
      const explicit = el.getAttribute('role');
      if (explicit) return explicit;
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'a' && el.hasAttribute('href')) return 'link';
      if (tag === 'button' || (tag === 'input' && ['submit', 'button'].includes(type))) return 'button';
      if (tag === 'select') return 'combobox';
      if (tag === 'textarea') return 'textbox';
      if (tag === 'input') return type === 'checkbox' ? 'checkbox' : type === 'radio' ? 'radio' : 'textbox';
      if (/^h[1-6]$/.test(tag)) return 'heading';
      return '';
    };
    const labelOf = (el) => {
      const id = el.getAttribute('id');
      const byFor = id ? document.querySelector(\`label[for="\${CSS.escape(id)}"]\`) : null;
      const lab = byFor ?? el.closest('label');
      if (!lab) return '';
      const clone = lab.cloneNode(true);
      clone.querySelectorAll('input,select,textarea').forEach((n) => n.remove());
      return clone.innerText.trim();
    };
    const sel = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=alert],h1,h2,h3,[data-testid]';
    return [...document.querySelectorAll(sel)].filter(visible).map((el) => {
      const label = labelOf(el);
      const aria = el.getAttribute('aria-label') || '';
      const text = (el.innerText || '').trim().replace(/\\s+/g, ' ');
      const role = roleOf(el);
      return {
        role,
        name: aria || label || (role === 'textbox' ? '' : text) || el.getAttribute('placeholder') || '',
        label,
        placeholder: el.getAttribute('placeholder') || '',
        testid: el.getAttribute('data-testid') || '',
        text: text.slice(0, 120),
        value: 'value' in el ? String(el.value ?? '') : undefined,
        disabled: el.disabled === true,
      };
    });
  })()`;

/**
 * A compact, model-friendly view of the page: visible text plus every element a user could act on
 * or a test could assert on, each with a locator that Playwright confirms matches exactly one element.
 * Brittle CSS/XPath never reaches the model, so it can't end up in the generated test.
 */
export async function takeSnapshot(page: Page, maxText = 2500): Promise<Snapshot> {
  const raw = (await page.evaluate(COLLECT_ELEMENTS)) as RawElement[];

  const elements: SnapshotElement[] = [];
  for (const r of raw) {
    const target = await uniqueTarget(page, r);
    if (!target) continue;
    elements.push({
      ref: `e${elements.length + 1}`,
      role: r.role || (r.testid ? 'element' : 'text'),
      name: (r.name || r.text).replace(/\s+/g, ' ').slice(0, 80),
      target,
      value: r.role === 'textbox' || r.role === 'combobox' ? r.value : undefined,
      disabled: r.disabled || undefined,
    });
  }

  const text = (await page.locator('body').innerText()).replace(/\n{2,}/g, '\n').trim();
  return { url: page.url(), title: await page.title(), text: text.slice(0, maxText), elements };
}

/** Try locators in Playwright's recommended order and keep the first that matches exactly one element. */
async function uniqueTarget(page: Page, r: RawElement): Promise<Target | undefined> {
  const candidates: Target[] = [];
  if (r.role && r.name && r.role !== 'alert') candidates.push({ by: 'role', role: r.role, name: r.name });
  if (r.label) candidates.push({ by: 'label', value: r.label });
  if (r.placeholder) candidates.push({ by: 'placeholder', value: r.placeholder });
  if (r.testid) candidates.push({ by: 'testid', value: r.testid });
  if (r.role === 'alert') candidates.push({ by: 'role', role: 'alert' });
  for (const c of candidates) {
    try {
      if ((await resolve(page, c).count()) === 1) return c;
    } catch {
      /* invalid role etc. */
    }
  }
  return undefined;
}

export function formatSnapshot(s: Snapshot): string {
  const lines = s.elements.map((e) => {
    const extra = [e.target.by === 'testid' ? `testid=${e.target.value}` : '', e.value ? `value="${e.value}"` : '', e.disabled ? 'disabled' : ''].filter(Boolean).join(' ');
    return `[${e.ref}] ${e.role} "${e.name}"${extra ? ` (${extra})` : ''}`;
  });
  return `URL: ${s.url}\nTitle: ${s.title}\n\nVisible text:\n${s.text}\n\nElements (use the [ref] in tool calls):\n${lines.join('\n')}`;
}
