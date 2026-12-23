import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryEntry } from './core/identify';
import type { ExperimentInfo, Lab, Marker } from './core/types';
import { getDefaultLabId, getExperiment, listExperiments, listLabs, listLibrary, listMarkers, onChange } from './storage/db';
import { isEditOpen, listEdits, type Edit } from './storage/edits';
import { AppStatus } from './ui/AppStatus';
import { ThemeToggle } from './ui/ThemeToggle';
import { ComparePage } from './ui/ComparePage';
import { DriveButton } from './ui/DrivePanel';
import { workFromEdit, workFromExperiment, type WorkState } from './ui/experimentio';
import { ExperimentsPage } from './ui/ExperimentsPage';
import { ExperimentView } from './ui/ExperimentView';
import { HelpPage } from './ui/HelpPage';
import { LabsPage } from './ui/Labs';
import { LibraryPage } from './ui/LibraryPage';
import { currentEntry, hashOf, numberEntry, parseHash, pushEntry, replaceEntry, settle, shownIndex, type Address, type Page } from './ui/route';
import { MarkersPage } from './ui/MarkersPage';
import { STEP_COUNT, Wizard } from './ui/Wizard';

type Route =
  | { page: Exclude<Page, 'library'> }
  | { page: 'experiment'; id: string }
  | { page: 'wizard'; work: WorkState; step: number }
  | { page: 'library'; queries?: string[] };

/** Address of a screen; the assistant's is that of its unfinished work. */
const addressOf = (r: Route): Address => (r.page === 'wizard' ? { page: 'edit', id: r.work.editId } : r);

const TABS: [Page, string][] = [
  ['experiments', 'Experiments'],
  ['compare', 'Compare'],
  ['library', 'Library'],
  ['markers', 'Markers'],
  ['labs', 'Labs'],
  ['help', 'Help'],
];

const COPIED = 'This experiment had changed in another tab or computer: your version was saved as a separate copy.';

/** The screen of the browser's current entry; the assistant needs its work to be read first (see `openEdit`). */
function routeOf(a: Exclude<Address, { page: 'edit' }>): Route {
  return a.page === 'library' ? { page: 'library', queries: currentEntry()?.queries } : a;
}

function firstRoute(): Route {
  const a = parseHash(window.location.hash);
  return a && a.page !== 'edit' ? routeOf(a) : { page: 'experiments' };
}

