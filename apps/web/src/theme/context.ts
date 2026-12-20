import { createContext, useContext } from 'react';
import type { ThemeChoice } from './apply.js';
import type { LoadedTheme } from './load.js';
import type { Variant } from './schema.js';

export interface ThemeContextValue {
  loaded: LoadedTheme;
  variant: Variant;
  choice: ThemeChoice;
  setChoice: (choice: ThemeChoice) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const v = useContext(ThemeContext);
  if (!v) throw new Error('useTheme: no ThemeContext provider above this component');
  return v;
}
