import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { groupSelection, isoDate, searchExperiments, searchTerms, type SearchExperiment, type SearchLane } from '../core/expsearch';

export interface PickerLane extends SearchLane {
  name: string;
  /** Short description (strain, species…). */
  detail?: string;
  /** Badges after the name (marker lane, library type…). */
  badges?: ReactNode;
  /** Number of bands, shown on the right. */
  bands?: number;
  /** Not offered for selection (e.g. marker lanes while they are hidden); still listed in the selection if selected. */
  hidden?: boolean;
}

export interface PickerExperiment extends SearchExperiment {
  lanes: PickerLane[];
  /** Laboratory or other context shown next to the name. */
  subtitle?: string;
  badge?: ReactNode;
}

interface Props {
  experiments: PickerExperiment[];
  selected: ReadonlySet<string>;
  onToggle: (keys: string[], on: boolean) => void;
  onClear: () => void;
  /** Extra options shown under the search box (e.g. "Show marker lanes"). */
  options?: ReactNode;
  placeholder?: string;
}

/** Experiments listed at once in the drop-down; the rest are reached by refining the search. */
const LIMIT = 50;
/** Lanes of an experiment listed in the selection before "+ n more". */
const CHIPS = 10;

/**
 * Searchable selector of experiments and of their lanes: search experiments (by name, laboratory, date or lane
 * metadata), choose one to tick its lanes, and review or edit the selection grouped by experiment.
 */
