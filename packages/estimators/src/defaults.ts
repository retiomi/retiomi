// Scope and essential defaults by budget category (D3 BudgetLine, Decision 25). Shared by the cost-of-living
// estimator and the statement roll-up; the household can change any of them on the card.

import type { BudgetCategory, BudgetScope } from '@planner/engine';

export const SCOPE_DEFAULT: Record<BudgetCategory, BudgetScope> = {
  housing: 'home',
  utilities: 'home',
  insurance: 'home',
  healthcare: 'home',
  education: 'home',
  groceries: 'follows-me',
  dining: 'follows-me',
  transport: 'follows-me',
  leisure: 'follows-me',
  other: 'follows-me',
  travel: 'everywhere',
  subscriptions: 'everywhere',
  gifts: 'everywhere',
  familySupport: 'everywhere',
};

export const ESSENTIAL_DEFAULT: Record<BudgetCategory, boolean> = {
  housing: true,
  utilities: true,
  insurance: true,
  healthcare: true,
  groceries: true,
  transport: true,
  education: false,
  dining: false,
  leisure: false,
  other: false,
  travel: false,
  subscriptions: false,
  gifts: false,
  familySupport: false,
};

export const CATEGORY_LABEL: Record<BudgetCategory, string> = {
  housing: 'Housing',
  utilities: 'Utilities',
  insurance: 'Insurance',
  healthcare: 'Healthcare',
  education: 'Education',
  groceries: 'Groceries',
  dining: 'Dining out',
  transport: 'Local transport',
  leisure: 'Leisure',
  other: 'Other',
  travel: 'Travel',
  subscriptions: 'Subscriptions',
  gifts: 'Gifts',
  familySupport: 'Family support',
};
