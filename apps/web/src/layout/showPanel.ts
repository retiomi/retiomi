// "See in plan" from the chat: on a phone one panel shows at a time, so the link has to switch the tab. The layout
// registers how; on wider screens both panels are visible and nothing is registered.
export type Tab = 'conversation' | 'preview';

let switcher: ((tab: Tab) => void) | null = null;

export function registerPanelSwitcher(fn: ((tab: Tab) => void) | null): void {
  switcher = fn;
}

export function showPanel(tab: Tab): void {
  switcher?.(tab);
}
