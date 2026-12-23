import { analyseSampleGel, card, expect, goToExperiments, test } from './app';

test.use({ serviceWorkers: 'allow' });

test('opens without a connection, with the saved experiments', async ({ page, context }) => {
  await analyseSampleGel(page, 'My gel');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Offline', { exact: true })).toBeVisible();
  await goToExperiments(page);
  await expect(card(page, 'My gel')).toBeVisible();
});
