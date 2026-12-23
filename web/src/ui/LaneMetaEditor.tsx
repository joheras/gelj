// Lane details table (step 5.1 of the assistant and experiment page): lane names, the fixed metadata and the
// experiment's user-defined fields, which can be added, renamed, reordered and removed here.
import { useEffect, useState } from 'react';
import {
  addLaneField,
  extraValue,
  fieldNameError,
  fieldSuggestions,
  fieldTemplates,
  filledCount,
  FIXED_LANE_FIELDS,
  mergeFields,
  moveLaneField,
  removeLaneField,
  renameLaneField,
  setExtraValue,
} from '../core/lanefields';
import type { ExperimentInfo, Lane } from '../core/types';
import { listExperiments, onChange as onDbChange } from '../storage/db';

interface Props {
  lanes: Lane[];
  /** User-defined fields of the experiment, in display order. */
  fields: string[];
  onChange: (lanes: Lane[], fields: string[]) => void;
  /** Experiment being edited, left out of the suggestions. */
  experimentId?: string;
}

export function LaneMetaEditor({ lanes, fields, onChange, experimentId }: Props) {
  const [others, setOthers] = useState<ExperimentInfo[]>([]);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<{ from: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () => listExperiments().then(setOthers).catch(() => setOthers([]));
    load();
    return onDbChange(load);
  }, []);

  const suggestions = fieldSuggestions(others, fields, experimentId);
  const templates = fieldTemplates(others, experimentId);
  const update = (id: string, patch: Partial<Lane>) => onChange(lanes.map((l) => (l.id === id ? { ...l, ...patch } : l)), fields);
  const setValue = (id: string, field: string, value: string) =>
    onChange(
      lanes.map((l) => (l.id === id ? setExtraValue(l, field, value) : l)),
      fields,
    );

  const apply = (fn: () => { lanes: Lane[]; fields: string[] }) => {
    try {
      const r = fn();
      setError(null);
      onChange(r.lanes, r.fields);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  const add = (name = newName) => {
    if (apply(() => addLaneField(fields, lanes, name))) setNewName('');
  };

  const commitRename = () => {
    if (!renaming) return;
    if (renaming.value.trim() === renaming.from || apply(() => renameLaneField(fields, lanes, renaming.from, renaming.value))) setRenaming(null);
  };

  const remove = (f: string) => {
    const n = filledCount(lanes, f);
    if (n > 0 && !window.confirm(`Remove the field "${f}" and its values in ${n} lane${n === 1 ? '' : 's'}?`)) return;
    apply(() => removeLaneField(fields, lanes, f));
  };

  const newNameError = newName.trim() ? fieldNameError(newName, fields) : null;

  return (
    <div className="stack lane-meta-editor">
      <div className="row small">
        <input
          type="text"
          list="lane-field-suggestions"
          placeholder="New field, e.g. Source"
          value={newName}
          aria-label="New field name"
          onChange={(e) => {
            setNewName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
          style={{ width: 200 }}
        />
        <datalist id="lane-field-suggestions">
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <button onClick={() => add()} disabled={!newName.trim() || !!newNameError} title={newNameError ?? 'Add a column to the lane table'}>
          + Add field
        </button>
        {templates.length > 0 && (
          <select
            value=""
            aria-label="Copy the fields of another experiment"
            onChange={(e) => {
              const t = templates[Number(e.target.value)];
              if (t) apply(() => ({ lanes, fields: mergeFields(fields, t.fields) }));
            }}
          >
            <option value="">Use the fields of…</option>
            {templates.map((t, i) => (
              <option key={i} value={i}>
                {t.name}: {t.fields.join(', ')}
              </option>
            ))}
          </select>
        )}
        {suggestions.length > 0 && fields.length === 0 && (
          <span className="muted">
            Used before:{' '}
            {suggestions.slice(0, 5).map((s, i) => (
              <span key={s}>
                {i > 0 && ', '}
                <button className="link" onClick={() => add(s)} title={`Add the field "${s}"`}>
                  {s}
                </button>
              </span>
            ))}
          </span>
        )}
      </div>
      {(error || newNameError) && <div className="alert error small">{error ?? newNameError}</div>}
      <div className="table-wrap">
        <table className="grid small">
          <thead>
            <tr>
              <th>Lane</th>
              {FIXED_LANE_FIELDS.map(([, label]) => (
                <th key={label}>{label}</th>
              ))}
              {fields.map((f, i) => (
                <th key={f} className="extra-field" title="User-defined field">
                  {renaming?.from === f ? (
                    <input
                      type="text"
                      autoFocus
                      value={renaming.value}
                      aria-label={`New name of the field ${f}`}
                      onChange={(e) => setRenaming({ from: f, value: e.target.value })}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename();
                        if (e.key === 'Escape') {
                          setRenaming(null);
                          setError(null);
                        }
                      }}
                      style={{ width: 140, textTransform: 'none' }}
                    />
                  ) : (
                    <span className="row" style={{ flexWrap: 'nowrap', gap: 2 }}>
                      <span>{f}</span>
                      <button className="link field-tool" onClick={() => setRenaming({ from: f, value: f })} title={`Rename "${f}"`} aria-label={`Rename the field ${f}`}>
                        ✎
                      </button>
                      <button
                        className="link field-tool"
                        disabled={i === 0}
                        onClick={() => onChange(lanes, moveLaneField(fields, f, -1))}
                        title="Move left"
                        aria-label={`Move the field ${f} left`}
                      >
                        ◂
                      </button>
                      <button
                        className="link field-tool"
                        disabled={i === fields.length - 1}
                        onClick={() => onChange(lanes, moveLaneField(fields, f, 1))}
                        title="Move right"
                        aria-label={`Move the field ${f} right`}
                      >
                        ▸
                      </button>
                      <button className="link field-tool danger" onClick={() => remove(f)} title={`Remove "${f}"`} aria-label={`Remove the field ${f}`}>
                        ✕
                      </button>
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lanes.map((l) => (
              <tr key={l.id}>
                <td style={{ minWidth: 130 }}>
                  <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                    <input type="text" value={l.name} onChange={(e) => update(l.id, { name: e.target.value })} aria-label="Lane name" />
                    {l.isReference && <span className="badge ref">ref</span>}
                  </div>
                </td>
                {FIXED_LANE_FIELDS.map(([key, label]) => (
                  <td key={key} style={{ minWidth: 100 }}>
                    <input type="text" value={l.meta[key]} aria-label={label} onChange={(e) => update(l.id, { meta: { ...l.meta, [key]: e.target.value } })} />
                  </td>
                ))}
                {fields.map((f) => (
                  <td key={f} style={{ minWidth: 120 }}>
                    <input type="text" value={extraValue(l, f)} aria-label={f} onChange={(e) => setValue(l.id, f, e.target.value)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
