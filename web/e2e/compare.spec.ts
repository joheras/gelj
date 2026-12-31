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
