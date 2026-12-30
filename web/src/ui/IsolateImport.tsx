import { useMemo, useRef, useState } from 'react';
import { amrColumns, amrTable, readAmrFiles, unsureIsolates, type AmrFile, type AmrResults } from '../core/amrtables';
import { parseDelimited, type ParsedTable } from '../core/bandtable';
import { applyIsolateData, countChanges, guessJoin, isolateColumns, matchIsolates, type JoinField, type TargetLane } from '../core/isolatedata';
import { storageErrorMessage, updateExperiments } from '../storage/db';
import { Dialog } from './Dialog';

const SAMPLE = 'isolate-data.csv';
const KINDS = { sir: 'S/I/R', gene: 'present/absent' };

const someOf = (names: string[]) => `${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface Props {
  /** The lanes of the comparison, without the markers. */
  lanes: TargetLane[];
  /** Lane fields that can identify the isolate, with their names. */
  fields: [JoinField, string][];
  /** `panelFields`: names of the imported fields that the panel can draw. */
  onDone: (message: string, panelFields: string[]) => void;
  onClose: () => void;
}

/** Imports a table with one row per isolate into the lanes of a comparison. */
export function IsolateImport({ lanes, fields, onDone, onClose }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<{ file: string; table: ParsedTable; amr: AmrResults | null } | null>(null);
  const [column, setColumn] = useState(0);
  const [field, setField] = useState<JoinField>('strain');
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  /** Every file of a gene tool was run with the same options, so what it does not report is absent. */
  const [sameOptions, setSameOptions] = useState(false);
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const table = useMemo(() => (loaded?.amr ? amrTable(loaded.amr, sameOptions) : (loaded?.table ?? null)), [loaded, sameOptions]);
  const amr = loaded?.amr ?? null;
  const columns = useMemo(() => (!table ? [] : amr ? amrColumns(table) : isolateColumns(table, column)), [table, amr, column]);
  const match = useMemo(() => (table ? matchIsolates(table, column, lanes, field) : null), [table, column, lanes, field]);
  const used = useMemo(() => columns.filter((c) => c.target && !excluded.has(c.index)), [columns, excluded]);
  const changes = useMemo(() => (match ? countChanges(lanes, match.rows, used) : { added: 0, different: 0 }), [lanes, match, used]);

  const load = (files: AmrFile[]) => {
    setError(null);
    const amr = readAmrFiles(files);
    if (!amr && files.length > 1) throw new Error('Only the results of AMRFinderPlus, ABRicate or ResFinder can be several files. Choose one table of isolates.');
    const file = files.length > 1 ? `${files.length} files` : files[0].file;
    const t = amr ? amrTable(amr, false) : parseDelimited(files[0].text);
    if (t.rows.length < 2 || t.rows[0].length < 2) {
      setError(`${file} needs a row of headers, one row per isolate and at least two columns.`);
      return;
    }
    // In the results of a tool only the first column names the isolates: a lane "1" is not the 1 of a gene.
    const join = guessJoin(amr ? { ...t, rows: t.rows.map((r) => [r[0]]) } : t, lanes, fields.map(([k]) => k));
    setLoaded({ file, table: t, amr });
    setColumn(join.column);
    setField(join.field);
    setExcluded(new Set());
    setSameOptions(false);
    setReplace(false);
  };

  const open = async (names: string[], read: () => Promise<string[]>) => {
    let texts: string[];
    try {
      texts = await read();
    } catch (e) {
      setError(`Could not read ${someOf(names)}: ${(e as Error).message}`);
      return;
    }
    try {
      load(names.map((file, i) => ({ file, text: texts[i] })));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const openSample = () =>
    open([SAMPLE], async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}samples/${SAMPLE}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return [await res.text()];
    });

  const save = async () => {
    if (!match) return;
    setSaving(true);
    setError(null);
    try {
      const byExperiment = new Map<string, Map<string, string[]>>();
      for (const l of lanes) {
        const row = match.rows.get(l.key);
        if (!row) continue;
        const rows = byExperiment.get(l.experimentId) ?? new Map<string, string[]>();
        rows.set(l.key.slice(l.experimentId.length + 1), row);
        byExperiment.set(l.experimentId, rows);
      }
      await updateExperiments([...byExperiment.keys()], (e) => applyIsolateData(e, byExperiment.get(e.id)!, used, replace));
      onDone(
        `Isolate data imported into ${plural(match.rows.size, 'lane')}.`,
        used.flatMap((c) => (c.kind && c.target && 'extra' in c.target ? [c.target.extra] : [])),
      );
    } catch (e) {
      setError(storageErrorMessage(e));
      setSaving(false);
    }
  };

  /** The kinds of gene that the tool tells apart, with their columns. */
  const types = useMemo(() => {
    const out = new Map<string, number[]>();
    amr?.genes.forEach((g, i) => g.type && out.set(g.type, [...(out.get(g.type) ?? []), i + 1]));
    return [...out];
  }, [amr]);
  const unsure = useMemo(() => (amr ? unsureIsolates(amr) : null), [amr]);
  const left = amr ? columns.filter((c) => c.problem) : [];
  const exclude = (indexes: number[], out: boolean) =>
    setExcluded((s) => {
      const n = new Set(s);
      for (const i of indexes) {
        if (out) n.add(i);
        else n.delete(i);
      }
      return n;
    });

  const total = changes.added + (replace ? changes.different : 0);
  return (
    <Dialog title="Import isolate data" onClose={onClose} busy={saving} style={{ width: 'min(720px, 94vw)' }}>
      <p className="small muted" style={{ margin: 0 }}>
        A CSV or text table with one row per isolate: susceptibilities already interpreted as S, I or R, genes as 1/0 or +/−, MLST, source…
        From Excel, save the sheet as CSV. Or the results of AMRFinderPlus, ABRicate or ResFinder, one or several files of the same tool. The files
        are read in your browser and are not uploaded.
      </p>
      <div className="row">
        <button onClick={() => fileRef.current?.click()} disabled={saving}>
          Choose files…
        </button>
        <button className="link" onClick={openSample} disabled={saving}>
          Try with a sample table
        </button>
        {loaded && <span className="small muted">{loaded.file}</span>}
        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".csv,.tsv,.tab,.txt,text/csv,text/plain"
          aria-label="Table of isolates"
          style={{ display: 'none' }}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) void open(files.map((f) => f.name), () => Promise.all(files.map((f) => f.text())));
          }}
        />
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {table && match && (
        <>
          {amr && (
            <div className="small">
              <div>
                Format: <b>{amr.format}</b>, {plural(amr.isolates.length, 'isolate')} and {plural(amr.genes.length, 'gene or mutation', 'genes and mutations')}.
              </div>
              {amr.hits && (
                <div>
                  {plural(amr.hits.total, 'hit')}, {amr.hits.partial} below 100% coverage
                  {amr.hits.noCoverage > 0 && `, ${amr.hits.noCoverage} without coverage`}
                  {amr.hits.stops > 0 && `, ${amr.hits.stops} with an internal stop codon`}. All count as present, as the tool reports them.
                </div>
              )}
              {left.length > 0 && <div>Cannot be imported: {left.map((c) => `${c.header} (${c.problem})`).join('; ')}</div>}
              {amr.notes.map((n) => (
                <div className="muted" key={n}>
                  {n}
                </div>
              ))}
            </div>
          )}
          <div className="row">
            {!amr && (
              <label>
                Isolates are in column{' '}
                <select value={column} onChange={(e) => setColumn(Number(e.target.value))}>
                  {table.rows[0].map((h, i) => (
                    <option key={i} value={i}>
                      {h || `Column ${i + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {amr ? 'Isolates match the lane field' : 'and match the lane field'}{' '}
              <select value={field} onChange={(e) => setField(e.target.value as JoinField)}>
                {fields.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="small" role="status">
            <b>
              {match.rows.size} of {plural(lanes.length, 'lane')} found in the table.
            </b>
            {match.unmatched.length > 0 && <div className="muted">In no lane of this comparison: {someOf(match.unmatched)}</div>}
            {match.repeated.length > 0 && <div>Left out, with more than one row in the table: {someOf(match.repeated)}</div>}
            {field === 'lane' && match.shared.length > 0 && (
              <div>The same row goes to lanes of different experiments: {someOf(match.shared)}. Check that they are the same isolate, or match by strain number.</div>
            )}
          </div>
          {unsure && unsure.isolates.length > 0 && (
            <label className="check small">
              <input type="checkbox" checked={sameOptions} onChange={(e) => setSameOptions(e.target.checked)} />
              <span>
                All the isolates were analysed with {unsure.options.join(', ')}. Otherwise, what needs these options is left empty, not absent, in the
                isolates without such hits: {someOf(unsure.isolates)}
              </span>
            </label>
          )}
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="small" style={{ fontWeight: 600 }}>
              Columns to import
            </legend>
            {types.length > 1 && (
              <div className="row">
                {types.map(([type, indexes]) => (
                  <label className="check small" key={type}>
                    <input type="checkbox" checked={indexes.some((i) => !excluded.has(i))} onChange={(e) => exclude(indexes, !e.target.checked)} />
                    <b>
                      {type} ({indexes.length})
                    </b>
                  </label>
                ))}
              </div>
            )}
            <div className="row" style={{ maxHeight: 200, overflow: 'auto' }}>
              {columns.map((c) => (
                <label className="check small" key={c.index} title={c.problem ?? undefined}>
                  <input
                    type="checkbox"
                    disabled={!c.target}
                    checked={!!c.target && !excluded.has(c.index)}
                    onChange={(e) => exclude([c.index], !e.target.checked)}
                  />
                  {c.header}
                  <span className="muted">{c.problem ? ` (${c.problem})` : c.kind ? ` (${KINDS[c.kind]})` : ''}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {changes.different > 0 && (
            <label className="check">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              Replace {plural(changes.different, 'value')} that the lanes already have and {changes.different === 1 ? 'is' : 'are'} different in the table
            </label>
          )}
        </>
      )}
      <div className="row">
        <span className="spacer" />
        <button onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button className="primary" onClick={save} disabled={saving || !match?.rows.size || !used.length}>
          {saving ? 'Importing…' : total ? `Import ${plural(total, 'value')}` : 'Use these columns'}
        </button>
      </div>
    </Dialog>
  );
}