export function ExperimentPicker({ experiments, selected, onToggle, onClear, options, placeholder }: Props) {
  const id = useId();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [current, setCurrent] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const offered = useMemo(
    () => experiments.map((e) => ({ ...e, lanes: e.lanes.filter((l) => !l.hidden) })).filter((e) => e.lanes.length > 0),
    [experiments],
  );
  const hits = useMemo(() => searchExperiments(offered, deferred), [offered, deferred]);
  const shown = hits.slice(0, LIMIT);
  const searching = searchTerms(deferred).length > 0;
  const hitLanes = useMemo(() => new Map(hits.map((h) => [h.item.id, new Set(h.lanes)])), [hits]);
  const groups = useMemo(() => groupSelection(experiments, selected), [experiments, selected]);
  const laneByKey = useMemo(() => new Map(experiments.flatMap((e) => e.lanes.map((l) => [l.key, l] as const))), [experiments]);
  const cur = offered.find((e) => e.id === current) ?? null;
  // Lanes matching the search, when only some lanes of the experiment do.
  const curHits = cur && searching ? hitLanes.get(cur.id) : undefined;
  const matching = cur && curHits && curHits.size < cur.lanes.length ? curHits : null;

  useEffect(() => {
    if (open) document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, id]);
  const total = groups.reduce((s, g) => s + g.lanes.length, 0);
  const allMatching = searching ? hits.flatMap((h) => h.lanes) : [];

  const choose = (expId: string) => {
    setCurrent(expId);
    setOpen(false);
    // Focus the lane list, so that keyboard users go on ticking lanes.
    requestAnimationFrame(() => panelRef.current?.focus());
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const n = shown.length;
      if (n) setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % n : (a - 1 + n) % n));
    } else if (e.key === 'Home' && open) {
      setActive(0);
    } else if (e.key === 'End' && open) {
      setActive(Math.max(0, shown.length - 1));
    } else if (e.key === 'Enter') {
      if (open && shown[active]) {
        e.preventDefault();
        choose(shown[active].item.id);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      } else if (query) setQuery('');
    }
  };

  const describe = (e: PickerExperiment) => [e.subtitle, isoDate(e.date)].filter(Boolean).join(' · ');
  const optionId = (i: number) => `${id}-opt-${i}`;

  return (
    <div className="picker stack">
      <div className="picker-search">
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-label="Search experiments"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? optionId(active) : undefined}
          placeholder={placeholder ?? 'Search experiments by name, laboratory, date, strain, species…'}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        {open && (
          <ul className="picker-list" id={`${id}-list`} role="listbox" aria-label="Experiments">
            {shown.map((h, i) => {
              const e = h.item;
              const sel = e.lanes.filter((l) => selected.has(l.key)).length;
              return (
                <li
                  key={e.id}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? 'active' : ''}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(e.id)}
                >
                  <div className="row" style={{ gap: 6 }}>
                    <strong>{e.name}</strong>
                    {e.badge}
                    <span className="spacer" />
                    {sel > 0 && <span className="badge ok">{sel} selected</span>}
                  </div>
                  <div className="small muted">
                    {describe(e)} · {e.lanes.length} lane
                    {e.lanes.length === 1 ? '' : 's'}
                    {searching && h.lanes.length < e.lanes.length && ` · ${h.lanes.length} matching`}
                  </div>
                </li>
              );
            })}
            {hits.length === 0 && <li className="small muted picker-note">No experiment matches the search.</li>}
            {hits.length > LIMIT && (
              <li className="small muted picker-note">
                Showing {LIMIT} of {hits.length} experiments: refine the search to find the others.
              </li>
            )}
          </ul>
        )}
      </div>
      <div className="row small">
        {searching && (
          <button
            onClick={() => onToggle(allMatching, true)}
            disabled={allMatching.length === 0}
            title="Select the lanes matching the search in every experiment found"
          >
            Select {allMatching.length} matching lane
            {allMatching.length === 1 ? '' : 's'} ({hits.length} experiment
            {hits.length === 1 ? '' : 's'})
          </button>
        )}
        {options}
        <span className="spacer" />
        <span className="muted" aria-live="polite">
          {total} selected
        </span>
      </div>

      {cur && (
        <div className="picker-lanes" ref={panelRef} tabIndex={-1} aria-label={`Lanes of ${cur.name}`} role="group">
          <div className="picker-lanes-head stack">
            <div className="row small">
              <strong>{cur.name}</strong>
              {cur.badge}
              <span className="muted">{describe(cur)}</span>
              <span className="spacer" />
              <button className="link" aria-label="Close the lane list" title="Close" onClick={() => setCurrent(null)}>
                ✕
              </button>
            </div>
            <div className="row small">
              <button
                onClick={() =>
                  onToggle(
                    cur.lanes.map((l) => l.key),
                    true,
                  )
                }
              >
                All
              </button>
              {matching && matching.size > 0 && (
                <button onClick={() => onToggle([...matching], true)} title="Lanes matching the search">
                  Matching ({matching.size})
                </button>
              )}
              <button
                onClick={() =>
                  onToggle(
                    cur.lanes.map((l) => l.key),
                    false,
                  )
                }
              >
                None
              </button>
              <span className="spacer" />
              <span className="muted">
                {cur.lanes.filter((l) => selected.has(l.key)).length} / {cur.lanes.length} selected
              </span>
            </div>
          </div>
          <table className="grid small">
            <tbody>
              {cur.lanes.map((l) => (
                <tr key={l.key} className={matching?.has(l.key) ? 'match' : ''}>
                  <td style={{ width: 28 }}>
                    <input
                      type="checkbox"
                      checked={selected.has(l.key)}
                      aria-label={`Select ${l.name}`}
                      onChange={(ev) => onToggle([l.key], ev.target.checked)}
                    />
                  </td>
                  <td>
                    {l.name} {l.badges}
                  </td>
                  <td className="muted">{l.detail}</td>
                  {l.bands !== undefined && (
                    <td className="muted" style={{ textAlign: 'right' }}>
                      {l.bands}b
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {groups.length > 0 ? (
        <div className="picker-selection stack" aria-label="Selected lanes">
          <div className="row small">
            <strong>
              {total} lane{total === 1 ? '' : 's'} from {groups.length} experiment{groups.length === 1 ? '' : 's'}
            </strong>
            <span className="spacer" />
            <button className="link" onClick={onClear}>
              Clear all
            </button>
          </div>
          {groups.map(({ item, lanes }) => {
            const more = expanded.has(item.id);
            const list = more ? lanes : lanes.slice(0, CHIPS);
            return (
              <div className="sel-group" key={item.id}>
                <div className="row small" style={{ gap: 6 }}>
                  <button
                    className="link"
                    onClick={() => choose(item.id)}
                    title="Show the lanes of this experiment"
                    disabled={!offered.some((e) => e.id === item.id)}
                  >
                    {item.name}
                  </button>
                  <span className="muted">
                    {lanes.length} / {item.lanes.length} lanes
                  </span>
                  <span className="spacer" />
                  <button
                    className="link"
                    aria-label={`Remove ${item.name} from the selection`}
                    title="Remove this experiment"
                    onClick={() => onToggle(lanes, false)}
                  >
                    ✕
                  </button>
                </div>
                <div className="chips">
                  {list.map((k) => (
                    <span className="chip" key={k}>
                      {laneByKey.get(k)?.name ?? k}
                      <button
                        aria-label={`Remove ${laneByKey.get(k)?.name ?? k} of ${item.name}`}
                        title="Remove"
                        onClick={() => onToggle([k], false)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {lanes.length > CHIPS && (
                    <button
                      className="link small"
                      onClick={() =>
                        setExpanded((s) => {
                          const n = new Set(s);
                          if (more) n.delete(item.id);
                          else n.add(item.id);
                          return n;
                        })
                      }
                    >
                      {more ? 'Show less' : `+ ${lanes.length - CHIPS} more`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        !cur && <div className="empty small">Search or browse the experiments above and choose one to tick the lanes to use.</div>
      )}
    </div>
  );
}
