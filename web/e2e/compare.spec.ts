import { readFile } from 'node:fs/promises';
import { readZip } from '../src/core/zip';
import { analyseSampleGel, button, expect, goToExperiments, test } from './app';

test('compares lanes, saves the comparison and opens it again', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('My gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 6 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  const tree = page.locator('svg').filter({ hasText: 'Lane 8' }).first();
  await expect(tree).toBeVisible();

  // Lanes 2 and 3 have the same bands; lanes 2 and 8, none in common.
  await button(page, 'Similarity matrix').click();
  const row = (name: string) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name }).or(page.getByRole('cell', { name })) });
  await expect(row('Lane 3').first()).toContainText('100');

  page.once('dialog', (d) => d.accept('Saved one'));
  await button(page, 'Save comparison').click();
  await expect(page.locator('.link', { hasText: 'Saved one' })).toBeVisible();
  await page.reload();
  await page.locator('.link', { hasText: 'Saved one' }).click();
  await expect(tree).toBeVisible();
});

test('gives the index of Simpson counting the replicates once', async ({ page }) => {
  await analyseSampleGel(page, 'Gel A');
  await goToExperiments(page);
  await analyseSampleGel(page, 'Gel B');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('Gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 12 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await button(page, 'Typing').click();
  await expect(page.getByText('12 isolates in 12 lanes')).toBeVisible();

  // The lanes have the same names in both gels: here they are the replicates of six isolates.
  await page.getByRole('combobox', { name: /^Lanes of the same isolate/ }).selectOption('Lane');
  await expect(page.getByText('6 isolates in 12 lanes')).toBeVisible();
  await expect(page.getByText(/keep the lanes of every isolate together/)).toBeVisible();
  await button(page, 'Use the cut-off 95%').click();
  await expect(page.getByLabel('Cut-off', { exact: true })).toHaveValue('95');
  // Lanes 2 and 3 have the same bands and the other four differ: 1 − 2/(6·5).
  const used = page.getByRole('row').filter({ hasText: 'in use' });
  await expect(used).toContainText('0.933');
  await expect(used).toContainText('0 of 6');

  page.once('dialog', (d) => d.accept('With replicates'));
  await button(page, 'Save comparison').click();
  await page.reload();
  await page.locator('.link', { hasText: 'With replicates' }).click();
  await button(page, 'Typing').click();
  await expect(page.getByText('6 isolates in 12 lanes')).toBeVisible();
  await button(page, 'Report').click();
  await expect(page.getByText(/index of diversity\) at that cut-off was 0\.933/)).toBeVisible();
});

