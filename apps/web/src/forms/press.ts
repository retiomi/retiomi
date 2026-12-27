// A text field saves when it loses focus, and pressing a button takes the focus away before the button is released.
// A save that redraws the page in between (a longer row, an error line) moves the button out from under the pointer,
// and the browser then drops the click (issue 223). So a save caused by a press waits for the press to end.

import type { KeyboardEvent } from 'react';

let pressing = false;
let waiting: (() => void)[] = [];

function release(): void {
  pressing = false;
  const run = waiting;
  waiting = [];
  for (const save of run) save();
}

/**
 * Runs a field's save on blur: now, or, when a mouse press or tap took the focus, once that press ends. On a click
 * the save runs before the click's own handler, so the handler sees the saved plan.
 */
export function afterPress(save: () => void): void {
  if (pressing) waiting.push(save);
  else save();
}

/** The handlers of a text box that saves when the household leaves it: focus moving away, or Enter. */
export function saveOnLeave(save: () => void) {
  return {
    onBlur: () => afterPress(save),
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') e.currentTarget.blur();
    },
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener(
    'mousedown',
    (e) => {
      if (e.button !== 0) return; // only the left button clicks: the others neither start nor end a press
      release(); // a press whose end never arrived
      // a select opens its menu on the press itself and may send no mouseup
      pressing = !(e.target instanceof Element && e.target.closest('select'));
    },
    true,
  );
  window.addEventListener('click', release, true);
  // a press that ends with no click (a drag off the button): the click, when there is one, comes before the timer
  window.addEventListener('mouseup', (e) => e.button === 0 && setTimeout(release, 0), true);
  // typing with the button still down: the save runs now, so a second field cannot save from values older than it
  window.addEventListener('keydown', (e) => !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key) && release(), true);
  // these can swallow the mouseup
  window.addEventListener('dragstart', release, true);
  window.addEventListener('contextmenu', release, true);
  window.addEventListener('blur', (e) => e.target === e.currentTarget && release(), true);
}
