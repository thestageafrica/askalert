import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, sendPlumbingAsk } from './helpers';

const CODE_LINE = 'Read this code to the vendor';

async function checkInCode(page: Page): Promise<string> {
  return page.locator('p', { hasText: CODE_LINE }).locator('span').innerText();
}

/**
 * Journey B, request to inspection, surviving a reload (sandbox). Runs at 390 px and 1280 px.
 * The 4-digit code must not appear on the quote card, and must appear only after the visit fee is paid.
 */
test('Journey B: a plumbing ask shows the inspection offer, survives a reload, and shows the code only after the visit fee', async ({
  page,
}) => {
  test.setTimeout(240_000);

  // 1. Buyer submits a plumbing request in the sandbox.
  await sendPlumbingAsk(page);
  const bookButton = page.getByRole('button', { name: 'Book inspection' }).first();
  await expect(bookButton).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(CODE_LINE)).toHaveCount(0);
  await expectAccessible(page, 'request page, offer shown');

  // 2. Hard refresh. The offer is still there, and still no code.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Book inspection' }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(CODE_LINE)).toHaveCount(0);

  // Open the inspection journey and walk to the visit fee being paid.
  await page.getByRole('button', { name: 'Book inspection' }).first().click();
  await expect(page.getByText(/Visit fee ₦[\d,]+/)).toBeVisible();
  await page.getByRole('button', { name: 'Accept this vendor' }).click();
  await page.getByRole('button', { name: 'Keep the earliest slot' }).click();

  // Before the fee is paid, the code is still hidden.
  await expect(page.getByRole('button', { name: 'Pay visit fee in sandbox' })).toBeVisible();
  await expect(page.getByText(CODE_LINE)).toHaveCount(0);
  await expectAccessible(page, 'inspection, scheduled, fee not paid');

  // 3. Pay the sandbox visit fee. Now the code appears.
  await page.getByRole('button', { name: 'Pay visit fee in sandbox' }).click();
  await expect(page.getByText(CODE_LINE)).toBeVisible();
  const code = await checkInCode(page);
  expect(code).toMatch(/^\d{4}$/);
  await expectAccessible(page, 'inspection, fee paid, code shown');

  // 4. Reload. The same code comes back from the saved inspection.
  await page.reload();
  await page.getByRole('button', { name: 'Book inspection' }).first().click();
  await expect(page.getByText(CODE_LINE)).toBeVisible();
  expect(await checkInCode(page)).toBe(code);
});

test('Accessibility: the buyer ask and the sandbox wizard screens', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/app/new/home-care/');
  await expect(page.getByRole('heading', { name: 'Which property type?' })).toBeVisible();
  await expectAccessible(page, 'ask wizard, property type');
  await page.getByRole('button', { name: 'Apartment', exact: true }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Which services?' })).toBeVisible();
  await expectAccessible(page, 'ask wizard, services');
});
