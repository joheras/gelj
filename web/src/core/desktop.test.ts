import { describe, expect, it } from 'vitest';
import { decodeTiff } from '../ui/imageio';
import { decodeText, logicalPath, parseDerbyCsv, parseNumberLines, parseRoiBounds, readDesktopArchive, DesktopFormatError } from './desktop';
import { planDesktopImport, provenanceTag, selectFromPlan, type DesktopImportDeps } from './desktopimport';
import { BUILTIN_MARKERS } from './markers';
import type { GrayImage } from './types';
import { readZip, type ArchiveFile } from './zip';

// Archives built by scripts/desktop-fixtures/GenerateDesktopFixtures.java with ImageJ and java.util.zip.
// (node:fs is imported dynamically: the app's TypeScript configuration has no Node types.)
const nodeFs = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(p: URL): Uint8Array };
const sample = (name: string) => readFileSync(new URL(`../../public/samples/${name}`, import.meta.url));

const deps: DesktopImportDeps = {
  decodeImage: async (path, bytes) => (/\.tiff?$/i.test(path) ? decodeTiff(bytes.slice().buffer) : null),
  encodePng: async (img: GrayImage) => `data:image/png;base64,${img.width}x${img.height}`,
};
const ctx = { fileName: 'test.zip', markers: BUILTIN_MARKERS, labs: [], experiments: [] };

describe('Derby CSV and desktop text files', () => {
  it('parses quoted, doubled-quote, comma and empty fields', () => {
    expect(parseDerbyCsv('6,"Salmonella","a, b","Said ""urgent""",,true,2016-06-21\r\n7,"x"\r\n')).toEqual([
      ['6', 'Salmonella', 'a, b', 'Said "urgent"', '', 'true', '2016-06-21'],
      ['7', 'x'],
    ]);
    expect(parseDerbyCsv('1,"two\nlines"\n')).toEqual([['1', 'two\nlines']]);
  });
  it('reads Java println numbers and falls back to Windows-1252', () => {
    expect(parseNumberLines('485.0\r\n1.0E-4\n\n12\n')).toEqual([485, 0.0001, 12]);
    expect(decodeText(new Uint8Array([0x4c, 0x6f, 0x67, 0x72, 0x6f, 0xf1, 0x6f]))).toBe('Logroño');
  });
  it('maps paths to the GelJ folder', () => {
    expect(logicalPath('My backup\\GelJDBImages\\1\\u\\experiments\\3\\a.tif')).toBe('GelJDBImages/1/u/experiments/3/a.tif');
    expect(logicalPath('export/experiment.exp')).toBe('experiment.exp');
    expect(logicalPath('readme.txt')).toBeNull();
  });
  it('rejects unrelated files', () => {
    expect(() => readDesktopArchive([{ path: 'a.txt', bytes: new Uint8Array(1) }])).toThrow(DesktopFormatError);
  });
});

