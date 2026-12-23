import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]';

/**
 * Modal dialog: takes the focus, keeps it inside while it is open and gives it back when it closes. Escape and a click
 * outside close it, unless it is busy or `sticky` (a question that must be answered with its buttons).
 */
export function Dialog({ title, onClose, busy, sticky, style, children }: { title: string; onClose: () => void; busy?: boolean; sticky?: boolean; style?: CSSProperties; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // An element with autoFocus inside the dialog already has the focus.
    if (!box.current?.contains(before)) box.current?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // With a dialog over another, only the top one answers.
      const open = document.querySelectorAll('.modal');
      if (open[open.length - 1] !== box.current) return;
      if (e.key === 'Escape' && !busy) onClose();
      if (e.key !== 'Tab' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent);
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      const outside = !box.current.contains(at);
      if (!first) e.preventDefault();
      else if (e.shiftKey ? at === first || at === box.current || outside : at === last || outside) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);
  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !busy && !sticky && onClose()}>
      <div ref={box} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-label={title} style={{ maxHeight: '92vh', overflow: 'auto', ...style }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        {children}
      </div>
    </div>
  );
}
