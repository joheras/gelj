import { Component, type ErrorInfo, type ReactNode } from 'react';
import { exportBackupFiles } from '../storage/db';
import { downloadBlob } from './imageio';

/** Shown instead of a blank page when the interface fails; the data in the browser is not affected. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; note: string }> {
  state = { error: null as Error | null, note: '' };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('GelJ Web failed:', error, info.componentStack);
  }

  private export = async () => {
    try {
      const files = await exportBackupFiles();
      files.forEach((f, i) => downloadBlob(`gelj-backup${files.length > 1 ? `-${i + 1}of${files.length}` : ''}.json`, f));
    } catch (e) {
      this.setState({ note: `The backup could not be made: ${(e as Error).message}` });
    }
  };

  render() {
    const { error, note } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="page" role="alert">
        <div className="card stack">
          <h2>GelJ Web has stopped because of an error</h2>
          <p style={{ margin: 0 }}>The experiments saved in this browser are not affected. Work in the assistant is saved
            automatically: look for it under <i>Unfinished changes</i> on the Experiments page after reloading.</p>
          <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
            {error.name}: {error.message}
          </pre>
          <div className="row">
            <button className="primary" onClick={() => window.location.reload()}>
              Reload
            </button>
            <button onClick={this.export}>Export a backup</button>
            <a href="https://github.com/joheras/gelj/issues" target="_blank" rel="noreferrer">
              Report the problem
            </a>
          </div>
          {note && <div className="alert error small">{note}</div>}
        </div>
      </div>
    );
  }
}