describe('experiment export ZIP', async () => {
  const files = await readZip(sample('gelj-desktop-experiment.zip'));

  it('reads Java ZIPs with data descriptors and Windows entry names', () => {
    expect(files.some((f) => f.path === 'standardfiles/info/MyLadder.pos')).toBe(true);
    const roi = files.find((f) => f.path.endsWith('lanes/6/6.roi'))!;
    expect(parseRoiBounds(roi.bytes)).toEqual({ x: 40, y: 0, w: 40, h: 320 });
  });

  it('reads the experiment, its lanes, metadata, user, lab and marker', () => {
    const a = readDesktopArchive(files);
    expect(a.source).toBe('experiment-export');
    expect(a.experiments).toHaveLength(1);
    const e = a.experiments[0];
    expect(e).toMatchObject({ id: '3', name: 'Salmonella outbreak 2016', date: '2016-06-21', markerName: 'MyLadder', comments: 'PFGE XbaI, run 1' });
    expect(e.user).toEqual({ username: 'agarcia', name: 'Ana', surname: 'García', lab: { name: 'Microbiology Lab, Univ. of La Rioja', city: 'Logroño', country: 'Spain' } });
    expect(e.imagePath).toBe('GelJDBImages/1/agarcia/experiments/3/outbreak.tif');
    expect(e.lanes.map((l) => l.id)).toEqual(['5', '6', '7', '8', '9']);
    expect(e.lanes.map((l) => l.isMarker)).toEqual([true, false, false, false, true]);
    const l6 = e.lanes[1];
    expect(l6).toMatchObject({ genus: 'Salmonella', species: 'enterica', strain: 'SE-101', mlst: 'ST11', comments: 'Patient 1, stool', bands: [50, 90, 150, 200, 260] });
    expect(l6.added).toEqual([
      { field: 'Population', value: 'Hospital A' },
      { field: 'Serovar', value: 'Enteritidis' },
    ]);
    expect(e.lanes[2].comments).toBe('Said "urgent"');
    expect(e.lanes[3].strain).toBe('SE-103, repeat');
    expect(a.markers).toEqual([{ name: 'MyLadder', mw: [500, 400, 300, 200, 110, 50], width: 40, height: 320, fitMethod: 2, positions: [30, 70, 110, 170, 230, 290] }]);
    expect(a.notes.join(' ')).toMatch(/experiments 2/);
  });

  it('plans a complete experiment, a new marker and a new lab, recomputing the normalisation', async () => {
    const plan = await planDesktopImport(readDesktopArchive(files), ctx, deps);
    expect(plan.newMarkers).toHaveLength(1);
    expect(plan.newMarkers[0]).toMatchObject({ name: 'MyLadder', refWidth: 40, refHeight: 320, fitMethod: 2 });
    expect(plan.newLabs).toEqual([expect.objectContaining({ name: 'Microbiology Lab, Univ. of La Rioja', city: 'Logroño', country: 'Spain' })]);
    const p = plan.experiments[0];
    expect(p.mode).toBe('recomputed');
    expect(p.warnings).toEqual([]);
    const e = p.experiment;
    expect(e.markerId).toBe(plan.newMarkers[0].id);
    expect(e.labId).toBe(plan.newLabs[0].id);
    expect(e.darkBackground).toBe(false);
    expect(e.createdAt).toBe(new Date(2016, 5, 21, 12).getTime());
    expect([e.width, e.height]).toEqual([200, 320]);
    expect(e.originalImage).toBe('data:image/png;base64,200x320');
    expect(e.referenceMw).toEqual([500, 400, 300, 200, 110, 50]);
    expect(e.lanes.map((l) => l.name)).toEqual(['1', 'SE-101', 'SE-102', 'SE-103, repeat', '5']);
    expect(e.lanes.filter((l) => l.isReference)).toHaveLength(2);
    // The desktop's added info becomes user-defined lane fields.
    expect(e.lanes[1].meta).toMatchObject({ genus: 'Salmonella', comments: 'Patient 1, stool' });
    expect(e.laneFields).toEqual(['Population', 'Serovar']);
    expect(e.lanes[1].extra).toEqual({ Population: 'Hospital A', Serovar: 'Enteritidis' });
    expect(e.comments).toContain(provenanceTag(p.desktop));
    expect(e.comments).toContain('Ana García (agarcia)');
    expect(e.normalised).toHaveLength(5);
    expect(e.normalised[1].profile).toHaveLength(320);
    // Same molecular weights as the desktop (ImageJ CurveFitter) within a fraction of a percent.
    expect(p.mwDifference).not.toBeNull();
    expect(p.mwDifference!).toBeLessThan(1);
    // The profile has its maxima at the bands (light background: the signal is inverted).
    const prof = e.normalised[1].profile;
    expect(prof[90]).toBeGreaterThan(prof[120] + 50);
  });

  it('flags experiments imported before', async () => {
    const first = await planDesktopImport(readDesktopArchive(files), ctx, deps);
    const again = await planDesktopImport(readDesktopArchive(files), { ...ctx, experiments: [first.experiments[0].experiment], labs: first.newLabs, markers: [...BUILTIN_MARKERS, ...first.newMarkers] }, deps);
    expect(again.experiments[0].duplicate).toBe(true);
    expect(again.newMarkers).toEqual([]);
    expect(again.newLabs).toEqual([]);
  });
});

