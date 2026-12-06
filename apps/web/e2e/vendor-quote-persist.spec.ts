import { expect, test } from '@playwright/test';

/**
 * Prompt 98 Check: quote a lead, refresh, and see it under Quoted.
 * Runs in labelled demo mode (Supabase off). Live DB persistence is covered by
 * unit mapping tests + tools/verify scenario 62.
 */
test.setTimeout(180_000);

test('Vendor desk: quoted lead survives refresh', async ({ page }) => {
  await page.goto('/vendor/leads/');
  await expect(page.getByRole('heading', { name: 'Leads' })).toBeVisible({ timeout: 120_000 });

  const demoCopy = page.getByText(/Demo mode/i);
  test.skip((await demoCopy.count()) === 0, 'Requires demo mode (Supabase off)');

  await page.getByRole('tab', { name: /Open/ }).click();

  // Prefer a card/button that is still open (not the In conversation demo lead).
  const openCard = page
    .locator('button')
    .filter({ hasText: /Shortlets|Events|weekend stay|Birthday dinner/i })
    .first();
  await expect(openCard).toBeVisible();
  await openCard.click();

  await expect(page.getByRole('button', { name: 'Custom quote' })).toBeVisible();
  await page.getByRole('button', { name: 'Custom quote' }).click();
  await page.getByRole('button', { name: 'Send quote' }).click();
  await expect(page.getByText(/Quote of/i)).toBeVisible();

  await page.getByRole('tab', { name: /Quoted/ }).click();
  await expect(page.getByText(/quote sent|Active quote|Quoted/i).first()).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Leads' })).toBeVisible({ timeout: 120_000 });
  await page.getByRole('tab', { name: /Quoted/ }).click();

  const quotedRows = page.locator('button, a, li').filter({ hasText: /sent|Active quote|₦/i });
  await expect(quotedRows.first()).toBeVisible();
  await expect(page.getByRole('tab', { name: /Quoted/ })).toContainText(/[1-9]/);
});
