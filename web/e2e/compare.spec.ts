import { analyseSampleGel, button, expect, test } from './app';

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
