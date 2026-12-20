// Two things outside a component ask another to open: the save status opens the Settings menu, and the Settings menu
// opens the assistant's settings, which show in the conversation panel. Each owner registers how; nothing happens when
// the owner is not on screen.
let menuOpener: (() => void) | null = null;
let assistantOpener: (() => void) | null = null;

export function registerSettingsMenu(fn: (() => void) | null): void {
  menuOpener = fn;
}

export function openSettingsMenu(): void {
  menuOpener?.();
}

export function registerAssistantSettings(fn: (() => void) | null): void {
  assistantOpener = fn;
}

export function openAssistantSettings(): void {
  assistantOpener?.();
}
