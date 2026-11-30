// Side-panel tools of the band-picking steps to copy bands of one lane to other lanes.
import { useState } from 'react';
import type { CopyMapping } from '../core/bandedit';
import type { Lane } from '../core/types';

export interface CopySettings {
  mapping: CopyMapping;
  /** Snap each copied band to the nearest peak of the target lane's profile. */
  snap: boolean;
  /** Replace the bands of the target lanes instead of adding to them. */
  replace: boolean;
}

/** Bands copied with Ctrl+C, pasted with Ctrl+V. */
export interface BandClipboard {
  laneName: string;
  isReference: boolean;
  span: { y: number; h: number };
  bands: number[];
}

interface Props {
  source: Lane | null;
  selectedCount: number;
  /** Lanes that can receive the bands (the editable lanes other than the source). */
  targets: Lane[];
  settings: CopySettings;
  onSettings: (s: CopySettings) => void;
  onCopy: (targetIds: string[], all: boolean) => void;
  clipboard: BandClipboard | null;
  onClipboardCopy: () => void;
  onPaste: () => void;
  canPaste: boolean;
}

export function BandCopyPanel({
  source,
  selectedCount,
  targets,
  settings,
  onSettings,
  onCopy,
  clipboard,
  onClipboardCopy,
  onPaste,
  canPaste,
}: Props) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const chosen = targets.filter((t) => checked.has(t.id)).map((t) => t.id);
  const allChecked = targets.length > 0 && chosen.length === targets.length;
  const toggle = (id: string) =>
    setChecked((c) => {
      const next = new Set(c);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <details className="band-copy">
      <summary className="small">
        <b>Copy bands to other lanes</b>
      </summary>
      {!source ? (
        <p className="small muted">Select a lane (and some of its bands with Shift/Ctrl-click or a drag on its profile) to copy them.</p>
      ) : (
        <div className="stack small">
          <span>
            From <b>{source.name}</b>: {selectedCount} of {source.bands.length} bands selected.
          </span>
          {targets.length === 0 ? (
            <span className="muted">There are no other lanes to copy to.</span>
          ) : (
            <div className="band-copy-targets">
              <label className="check">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={() => setChecked(allChecked ? new Set() : new Set(targets.map((t) => t.id)))}
                />
                <i>All lanes</i>
              </label>
              {targets.map((t) => (
                <label className="check" key={t.id}>
                  <input type="checkbox" checked={checked.has(t.id)} onChange={() => toggle(t.id)} />
                  {t.name} <span className="muted">({t.bands.length})</span>
                </label>
              ))}
            </div>
          )}
          <label className="field">
            <span>Position in the target lane</span>
            <select value={settings.mapping} onChange={(e) => onSettings({ ...settings, mapping: e.target.value as CopyMapping })}>
              <option value="relative">Same relative position in the lane</option>
              <option value="absolute">Same row of the image</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.snap} onChange={(e) => onSettings({ ...settings, snap: e.target.checked })} />
            Snap to the nearest peak of the target lane
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.replace} onChange={(e) => onSettings({ ...settings, replace: e.target.checked })} />
            Replace the bands of the target lanes
          </label>
          <div className="row">
            <button disabled={selectedCount === 0 || chosen.length === 0} onClick={() => onCopy(chosen, false)}>
              Copy selected ({selectedCount})
            </button>
            <button disabled={source.bands.length === 0 || chosen.length === 0} onClick={() => onCopy(chosen, true)}>
              Copy all ({source.bands.length})
            </button>
          </div>
          <div className="row">
            <button onClick={onClipboardCopy} disabled={source.bands.length === 0} title="Copy the selected bands (all if none is selected)">
              Copy <span className="kbd">Ctrl+C</span>
            </button>
            <button onClick={onPaste} disabled={!canPaste} title="Paste the copied bands into the selected lane">
              Paste <span className="kbd">Ctrl+V</span>
            </button>
          </div>
          {clipboard && (
            <span className="muted">
              Clipboard: {clipboard.bands.length} band{clipboard.bands.length === 1 ? '' : 's'} of {clipboard.laneName}. Select another lane and
              paste.
            </span>
          )}
        </div>
      )}
    </details>
  );
}
