// What the tests do again and again, in the words of the interface.
import { test as base, expect, type Locator, type Page } from '@playwright/test';

/** Problems that a page reported: exceptions, console errors and anything blocked by the Content Security Policy. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
}

/** Every test fails if the app reports an error, even if what the test looks at is right. */
export const test = base.extend<{ noErrors: void }>({
  noErrors: [
    async ({ page }, use) => {
      const errors = watchErrors(page);
      await use();
      expect(errors, 'errors reported by the page').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const button = (at: Page | Locator, name: string | RegExp) => at.getByRole('button', { name, exact: true });
export const card = (page: Page, name: string) => page.locator('.exp-card').filter({ has: page.getByTitle(name, { exact: true }) });
export const step = (page: Page, name: string) => page.locator('.side').getByRole('heading', { name });

/** Opens the sample gel (9 lanes; markers in 1, 5 and 9) and goes to a step of the assistant. */
export async function sampleGelUpTo(page: Page, target: string) {
  await page.goto('/');
  await button(page, 'Try a sample gel').click();
  await advance(page, target);
}

/** Presses Next until `target`, filling in what each step needs. */
export async function advance(page: Page, target: string) {
  const heading = page.locator('.side-scroll h3').first();
  for (let i = 0; i < 16; i++) {
    const now = (await heading.textContent()) ?? '';
    if (now.startsWith(target)) return;
    if (now.startsWith('2.3')) for (const n of [1, 5, 9]) await page.getByLabel(`Lane ${n}`, { exact: true }).check();
    if (now.startsWith('3.3')) await page.getByLabel('Marker', { exact: true }).selectOption('builtin-100bp-plus');
    await button(page, /^Next/).click();
    await expect(heading).not.toHaveText(now);
  }
  throw new Error(`Step ${target} was not reached`);
}

/** Analyses the sample gel from start to end and leaves the finished experiment open. */
export async function analyseSampleGel(page: Page, name: string) {
  await sampleGelUpTo(page, '5.1');
  await page.getByLabel('Experiment name').fill(name);
  await button(page, 'Finish').click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

export async function goToExperiments(page: Page) {
  await page.getByRole('navigation').getByRole('button', { name: 'Experiments' }).click();
  await expect(page.getByRole('heading', { name: 'Experiments', exact: true })).toBeVisible();
}
