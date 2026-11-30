import { BASE_COLOUR_KEYS, clusterColour, DEFAULT_COLOURS, PALETTES, paletteOf, setClusterColour, type DendroColours } from '../core/palette';

interface Props {
  colours: DendroColours;
  onChange: (c: DendroColours) => void;
  /** Numbers of the clusters (with two or more lanes) of the current cut-off. */
  clusters: number[];
}

/** Editor of the dendrogram colours: palette preset, base colours and one colour per cut-off cluster. */
export function ColourEditor({ colours, onChange, clusters }: Props) {
  const preset = paletteOf(colours);
  return (
    <details className="colour-editor small">
      <summary>Colours{preset ? ` · ${PALETTES.find((p) => p.id === preset)!.label}` : ' · Custom'}</summary>
      <div className="stack" style={{ gap: 8, marginTop: 6 }}>
        <div className="row">
          <label className="row" style={{ gap: 6 }}>
            Palette
            <select
              value={preset ?? ''}
              onChange={(e) => {
                const p = PALETTES.find((x) => x.id === e.target.value);
                if (p) onChange(p.colours);
              }}
            >
              {!preset && <option value="">Custom</option>}
              {PALETTES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <button onClick={() => onChange(DEFAULT_COLOURS)} disabled={preset === 'default'}>
            Reset
          </button>
        </div>
        <div className="colour-grid">
          {BASE_COLOUR_KEYS.map(([k, label]) => (
            <label key={k}>
              <input type="color" value={colours[k]} onChange={(e) => onChange({ ...colours, [k]: e.target.value })} />
              {label}
            </label>
          ))}
        </div>
        {clusters.length > 0 ? (
          <div className="colour-grid" role="group" aria-label="Cluster colours">
            {clusters.map((g) => (
              <label key={g} title={`Colour of cluster ${g}`}>
                <input type="color" aria-label={`Colour of cluster ${g}`} value={clusterColour(colours, g)} onChange={(e) => onChange(setClusterColour(colours, g, e.target.value))} />
                {g}
              </label>
            ))}
          </div>
        ) : (
          <span className="muted">Set a cut-off to edit the colour of each cluster.</span>
        )}
      </div>
    </details>
  );
}
