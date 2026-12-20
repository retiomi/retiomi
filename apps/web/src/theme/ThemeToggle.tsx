import { useTheme } from './context.js';

/** The theme choice as a small labelled select: in the header before a plan is open, inside Settings after. */
export function ThemeToggle() {
  const { choice, setChoice, variant } = useTheme();
  return (
    <label className="theme-choice">
      <span className="label-text">Theme</span>
      <select aria-label="Theme" value={choice} onChange={(e) => setChoice(e.target.value as 'light' | 'dark' | 'system')} data-testid="theme-toggle" data-variant={variant}>
        <option value="system">Match my device</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
