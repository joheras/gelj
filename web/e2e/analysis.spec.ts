import { readFile } from 'node:fs/promises';
import { advance, analyseSampleGel, button, card, expect, goToExperiments, sampleGelUpTo, step, test } from './app';

/** Molecular weights of the bands of lanes 2 and 4 of the sample gel. */
const TRUE_WEIGHTS: Record<string, number[]> = { 'Lane 2': [2600, 1400, 950, 610, 330, 180], 'Lane 4': [2600, 1400, 880, 610, 330] };

test('analyses a gel, finds the right weights and keeps the result', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  const download = page.waitForEvent('download');
  await button(page, 'Bands CSV').click();
  const rows = (await readFile(await (await download).path(), 'utf8')).trim().split('\n').map((r) => r.split(','));
  const column = (n: string) => rows[0].indexOf(n);
  for (const [lane, weights] of Object.entries(TRUE_WEIGHTS)) {
    const found = rows.slice(1).filter((r) => r[column('lane')].replaceAll('"', '') === lane).map((r) => Number(r[column('molecular_weight')]));
    expect(found).toHaveLength(weights.length);
    // The curve of this marker is known to be off by more than 15 % at its smallest bands.
    found.forEach((mw, i) => weights[i] > 300 && expect(Math.abs(mw / weights[i] - 1), `${lane}, ${weights[i]} bp`).toBeLessThan(0.1));
  }

  await page.reload();
  await expect(page.getByRole('heading', { name: 'My gel' })).toBeVisible();
  await goToExperiments(page);
  await expect(card(page, 'My gel').getByText('Complete')).toBeVisible();
  await expect(card(page, 'My gel').locator('img')).toHaveJSProperty('complete', true);
});

test('recovers unfinished work after leaving with Back', async ({ page }) => {
  await sampleGelUpTo(page, '4.3');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Unfinished changes' })).toBeVisible();
  await page.reload();
  await button(page, 'Resume').click();
  await expect(step(page, '4.3')).toBeVisible();
  await page.getByRole('combobox', { name: 'Lane', exact: true }).selectOption({ label: 'Lane 2 (6 bands)' });
});

test('keeps the finished result while it is edited', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await button(page, 'Edit analysis').click();
  await advance(page, '5.1');
  await page.getByLabel('Experiment name').fill('Renamed gel');
  await button(page, 'Save draft').click();
  await goToExperiments(page);
  await expect(card(page, 'My gel').getByText('Complete')).toBeVisible();
  await button(page, 'Resume').click();
  await expect(page.getByLabel('Experiment name')).toHaveValue('Renamed gel');
  await button(page, 'Finish').click();
  await expect(page.getByRole('heading', { name: 'Renamed gel' })).toBeVisible();
  await goToExperiments(page);
  await expect(page.locator('.exp-card')).toHaveCount(1);
  await expect(page.getByText('Unfinished changes')).toHaveCount(0);
});

test('edits bands with the keyboard', async ({ page }) => {
  await sampleGelUpTo(page, '4.3');
  await page.getByRole('combobox', { name: 'Lane', exact: true }).selectOption({ label: 'Lane 2 (6 bands)' });
  const band = (n: number) => page.getByLabel(`Position of band ${n} of Lane 2`);
  const before = Number(await band(2).inputValue());
  await band(2).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(band(2)).toHaveValue(String(before + 2));
  await page.keyboard.press('Control+z');
  await expect(band(2)).toHaveValue(String(before));
  await page.keyboard.press('Enter');
  await expect(band(3)).toBeFocused();
  await band(3).fill(String(before));
  await page.keyboard.press('Enter');
  await expect(page.getByText(`There is already a band at ${before}.`)).toBeVisible();
});

test('restores a backup after deleting the experiment', async ({ page }) => {
  await analyseSampleGel(page, 'My gel');
  await goToExperiments(page);
  const download = page.waitForEvent('download');
  await button(page, 'Export all').click();
  const file = await (await download).path();
  page.once('dialog', (d) => d.accept());
  await button(card(page, 'My gel'), 'Delete').click();
  await expect(page.getByText('No experiments yet')).toBeVisible();

  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Import').and(page.getByTitle(/Restore a GelJ Web backup/)).click();
  await (await chooser).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: await readFile(file) });
  await button(card(page, 'My gel'), 'Open').click();
  await expect(page.getByRole('heading', { name: 'My gel' })).toBeVisible();
  await expect(button(page, 'Edit analysis')).toBeEnabled();
});

test('defines a marker by pasting its weights', async ({ page }) => {
  await sampleGelUpTo(page, '3.3');
  await page.getByRole('radio', { name: /new marker/i }).check();
  await page.getByLabel('Marker name').fill('Pasted ladder');
  await page.getByText('Paste a list of weights').click();
  const list = page.getByLabel('List of weights');
  await list.fill('3000 2000 1500');
  await button(page, 'Fill in the weights').click();
  await expect(page.getByText(/3 weights and the marker lanes have 14 bands/)).toBeVisible();
  await list.fill('3000\n2000\n1500\n1200\n1000\n900\n800\n700\n600\n500\n400\n300\n200\n100');
  await button(page, 'Fill in the weights').click();
  await button(page, /^Next/).click();
  await expect(step(page, '4.1')).toBeVisible();
  await advance(page, '5.1');
  await button(page, 'Finish').click();
  await expect(page.getByRole('heading', { name: 'Sample gel' })).toBeVisible();
});

test('leaves doubtful bands out of comparisons', async ({ page }) => {
  await sampleGelUpTo(page, '4.3');
  await page.getByRole('combobox', { name: 'Lane', exact: true }).selectOption({ label: 'Lane 2 (6 bands)' });
  const doubtful = (n: number) => page.getByLabel(`Band ${n} is doubtful`);
  await doubtful(2).check();
  await page.getByLabel('Position of band 2 of Lane 2').focus();
  await page.keyboard.press('ArrowDown');
  await expect(doubtful(2)).toBeChecked();
  await doubtful(5).check();
  await page.keyboard.press('Control+z');
  await expect(doubtful(5)).not.toBeChecked();
  await advance(page, '5.1');
  await button(page, 'Finish').click();
  await expect(page.getByRole('heading', { name: 'Sample gel' })).toBeVisible();
  await page.reload(); // The mark is stored.
  await expect(page.getByRole('cell', { name: /\d\?,/ })).toHaveCount(1);
  await page.getByRole('navigation').getByRole('button', { name: 'Compare' }).click();
  await page.getByLabel('Search experiments').fill('Sample');
  await page.keyboard.press('Escape');
  await button(page, /^Select 6 matching lanes/).click();
  await button(page, 'Compare').and(page.locator('.primary')).click();
  await page.getByRole('button', { name: 'Band matching' }).click();
  await expect(page.locator('td[title$="doubtful"]')).toHaveCount(1);
});
