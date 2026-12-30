// Pieces of the texts of the Help page.
import type { ReactNode } from 'react';

export const Link = ({ to, children }: { to: string; children: ReactNode }) => (
  <a href={to} target="_blank" rel="noreferrer">
    {children}
  </a>
);

export const Key = ({ children }: { children: ReactNode }) => <span className="kbd">{children}</span>;

/** Table of two columns. The search of the help reads its cells from these properties. */
export function Rows({ head, rows }: { head?: [string, string]; rows: [ReactNode, ReactNode][] }) {
  return (
    <table className="grid small">
      {head && (
        <thead>
          <tr>
            <th>{head[0]}</th>
            <th>{head[1]}</th>
          </tr>
        </thead>
      )}
      <tbody>
        {rows.map(([a, b], i) => (
          <tr key={i}>
            <td>{a}</td>
            <td>{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
