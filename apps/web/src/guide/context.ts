// The intake guide in use: the shipped guide unless the deployment supplied an adviser overlay at boot (issue 3).
// Defaults to the shipped guide so a panel rendered without a provider behaves as it always did.
import { createContext, useContext } from 'react';
import { DEFAULT_GUIDE, type IntakeGuide } from './guide.js';

export const GuideContext = createContext<IntakeGuide>(DEFAULT_GUIDE);

export function useGuide(): IntakeGuide {
  return useContext(GuideContext);
}
