import { locationName } from '../format/plan.js';
import { usePacks } from './context.js';

export interface LocationPickerProps {
  id: string;
  value: string;
  onChange: (locationId: string) => void;
  label?: string;
  /** Include country and region packs (tax residence pickers want them; a home wants a place). */
  levels?: ('city' | 'region' | 'country')[];
  /** Id of the field's hint, read with the select. */
  describedBy?: string | undefined;
}

export function LocationPicker({ id, value, onChange, label, levels, describedBy }: LocationPickerProps) {
  const { listing, packs } = usePacks();
  const shown = levels ? listing.filter((p) => levels.includes(p.level)) : listing;
  const text = (p: (typeof shown)[number]) => (p.level === 'city' ? locationName(packs, p.id) : p.level === 'region' ? `${p.name}, anywhere in the state` : `${p.name}, anywhere in the country`);
  return (
    <select id={id} aria-label={label ?? 'Location'} aria-describedby={describedBy} value={value} onChange={(e) => onChange(e.target.value)} data-testid="location-picker">
      {!shown.some((p) => p.id === value) && <option value={value}>{value ? locationName(packs, value) : 'Choose a place'}</option>}
      {shown.map((p) => (
        <option key={p.id} value={p.id}>
          {text(p)}
        </option>
      ))}
    </select>
  );
}
