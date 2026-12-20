// The text alternative every chart carries (D7 accessibility, docs/design.md 4.15): the same numbers as a table,
// read by screen readers at all times and shown on screen with "Show the table".
import { useId, useState } from 'react';

export interface HiddenTableProps {
  caption: string;
  columns: string[];
  rows: (string | number)[][];
  testId?: string;
  /** Body cells hold numbers (right-aligned, rule 2.20); false for text such as place names. */
  numeric?: boolean;
}

export function HiddenTable({ caption, columns, rows, testId, numeric = true }: HiddenTableProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="chart-table">
      <button type="button" className="btn quiet chart-table-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} data-action="show-table">
        {open ? 'Hide the table' : 'Show the table'}
      </button>
      <div id={id} className={open ? 'table-scroll' : 'visually-hidden'}>
        <table data-testid={testId ?? 'chart-table'} className={open ? 'data' : undefined}>
          <caption className={open ? 'visually-hidden' : undefined}>{caption}</caption>
          <thead>
            <tr>
              {columns.map((c, j) => (
                <th key={c} scope="col" className={j > 0 && numeric ? 'num' : undefined}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((cell, j) =>
                  j === 0 ? (
                    <th key={j} scope="row">
                      {cell}
                    </th>
                  ) : (
                    <td key={j} className={numeric ? 'num' : undefined}>
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