export default function App() {
  const [route, setRoute] = useState<Route>(firstRoute);
  /** The screen in view, for the listeners of the browser's history. */
  const routeRef = useRef(route);
  /** The database has been read. */
  const [loaded, setLoaded] = useState(false);
  const [experiments, setExperiments] = useState<ExperimentInfo[]>([]);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [labs, setLabs] = useState<Lab[]>([]);
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [defaultLabId, setDefaultLab] = useState<string | null>(getDefaultLabId);
  const [toast, setToast] = useState<string | null>(null);
  const [loadingExp, setLoadingExp] = useState(false);
  /** The experiment page has changes that were not saved. */
  const unsavedRef = useRef(false);
  /** Keeps the work of the assistant before leaving it (false = stay). */
  const leaveWizard = useRef<(() => Promise<boolean>) | null>(null);
  /** The comparison page stays mounted once opened, so that its lanes and result are kept. */
  const [compareOpened, setCompareOpened] = useState(route.page === 'compare');
  if (route.page === 'compare' && !compareOpened) setCompareOpened(true);

  /** Asks before losing the unsaved changes of the experiment page. */
  const mayLeave = () => {
    if (unsavedRef.current && !window.confirm('Leave this experiment? The changes you have not saved will be lost.')) return false;
    unsavedRef.current = false;
    return true;
  };

  const refresh = useCallback(async () => {
    const [e, m, l, lib] = await Promise.all([listExperiments(), listMarkers(), listLabs(), listLibrary()]);
    setExperiments(e);
    setLibrary(lib);
    setMarkers(m);
    setLabs(l);
    setDefaultLab(getDefaultLabId());
    setLoaded(true);
  }, []);

  useEffect(() => {
    const load = () => void refresh().catch((e) => setToast(`The experiments could not be read: ${(e as Error).message}`));
    load();
    return onChange(load);
  }, [refresh]);

  // ---- Navigation: each screen has an address and an entry in the browser's history ---------------
  const show = (r: Route) => {
    routeRef.current = r;
    setRoute(r);
  };

  /** Shows a screen as a new entry of the history, or in place of the current one. */
  const go = (r: Route, replace = false) => {
    const hash = hashOf(addressOf(r));
    const extra = r.page === 'library' && r.queries ? { queries: r.queries } : {};
    if (replace || (hash === hashOf(addressOf(routeRef.current)) && !extra.queries)) replaceEntry(hash, extra);
    else {
      pushEntry(hash, extra);
      window.scrollTo(0, 0);
    }
    show(r);
  };

  /** Leaves a screen that has nothing to go back to (the assistant once its work is finished). */
  const goInstead = (r: Route) => {
    // Opened from the screen it returns to: go back to it, not to a second copy of it.
    const back = currentEntry()?.from === hashOf(addressOf(r));
    if (back) {
      show(r);
      window.history.back();
    } else go(r, true);
  };

  /** Keeps or asks about unfinished work before leaving the screen in view; false = stay. */
  const canLeave = async () => {
    if (routeRef.current.page === 'wizard' && leaveWizard.current && !(await leaveWizard.current())) return false;
    return mayLeave();
  };

  /** Opens the unfinished work of an address (Forward, a reload or a bookmark). */
  const openEdit = async (id: string) => {
    const edit = (await listEdits().catch(() => [] as Edit[])).find((e) => e.id === id);
    let taken = !!edit && (await isEditOpen(id));
    // After a reload, the previous page may take a moment to release it.
    for (let k = 0; taken && k < 5; k++) {
      await new Promise((r) => setTimeout(r, 200));
      taken = await isEditOpen(id);
    }
    if (edit && !taken) return openWizard(() => workFromEdit(edit), edit.experiment.step, true);
    setToast(edit ? 'This analysis is open in the assistant in another tab.' : 'That analysis has no unfinished changes.');
    go({ page: 'experiments' }, true);
  };

  /** Follows the browser to its current entry. */
  const follow = async () => {
    const address = parseHash(window.location.hash);
    const entry = numberEntry();
    if (!address) return; // A Drive link: its dialog opens over the screen in view.
    const queries = address.page === 'library' ? entry.queries : undefined;
    const now = routeRef.current;
    const same = hashOf(address) === hashOf(addressOf(now)) && queries?.join() === (now.page === 'library' ? now.queries?.join() : undefined);
    if (same) return settle();
    if (!(await canLeave())) {
      if (entry.index !== shownIndex()) window.history.go(shownIndex() - entry.index);
      return;
    }
    settle();
    if (address.page === 'edit') await openEdit(address.id);
    else show(routeOf(address));
  };
  const followRef = useRef(follow);
  useEffect(() => {
    followRef.current = follow;
  });

  useEffect(() => {
    settle();
    let following = false;
    let again = false;
    const onPop = async () => {
      again = true;
      if (following) return; // Saving before leaving: go to the last entry once it is done.
      following = true;
      try {
        while (again) {
          again = false;
          await followRef.current();
        }
      } finally {
        following = false;
      }
    };
    if (parseHash(window.location.hash)?.page === 'edit') void onPop();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Warn before leaving the page in the middle of an analysis.
  useEffect(() => {
    if (route.page !== 'experiment') return; // The assistant has its own warning.
    const h = (e: BeforeUnloadEvent) => {
      if (unsavedRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [route.page]);

  const navigate = async (page: Page) => {
    if (await canLeave()) go({ page });
  };

  /** Opens the library page identifying the given lanes (`${experimentId}/${laneId}`). */
  const identifyLanes = (queries: string[]) => {
    if (mayLeave()) go({ page: 'library', queries });
  };

  const openExperiment = async (e: ExperimentInfo, step?: number) => {
    if (e.status === 'complete' && step === undefined) {
      go({ page: 'experiment', id: e.id });
      return;
    }
    for (const edit of await listEdits().catch(() => [] as Edit[])) {
      if (edit.experiment.id !== e.id || (await isEditOpen(edit.id))) continue;
      const when = new Date(edit.savedAt).toLocaleString();
      if (window.confirm(`There are unfinished changes to this experiment, from ${when}. Press OK to resume them, or Cancel to edit the saved version (the changes stay on the Experiments page).`))
        return resumeEdit(edit);
      break;
    }
    await openWizard(async () => {
      const whole = await getExperiment(e.id);
      if (!whole) throw new Error('it was deleted');
      return workFromExperiment(whole);
    }, step ?? e.step);
  };

  const resumeEdit = (edit: Edit) => openWizard(() => workFromEdit(edit), edit.experiment.step);

  const openWizard = async (load: () => Promise<WorkState>, step: number, replace = false) => {
    setLoadingExp(true);
    try {
      const work = await load();
      go({ page: 'wizard', work, step: Math.min(step, STEP_COUNT - 1) }, replace);
    } catch (e) {
      setToast(`It could not be opened: ${(e as Error).message}`);
      if (replace) go({ page: 'experiments' }, true);
    } finally {
      setLoadingExp(false);
    }
  };

  const current = route.page === 'experiment' ? experiments.find((e) => e.id === route.id) : undefined;
  const title = route.page === 'experiment' ? current?.name : route.page === 'wizard' ? route.work.name : TABS.find(([p]) => p === route.page)?.[1];
  useEffect(() => {
    document.title = title && route.page !== 'experiments' ? `${title} – GelJ Web` : 'GelJ Web';
  }, [title, route.page]);
  const activeTab = route.page === 'experiment' || route.page === 'wizard' ? 'experiments' : route.page;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2" y="2" width="20" height="20" rx="4" fill="var(--accent)" />
            <g fill="var(--accent-contrast)">
              <rect x="5.5" y="6" width="3" height="1.6" rx="0.5" />
              <rect x="5.5" y="10" width="3" height="1.6" rx="0.5" />
              <rect x="5.5" y="15" width="3" height="1.6" rx="0.5" />
              <rect x="10.5" y="7" width="3" height="1.6" rx="0.5" />
              <rect x="10.5" y="12.5" width="3" height="1.6" rx="0.5" />
              <rect x="15.5" y="6" width="3" height="1.6" rx="0.5" />
              <rect x="15.5" y="9" width="3" height="1.6" rx="0.5" />
              <rect x="15.5" y="15" width="3" height="1.6" rx="0.5" />
            </g>
          </svg>
          GelJ <small>Web</small>
        </div>
        <nav className="nav">
          {TABS.map(([page, label]) => (
            <button key={page} className={activeTab === page ? 'active' : ''} onClick={() => navigate(page)}>
              {label}
            </button>
          ))}
        </nav>
        <AppStatus />
        <div className="drive-status">
          <DriveButton notify={setToast} />
        </div>
        <ThemeToggle />
      </header>
      {loadingExp && <div className="toast">Loading experiment…</div>}
      <div role="status">{toast && <div className="toast">{toast}</div>}</div>
      {route.page === 'experiments' && (
        <ExperimentsPage
          experiments={experiments}
          markers={markers}
          labs={labs}
          notify={setToast}
          onNew={(work) => go({ page: 'wizard', work, step: 0 })}
          onOpen={(e) => openExperiment(e)}
          onResume={resumeEdit}
        />
      )}
      {route.page === 'wizard' && (
        <Wizard
          key={route.work.editId}
          leaveRef={leaveWizard}
          labs={labs}
          initial={route.work}
          startStep={route.step}
          onClose={(id, copied) => {
            refresh();
            goInstead(id ? { page: 'experiment', id } : { page: 'experiments' });
            if (id) setToast(copied ? COPIED : 'Experiment saved.');
          }}
        />
      )}
      {route.page === 'experiment' &&
        (current ? (
          current.status === 'complete' ? (
            <ExperimentView
              key={current.id}
              experiment={current}
              unsavedRef={unsavedRef}
              onCopied={(id) => {
                go({ page: 'experiment', id }, true);
                setToast(COPIED);
              }}
              markers={markers}
              labs={labs}
              library={library}
              notify={setToast}
              onIdentify={identifyLanes}
              onBack={() => navigate('experiments')}
              onEdit={() => mayLeave() && openExperiment(current, STEP_COUNT - 2)}
            />
          ) : (
            <ExperimentsPage experiments={experiments} markers={markers} labs={labs} notify={setToast} onNew={(work) => go({ page: 'wizard', work, step: 0 })} onOpen={(e) => openExperiment(e)} onResume={resumeEdit} />
          )
        ) : (
          <div className="page empty">
            {!loaded ? (
              'Loading…'
            ) : (
              <>
                <h3>This experiment is not in this browser</h3>
                <p>It may have been deleted, or the address may come from another computer. To send an experiment to someone, use Export or Share.</p>
                <button className="primary" onClick={() => go({ page: 'experiments' }, true)}>
                  Go to the experiments
                </button>
              </>
            )}
          </div>
        ))}
      {compareOpened && (
        <div hidden={route.page !== 'compare'}>
          <ComparePage experiments={experiments} labs={labs} markers={markers} onIdentify={identifyLanes} />
        </div>
      )}
      {route.page === 'library' && loaded && (
        <LibraryPage
          markers={markers}
          key={route.queries?.join() ?? ''}
          experiments={experiments}
          labs={labs}
          library={library}
          initialQueries={route.queries}
          notify={setToast}
        />
      )}
      {route.page === 'markers' && <MarkersPage markers={markers} experiments={experiments} />}
      {route.page === 'labs' && <LabsPage labs={labs} experiments={experiments} defaultLabId={defaultLabId} />}
      {route.page === 'help' && <HelpPage />}
      {route.page !== 'wizard' && (
        <footer className="app-footer small muted">
          GelJ Web — free, open-source software ·{' '}
          <a href="./privacy.html" target="_blank" rel="noreferrer">
            Privacy
          </a>{' '}
          ·{' '}
          <a href="./terms.html" target="_blank" rel="noreferrer">
            Terms of use
          </a>{' '}
          ·{' '}
          <a href="https://github.com/joheras/gelj" target="_blank" rel="noreferrer">
            Source code
          </a>
        </footer>
      )}
    </div>
  );
}
