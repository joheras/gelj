import { button, expect, test } from './app';

test('finds a topic of the help and opens it', async ({ page }) => {
  await page.goto('/#help');
  await expect(page.getByRole('heading', { name: 'Quick start' })).toBeVisible();
  const answer = page.getByText(/^The tolerance is probably too large/);
  await expect(answer).toBeHidden();
  await page.getByText('Everything looks alike').click();
  await expect(answer).toBeVisible();

  const search = page.getByLabel('Search the help');
  await search.fill('wallace');
  await expect(page.getByText('1 topic', { exact: true })).toBeVisible();
  await expect(page.getByText('Wallace coefficient:')).toBeVisible();
  await search.fill('nothing like this');
  await expect(page.getByText(/^Nothing found/)).toBeVisible();
  await button(page, 'See all the topics').click();
  // What was open before the search still is.
  await expect(answer).toBeVisible();

  await page.getByRole('navigation', { name: 'Help sections' }).getByRole('button', { name: 'Your data' }).click();
  await expect(page.getByRole('heading', { name: 'Your data' })).toBeInViewport();
  await button(page, 'Open all').click();
  await expect(page.getByText('Persistent storage', { exact: true })).toBeVisible();
});
