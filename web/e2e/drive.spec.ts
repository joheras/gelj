import type { Browser, Page } from '@playwright/test';
import { analyseSampleGel, button, card, expect, goToExperiments, test, watchErrors } from './app';
import { FakeGoogle } from './drive';

/** Opens the app in another "computer": a browser with its own data, connected to the same Google account. */
async function computer(browser: Browser, google: FakeGoogle): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await google.connect(context);
  const page = await context.newPage();
  const errors = watchErrors(page);
  await page.goto('/');
  return { page, errors };
}

const panel = (page: Page) => page.getByRole('dialog', { name: 'Google Drive' });

/** Signs in, or presses "Sync now", and waits until everything is synced. */
async function sync(page: Page) {
  await page.getByTitle('Google Drive sync and sharing').click();
  await button(panel(page), /^(Sign in with Google|Sync now)$/).click();
  await expect(button(panel(page), 'Sync now')).toBeEnabled();
  await expect(panel(page).getByText('Up to date')).toBeVisible();
  await button(panel(page), 'Close').last().click();
  // The copy made for a conflict is uploaded by a second sync, which starts by itself.
  await expect(page.getByTitle('Google Drive sync and sharing')).toHaveText('Synced', { timeout: 20_000 });
}

async function rename(page: Page, from: string, to: string) {
  await goToExperiments(page);
  await button(card(page, from), 'Open').click();
  await page.getByLabel('Name', { exact: true }).fill(to);
  await button(page, 'Save changes').click();
  await expect(page.getByRole('heading', { name: to })).toBeVisible();
  await goToExperiments(page);
}

test('syncs an experiment between two computers and keeps both versions of a conflict', async ({ browser }) => {
  const google = new FakeGoogle();
  const a = await computer(browser, google);
  const b = await computer(browser, google);

  await analyseSampleGel(a.page, 'My gel');
  await sync(a.page);
  expect(google.records('experiments')).toHaveLength(1);

  await sync(b.page);
  await goToExperiments(b.page);
  await expect(card(b.page, 'My gel').getByText('Complete')).toBeVisible();
  // The images travel in files of their own.
  await expect(card(b.page, 'My gel').locator('img')).toBeVisible();

  // Both change the same experiment before syncing.
  await rename(a.page, 'My gel', 'Name from A');
  await sync(a.page);
  await rename(b.page, 'My gel', 'Name from B');
  await sync(b.page);
  await sync(a.page);
  for (const { page } of [a, b]) {
    await goToExperiments(page);
    await expect(page.locator('.exp-card')).toHaveCount(2);
    await expect(page.locator('.exp-card .title', { hasText: 'Name from A' })).toHaveCount(1);
    await expect(page.locator('.exp-card .title', { hasText: 'Name from B' })).toHaveCount(1);
  }

  expect(google.unknown).toEqual([]);
  expect([...a.errors, ...b.errors]).toEqual([]);
});

test('signs out and keeps the data', async ({ browser }) => {
  const google = new FakeGoogle();
  const { page, errors } = await computer(browser, google);
  await analyseSampleGel(page, 'My gel');
  await sync(page);
  await page.getByTitle('Google Drive sync and sharing').click();
  // The only question is the confirmation: a second one would say that Google did not remove the access.
  const questions: string[] = [];
  page.on('dialog', (d) => {
    questions.push(d.message());
    void d.accept();
  });
  await button(panel(page), 'Sign out').click();
  await expect(button(panel(page), 'Sign in with Google')).toBeVisible();
  expect(questions).toHaveLength(1);
  await button(panel(page), 'Close').last().click();
  await goToExperiments(page);
  await expect(card(page, 'My gel')).toBeVisible();
  expect(google.records('experiments')).toHaveLength(1);
  expect(google.unknown).toEqual([]);
  expect(errors).toEqual([]);
});
