/** How a step finds its element. Mirrors Playwright's recommended user-facing locators. */
export type Target =
  | { by: 'role'; role: string; name?: string; exact?: boolean }
  | { by: 'label'; value: string }
  | { by: 'placeholder'; value: string }
  | { by: 'testid'; value: string }
  | { by: 'text'; value: string; exact?: boolean };

export type Step =
  | { action: 'goto'; url: string }
  | { action: 'click'; target: Target }
  | { action: 'fill'; target: Target; value: string }
  | { action: 'select'; target: Target; value: string }
  | { action: 'press'; key: string; target?: Target }
  | { action: 'expectVisible'; target: Target }
  | { action: 'expectText'; target: Target; text: string }
  | { action: 'expectUrl'; contains: string };

/** A recorded, replayable test: what the agent did, in a form that turns into code deterministically. */
export interface Plan {
  title: string;
  scenario: string;
  baseUrl: string;
  steps: Step[];
}

export interface SnapshotElement {
  ref: string; // e1, e2... valid for this snapshot only
  role: string;
  name: string;
  target: Target; // unique locator chosen for this element
  value?: string;
  disabled?: boolean;
}

export interface Snapshot {
  url: string;
  title: string;
  text: string; // visible text, truncated
  elements: SnapshotElement[];
}