describe('backup ZIP', async () => {
  const files = await readZip(sample('gelj-desktop-backup.zip'));

  it('reads every experiment, the tables and the comparisons', async () => {
    const a = readDesktopArchive(files);
    expect(a.source).toBe('backup-tables');
    expect(a.experiments.map((e) => e.name)).toEqual(['Experiment-2', 'Salmonella outbreak 2016']);
    expect(a.experiments[1].study).toEqual({ name: 'Outbreak study', comments: 'Hospital surveillance' });
    expect(a.notes.join(' ')).toMatch(/1 unfinished experiment/);
    const plan = await planDesktopImport(a, ctx, deps);
    const [e2, e3] = plan.experiments;
    // Experiment 2 uses the built-in Lambda marker: no new marker for it, only MyLadder.
    expect(e2.experiment.markerId).toBe('builtin-lambda-pfg');
    expect(e2.mode).toBe('recomputed');
    expect(e2.experiment.darkBackground).toBe(true);
    expect(e2.experiment.originalImage).toBe(e2.experiment.image); // JPEG not decodable in this test
    expect(e2.warnings.join(' ')).toMatch(/gel2\.jpg could not be decoded/);
    expect(e3.experiment.comments).toContain('Study: Outbreak study');
    expect(plan.newMarkers.map((m) => m.name)).toEqual(['MyLadder']);
    expect(plan.newLabs).toHaveLength(1);
    expect(plan.comparisons).toHaveLength(1);
    const c = plan.comparisons[0];
    expect(c).toMatchObject({ name: 'Comparison-1', similarity: 'Dice', linkage: 'UPGMA', tolerance: 1.5 });
    expect(c.laneRefs).toHaveLength(6);
    expect(c.laneRefs[0]).toBe(`${e2.experiment.id}/${e2.experiment.lanes[1].id}`);
    // Deselecting experiment 3 drops its marker, and the comparison that needs its lanes.
    const sel = selectFromPlan(plan, new Set([e2]));
    expect(sel.experiments).toHaveLength(1);
    expect(sel.newMarkers).toEqual([]);
    expect(sel.comparisons).toEqual([]);
  });

  it('reconstructs experiments from the files when the backup has no tables (older desktop versions)', async () => {
    const old: ArchiveFile[] = files.filter((f) => !f.path.startsWith('geljdb-csv/'));
    const a = readDesktopArchive(old);
    expect(a.source).toBe('backup-files');
    expect(a.notes.join(' ')).toMatch(/Derby database/);
    expect(a.experiments.map((e) => e.name)).toEqual(['Experiment 2', 'Experiment 3']);
    const plan = await planDesktopImport(a, ctx, deps);
    const [e2, e3] = plan.experiments;
    expect(e2.markerName).toBe('Lambda Ladder PFG Marker');
    expect(e2.experiment.lanes.map((l) => l.isReference)).toEqual([true, false, false, false]);
    expect(e2.mode).toBe('recomputed');
    expect(e3.markerName).toBe('MyLadder');
    expect(e3.experiment.lanes.map((l) => l.isReference)).toEqual([true, false, false, false, true]);
    expect(e3.warnings.join(' ')).toMatch(/recognised from the molecular weights/);
    expect(plan.experiments.every((p) => p.experiment.labId === null)).toBe(true);
  });

  it('imports lanes as band data when the lane images are missing', async () => {
    const noImages = files.filter((f) => !/\.(tiff?|jpg)$/.test(f.path));
    const plan = await planDesktopImport(readDesktopArchive(noImages), ctx, deps);
    const e3 = plan.experiments[1];
    expect(e3.mode).toBe('bands');
    expect(e3.experiment.normalised.every((n) => n.profile.length === 0)).toBe(true);
    expect(e3.experiment.normalised[1].mw).toHaveLength(5);
    expect(e3.experiment.normalised[0].mw).toEqual([500, 400, 300, 200, 110, 50]);
  });
});
