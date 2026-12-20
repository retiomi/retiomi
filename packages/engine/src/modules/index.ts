// The registered country modules (Decisions 63 and 64): reviewed code in the tree, keyed by the id of the country's
// root place. A second country is added here by pull request, never loaded at runtime.

import type { CountryRegistry } from '../country.js';
import { usModule } from './us/index.js';

export const COUNTRY_MODULES: CountryRegistry = { us: usModule };
