// Vertical intensity profile of a lane, drawn over the gel next to the lane and sharing its vertical scale,
// so each peak is at the height of its band. In the band-picking steps it is also an editor: click to add a
// band (snapped to the nearest peak, Alt for a free position), click or drag a band to select or move it,
// drag on an empty area to select the bands in a range.
import { useRef, useState } from 'react';
import { bandsInRange, clampBand, nearestBand, snapToPeak } from '../core/bandedit';
import type { Rect } from '../core/types';

/** Width of the strip in CSS pixels (constant at every zoom so that it stays readable). */
const WIDTH = 132;
const GAP = 8;
const PAD = 6;
/** Snapping and hit distances in CSS pixels. */
const SNAP_PX = 10;
const HIT_PX = 5;
const DRAG_PX = 4;

interface Props {
  name: string;
  rect: Rect;
  bands: number[];
  /** Positions of the doubtful bands. */
  uncertain?: number[];
  profile: number[];
  /** Profile peaks (positions in the lane), the snapping targets. */
  peaks: number[];
  scale: number;
  imageWidth: number;
  threshold?: number;
  colour: string;
  /** Indices of the selected bands. */
  selected: number[];
  editable: boolean;
  /** Selects bands; `additive` toggles/extends the current selection (Shift, Ctrl or ⌘). */
  onSelect: (indices: number[], additive: boolean) => void;
  onAdd: (y: number) => void;
  /** Start of a band drag (the band becomes the selection). */
  onMoveStart: (index: number) => void;
  onMove: (index: number, y: number) => void;
  onMoveEnd: () => void;
}

type Gesture =
  | { kind: 'band'; index: number; moved: boolean }
  | { kind: 'empty'; start: number; additive: boolean; free: boolean; range: boolean };

export function LaneProfileStrip(p: Props) {
  const { rect, bands, profile, peaks, scale, threshold, colour, selected, editable } = p;
  const svgRef = useRef<SVGSVGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [range, setRange] = useState<[number, number] | null>(null);

  const height = Math.max(1, rect.h * scale);
  const right = (rect.x + rect.w) * scale + GAP;
  const fitsRight = right + WIDTH <= p.imageWidth * scale;
  const fitsLeft = rect.x * scale - GAP - WIDTH >= 0;
  const left = fitsRight || !fitsLeft ? right : rect.x * scale - GAP - WIDTH;

  const vx = (v: number) => PAD + (Math.max(0, Math.min(255, v)) / 255) * (WIDTH - 2 * PAD);
  const by = (b: number) => b * scale;
  const path = profile.map((v, i) => `${i ? 'L' : 'M'}${vx(v).toFixed(1)},${by(i).toFixed(1)}`).join('');
  const sel = new Set(selected);

  /** Pointer position as a (fractional) position in the lane. */
  const toLane = (e: React.PointerEvent) => (e.clientY - svgRef.current!.getBoundingClientRect().top) / scale;
  const target = (y: number, free: boolean) => clampBand(free ? y : snapToPeak(y, peaks, SNAP_PX / scale), rect.h);

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const y = toLane(e);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const hit = nearestBand(bands, y, Math.max(1.5, HIT_PX / scale));
    if (hit >= 0) {
      if (additive || !editable) {
        p.onSelect([hit], additive);
        gesture.current = null;
      } else {
        p.onMoveStart(hit);
        gesture.current = { kind: 'band', index: hit, moved: false };
      }
      return;
    }
    gesture.current = { kind: 'empty', start: y, additive, free: e.altKey, range: false };
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const y = toLane(e);
    setHover(y);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'band') {
      g.moved = true;
      p.onMove(g.index, target(y, e.altKey));
    } else {
      if (!g.range && Math.abs(y - g.start) * scale > DRAG_PX) g.range = true;
      if (g.range) setRange([g.start, y]);
    }
  };

  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === 'band') {
      p.onMoveEnd();
      return;
    }
    setRange(null);
    const y = toLane(e);
    if (g.range) p.onSelect(bandsInRange(bands, g.start, y), g.additive);
    else if (editable && !g.additive) p.onAdd(target(y, g.free || e.altKey));
    else if (!g.additive) p.onSelect([], false);
  };

  const hoverTarget = hover !== null && editable && !gesture.current ? target(hover, false) : null;

  return (
    <div className="profile-strip" style={{ left, top: rect.y * scale, width: WIDTH, height }}>
      <div className="profile-strip-title" title={`Intensity profile of ${p.name}`}>
        {p.name}
      </div>
      <svg
        ref={svgRef}
        width={WIDTH}
        height={height}
        viewBox={`0 0 ${WIDTH} ${height}`}
        role="img"
        aria-label={`Vertical intensity profile of ${p.name}, ${bands.length} bands`}
        style={{ cursor: editable ? 'crosshair' : 'default' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setHover(null)}
      >
        <rect x={0} y={0} width={WIDTH} height={height} className="profile-strip-bg" />
        {threshold !== undefined && (
          <>
            <rect x={vx(threshold)} y={0} width={WIDTH - PAD - vx(threshold)} height={height} className="profile-strip-above" />
            <line x1={vx(threshold)} x2={vx(threshold)} y1={0} y2={height} className="profile-strip-threshold" />
          </>
        )}
        {range && (
          <rect
            x={0}
            y={by(Math.min(...range))}
            width={WIDTH}
            height={Math.abs(range[1] - range[0]) * scale}
            className="profile-strip-range"
          />
        )}
        {bands.map((b, i) => (
          <line
            key={`${i}-${b}`}
            x1={0}
            x2={WIDTH}
            y1={by(b)}
            y2={by(b)}
            stroke={sel.has(i) ? 'var(--accent)' : colour}
            strokeWidth={sel.has(i) ? 3 : 1.5}
            opacity={sel.has(i) ? 1 : 0.85}
            strokeDasharray={p.uncertain?.includes(b) ? '8 5' : undefined}
          />
        ))}
        <path d={path} fill="none" className="profile-strip-curve" />
        {peaks.map((pk) => (
          <circle key={pk} cx={vx(profile[pk] ?? 0)} cy={by(pk)} r={2} className="profile-strip-peak" />
        ))}
        {bands.map((b, i) =>
          sel.has(i) ? <circle key={`h${i}`} cx={vx(profile[b] ?? 0)} cy={by(b)} r={4} fill="var(--accent)" stroke="var(--surface)" /> : null,
        )}
        {hoverTarget !== null && (
          <line x1={0} x2={WIDTH} y1={by(hoverTarget)} y2={by(hoverTarget)} className="profile-strip-hover" />
        )}
        {threshold !== undefined && height > 40 && (
          <text x={Math.min(vx(threshold) + 3, WIDTH - 30)} y={height - 4} fontSize={10} className="profile-strip-label">
            {threshold}
          </text>
        )}
      </svg>
    </div>
  );
}