test('draws metadata next to the dendrogram and exports it to iTOL', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('My gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 6 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await page.getByText('Colour strips').click();
  await page.getByRole('group', { name: 'Fields drawn as colour strips' }).getByLabel('Experiment').check();
  await expect(page.locator('.dendro-wrap svg')).toContainText('My gel (6)');
  await page.getByLabel('Cut-off at').check();

  const download = page.waitForEvent('download');
  await button(page, 'iTOL').click();
  const files = await readZip(await readFile(await (await download).path()));
  expect(files.map((f) => f.path)).toEqual(['README.txt', 'tree.nwk', 'labels.txt', 'strip_Cluster.txt', 'strip_Experiment.txt']);
  const text = (name: string) => new TextDecoder().decode(files.find((f) => f.path === name)?.bytes);
  expect(text('tree.nwk')).toContain('My_gel_Lane_2:');
  expect(text('labels.txt')).toContain('My_gel_Lane_2\tMy gel Lane 2');
  expect(text('strip_Experiment.txt').match(/^My_gel_Lane_\d\t#/gm)).toHaveLength(6);
});

test('compares with the PulseNet settings', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('My gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 6 matching lanes/).click();
  await page.getByLabel('Linkage').selectOption('Ward');
  await button(page, 'Use PulseNet settings').click();
  await expect(button(page, 'PulseNet settings in use')).toBeDisabled();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await expect(page.locator('.dendro-wrap svg')).toContainText('Dice (tol. 1.5% of length, opt. 1.5%) — UPGMA');
});

test('imports isolate data and draws it next to the dendrogram', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('My gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 6 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await page.getByText('Susceptibility and genes').click();
  await button(page, 'Import isolate data…').click();
  const dialog = page.getByRole('dialog', { name: 'Import isolate data' });
  await button(dialog, 'Try with a sample table').click();
  await expect(dialog.getByText('6 of 6 lanes found in the table.')).toBeVisible();
  await button(dialog, /^Import \d+ values$/).click();
  await expect(dialog).toBeHidden();
  const svg = page.locator('.dendro-wrap svg');
  await expect(svg).toContainText('Meropenem');
  await expect(svg).toContainText('R: resistant');
  await expect(svg).toContainText('no value');

  const download = page.waitForEvent('download');
  await button(page, 'iTOL').click();
  const files = await readZip(await readFile(await (await download).path()));
  const text = (name: string) => new TextDecoder().decode(files.find((f) => f.path === name)?.bytes);
  expect(text('susceptibility.txt')).toContain('My_gel_Lane_8\t2\t0\t0\t2\tX');
  expect(text('genes.txt')).toContain('My_gel_Lane_7\t0\t0\t0\t1');

  const rDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'R', exact: true }).click();
  const rFiles = await readZip(await readFile(await (await rDownload).path()));
  expect(rFiles.map((f) => f.path)).toEqual(['README.txt', 'analysis.R', 'tree.nwk', 'metadata.csv', 'distances.csv', 'bands.csv', 'panel.csv']);
  expect(new TextDecoder().decode(rFiles.find((f) => f.path === 'panel.csv')?.bytes)).toContain('"My_gel_Lane_8","R","S","S","R",NA');

  // The drugs and genes are in a closed group of the colour strips, which says how many are chosen.
  await page.getByText('Colour strips').click();
  const stripChecks = page.getByRole('group', { name: 'Fields drawn as colour strips' });
  await expect(stripChecks.getByLabel('Experiment')).toBeVisible();
  await expect(stripChecks.getByLabel('Meropenem')).toBeHidden();
  await stripChecks.getByText(/^Susceptibilities and genes \(\d+\)$/).click();
  await stripChecks.getByLabel('Meropenem').check();
  await expect(stripChecks.getByText(/^Susceptibilities and genes \(\d+, 1 chosen\)$/)).toBeVisible();
  await stripChecks.getByLabel('Meropenem').uncheck();

  // The same table has nothing new; the values and the columns chosen are kept.
  await button(page, 'Import isolate data…').click();
  await button(dialog, 'Try with a sample table').click();
  await expect(button(dialog, 'Use these columns')).toBeVisible();
  await button(dialog, 'Cancel').click();
  page.once('dialog', (d) => d.accept('With panel'));
  await button(page, 'Save comparison').click();
  await expect(page.locator('.link', { hasText: 'With panel' })).toBeVisible();
  await page.reload();
  await page.locator('.link', { hasText: 'With panel' }).click();
  await expect(svg).toContainText('Meropenem');
  await button(page, 'Report').click();
  await expect(page.locator('.report-dendrogram svg')).toContainText('Meropenem');
});

test('counts the resistant isolates overall and by cluster', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('My gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 6 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await button(page, 'Resistance').click();
  await expect(page.getByText(/^These lanes have no susceptibilities or genes yet/)).toBeVisible();

  await button(page, 'Dendrogram').click();
  await page.getByText('Susceptibility and genes').click();
  await button(page, 'Import isolate data…').click();
  const dialog = page.getByRole('dialog', { name: 'Import isolate data' });
  await button(dialog, 'Try with a sample table').click();
  await button(dialog, /^Import \d+ values$/).click();
  await expect(dialog).toBeHidden();
  await button(page, 'Resistance').click();
  const summary = page.getByRole('table', { name: 'Resistance and genes by cluster' });
  const row = (name: string) => summary.getByRole('row').filter({ hasText: name });
  await expect(row('Ampicillin')).toContainText('4/6 (67%)');
  await expect(row('Ciprofloxacin')).toContainText('2/6 (33%) · 1 I');
  await expect(row('Meropenem')).toContainText('0/5 (0%)');
  await expect(page.getByText(/^Turn on the Cut-off above/)).toBeVisible();
  await expect(page.getByText('2 of the 6 isolates with at least 3 drugs tested')).toBeVisible();

  // Lanes 2 and 3 have the same bands and the other four differ.
  await page.getByRole('checkbox', { name: 'Cut-off at' }).check();
  await page.getByLabel('Cut-off', { exact: true }).fill('95');
  await expect(summary.getByRole('columnheader', { name: /^Cluster \d \(2\)$/ })).toHaveCount(1);
  await expect(row('Ampicillin')).toContainText('2/2 (100%)');
  await expect(page.getByText(/^Nothing to test/)).toBeVisible();
});

