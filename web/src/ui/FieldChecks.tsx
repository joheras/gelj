/**
 * Checkboxes to choose fields. The susceptibilities and genes (`panel`), which can be dozens, are in a group that starts
 * closed and says how many of them are chosen.
 */
export function FieldChecks<K extends string>({
  fields,
  chosen,
  panel,
  onToggle,
}: {
  fields: [K, string][];
  chosen: K[];
  panel: ReadonlySet<K>;
  onToggle: (field: K, on: boolean) => void;
}) {
  const check = ([k, l]: [K, string]) => (
    <label className="check" key={k}>
      <input type="checkbox" checked={chosen.includes(k)} onChange={(e) => onToggle(k, e.target.checked)} />
      {l}
    </label>
  );
  const grouped = fields.filter(([k]) => panel.has(k));
  const ticked = grouped.filter(([k]) => chosen.includes(k)).length;
  return (
    <>
      {fields.filter(([k]) => !panel.has(k)).map(check)}
      {grouped.length > 0 && (
        <details style={{ flexBasis: '100%' }}>
          <summary>
            Susceptibilities and genes ({grouped.length}
            {ticked ? `, ${ticked} chosen` : ''})
          </summary>
          <div className="row" style={{ marginTop: 6 }}>
            {grouped.map(check)}
          </div>
        </details>
      )}
    </>
  );
}
