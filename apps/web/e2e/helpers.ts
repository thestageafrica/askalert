import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/**
 * Walks the home care ask in the sandbox: property type, a plumbing service, the problem,
 * the date and time, the state and area, then the budget and involvement steps as they come.
 * Stops at the review step and sends the ask. Returns when the request page is open.
 */
export async function sendPlumbingAsk(page: Page): Promise<void> {
  await page.goto('/app/new/home-care/');
  await expect(page.getByRole('heading', { name: 'Which property type?' })).toBeVisible();

  for (let step = 0; step < 16; step += 1) {
    const heading = (await page.getByRole('heading').allInnerTexts()).join(' ').toLowerCase();

    if (await page.getByRole('button', { name: 'Send ask', exact: true }).count()) {
      await page.getByRole('button', { name: 'Send ask', exact: true }).click();
      break;
    }

    if (heading.includes('property type')) {
      await page.getByRole('button', { name: 'Apartment', exact: true }).click();
    } else if (heading.includes('which services')) {
      await page.getByRole('button', { name: /^Plumbing/ }).first().click();
      await page.waitForTimeout(200);
    } else if (heading.includes('tell us about the problem')) {
      await page.locator('textarea').first().fill('Kitchen sink is leaking under the tap.');
    } else if (heading.includes('when do you need this')) {
      await page.locator('input[type="date"]').nth(0).fill('2026-12-10');
      await page.locator('input[type="time"]').nth(0).fill('09:00');
    } else if (heading.includes('where is this')) {
      const state = page.getByRole('combobox').first();
      if ((await state.inputValue()) === '') {
        await state.selectOption({ index: 1 });
      }
      await page.getByRole('option', { name: /Lekki/ }).first().click();
    }

    const cont = page.getByRole('button', { name: 'Continue', exact: true });
    await expect(cont).toBeEnabled();
    await cont.click();
    await page.waitForTimeout(300);
  }

  await page.waitForURL(/\/app\/request\/open\/\?id=/, { timeout: 60_000 });
}

/**
 * Runs axe on the screen as it is now and fails on any serious or critical problem.
 * Moderate and minor findings are printed so they are not hidden.
 */
export async function expectAccessible(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  const others = results.violations.filter((violation) => !blocking.includes(violation));
  for (const violation of others) {
    console.log(`AXE ${label} ${violation.impact}: ${violation.id} (${violation.nodes.length} nodes)`);
  }
  const summary = blocking.map(
    (violation) => `${violation.impact}: ${violation.id} on ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
  );
  expect(summary, `serious or critical accessibility problems on ${label}`).toEqual([]);
}