test('measures the agreement of the clusters with the MLST', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('My gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 6 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await page.getByText('Susceptibility and genes').click();
  await button(page, 'Import isolate data…').click();
  const dialog = page.getByRole('dialog', { name: 'Import isolate data' });
  await button(dialog, 'Try with a sample table').click();
  await button(dialog, /^Import \d+ values$/).click();
  await expect(dialog).toBeHidden();

  await button(page, 'Typing').click();
  await page.getByRole('combobox', { name: /^Compare the gel clusters with/ }).selectOption('MLST');
  await expect(page.getByText('Set a cut-off above to define the clusters.')).toBeVisible();
  await button(page, 'Use the cut-off 95%').click();
  // One cluster, lanes 2 and 3, both ST131; lanes 4 and 6 are ST10 but have different bands.
  await expect(page.getByText('6 isolates compared at the cut-off 95%')).toBeVisible();
  await expect(page.getByText('Two isolates of the same gel cluster have a 100.0% probability of having the same MLST; by chance alone it would be 13.3%.')).toBeVisible();
  // One pair of the two; by chance 1/15: (1/2 − 1/15) / (14/15) = 13/28.
  await expect(page.getByRole('row').filter({ hasText: 'MLST → gel clusters' })).toContainText('0.464');

  const download = page.waitForEvent('download');
  await button(page, 'Cross table CSV').click();
  expect(await readFile(await (await download).path(), 'utf8')).toContain('"Gel cluster / MLST","ST10","ST11","ST69","ST131"');
});

test('imports the results of a gene tool from several files', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('My gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 6 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await page.getByText('Susceptibility and genes').click();
  await button(page, 'Import isolate data…').click();
  const dialog = page.getByRole('dialog', { name: 'Import isolate data' });

  // ABRicate reports of three isolates, the last one without hits.
  const header = '#FILE\tSEQUENCE\tSTART\tEND\tSTRAND\tGENE\tCOVERAGE\tCOVERAGE_MAP\tGAPS\t%COVERAGE\t%IDENTITY\tDATABASE\tACCESSION\tPRODUCT\tRESISTANCE\n';
  const hit = (lane: string, gene: string, coverage: string) => `asm/${lane}.fna\tc1\t1\t9\t+\t${gene}\t1-9/9\t===\t0/0\t${coverage}\t99.00\tncbi\tX1\tn/a\t\n`;
  const file = (name: string, text: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(header + text) });
  await dialog.getByLabel('Table of isolates').setInputFiles([
    file('a.tab', hit('Lane 2', 'blaTEM-1', '100.00')),
    file('b.tab', hit('Lane 3', 'tet(A)', '91.20')),
    file('Lane 7.tab', ''),
  ]);
  await expect(dialog.getByText('ABRicate with the database ncbi')).toBeVisible();
  await expect(dialog.getByText('2 hits, 1 below 100% coverage')).toBeVisible();
  await expect(dialog.getByText('3 of 6 lanes found in the table.')).toBeVisible();
  await button(dialog, 'Import 6 values').click();
  await expect(dialog).toBeHidden();
  const svg = page.locator('.dendro-wrap svg');
  await expect(svg).toContainText('blaTEM-1');
  // The lanes of the other three isolates are not analysed, not absent.
  await expect(svg).toContainText('no value');
});

test('edits the isolate data as a table', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('My gel');
  await page.keyboard.press('Escape'); // The list of experiments covers the button.
  await button(page, /^Select 6 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await page.getByText('Susceptibility and genes').click();
  await button(page, 'Edit as a table…').click();
  const dialog = page.getByRole('dialog', { name: 'Edit isolate data' });
  await dialog.getByLabel('Names of the new columns').fill('Ampicillin, blaTEM');
  await button(dialog, '+ Add columns').click();
  const cell = (name: string) => dialog.getByRole('textbox', { name, exact: true });

  // Typed, going down with Enter.
  await cell('Ampicillin, Lane 2').fill('R');
  await page.keyboard.press('Enter');
  await expect(cell('Ampicillin, Lane 3')).toBeFocused();
  // Pasted from a spreadsheet.
  await cell('Ampicillin, Lane 3').evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'S\t1\r\nI\t0\r\n');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(cell('blaTEM, Lane 4')).toHaveValue('0');

  // Leaving with changes asks first.
  page.once('dialog', (d) => d.dismiss());
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await button(dialog, 'Save 5 changes').click();
  await expect(dialog).toBeHidden();
  const svg = page.locator('.dendro-wrap svg');
  await expect(svg).toContainText('Ampicillin');
  await expect(svg).toContainText('blaTEM');

  // Emptying a cell deletes its value, and it is still so after reloading.
  await button(page, 'Edit as a table…').click();
  await cell('Ampicillin, Lane 2').fill('');
  await button(dialog, 'Save 1 change').click();
  await expect(svg).not.toContainText('R: resistant');
  await button(page, 'Edit as a table…').click();
  await expect(cell('Ampicillin, Lane 2')).toHaveValue('');
  await expect(cell('Ampicillin, Lane 3')).toHaveValue('S');
  await expect(button(dialog, 'No changes')).toBeDisabled();
});
