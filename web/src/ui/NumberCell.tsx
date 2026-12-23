import { useState } from 'react';

interface Props {
  value: number;
  label: string;
  /** Applies a typed value; returns why it cannot be used, or null. */
  onCommit: (value: number) => string | null;
  /** Up and Down arrows: -1 or +1 (±10 with Shift), downwards on the gel. */
  onStep: (delta: number) => void;
  /** The arrows follow the number (Up = more) instead of the gel. */
  upIsMore?: boolean;
  onError: (message: string | null) => void;
  /** Enter was pressed and the value applied. */
  onEnter?: () => void;
  onFocus?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  inputRef?: (el: HTMLInputElement | null) => void;
}

/** Whole number edited in a table: Enter or leaving the cell applies it, Escape takes it back, the arrows change it at once. */
export function NumberCell({ value, label, onCommit, onStep, upIsMore, onError, onEnter, onFocus, onUndo, onRedo, inputRef }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  const commit = (): boolean => {
    if (draft === null) return true;
    const v = draft.trim() === '' ? NaN : Number(draft.trim().replace(',', '.'));
    const problem = Number.isFinite(v) ? (Math.round(v) === value ? null : onCommit(Math.round(v))) : 'Type a number.';
    onError(problem);
    setInvalid(problem !== null);
    if (problem === null) setDraft(null);
    return problem === null;
  };

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      className="number-cell"
      aria-label={label}
      aria-invalid={invalid}
      value={draft ?? String(value)}
      onChange={(e) => {
        setDraft(e.target.value);
        setInvalid(false);
      }}
      onFocus={(e) => {
        e.target.select();
        onFocus?.();
      }}
      onBlur={() => {
        // What cannot be used is taken back; the reason stays in view.
        commit();
        setDraft(null);
        setInvalid(false);
      }}
      onKeyDown={(e) => {
        const command = e.ctrlKey || e.metaKey;
        if (e.key === 'Enter') {
          e.preventDefault();
          if (commit()) onEnter?.();
        } else if (e.key === 'Escape' && draft !== null) {
          e.preventDefault();
          setDraft(null);
          setInvalid(false);
          onError(null);
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          // A value being typed is applied first; the next press moves it.
          if (draft !== null) return void commit();
          onError(null);
          onStep((e.key === 'ArrowUp') === !!upIsMore ? (e.shiftKey ? 10 : 1) : e.shiftKey ? -10 : -1);
        } else if (command && draft === null && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
          e.preventDefault();
          if (e.key.toLowerCase() === 'z' && !e.shiftKey) onUndo();
          else onRedo();
        }
      }}
    />
  );
}
