// The layout switch (layout/variant.ts): A and B differ only in where the overview sits. It lives in the Settings menu.
import { useVariant, VARIANT_LABELS, writeVariant, type Variant } from './variant.js';

/** The layout trial switch (layout/variant.ts): A and B differ only in where the overview sits. */
export function LayoutSwitch({ testId = 'layout-switch' }: { testId?: string }) {
  const variant = useVariant();
  return (
    <label className="layout-switch">
      <span>Layout</span>
      <span className="control select">
        <select
          value={variant}
          onChange={(e) => writeVariant(e.target.value as Variant)}
          data-testid={testId}
          aria-label="Plan layout"
        >
          {(['a', 'b'] as const).map((v) => (
            <option key={v} value={v}>
              {VARIANT_LABELS[v]}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}
