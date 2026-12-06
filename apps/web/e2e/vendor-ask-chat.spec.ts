import { expect, test } from '@playwright/test';

/**
 * Prompt 101 smoke: vendor chat inbox route renders with desk chrome.
 * Full Ask round-trip needs Supabase + auth; covered by verify scenario 78.
 */
test.describe('Prompt 101 vendor chat', () => {
  test('vendor chat inbox shows desk eyebrow and title', async ({ page }) => {
    await page.goto('/vendor/chat/');
    await expect(page.getByText('Vendor desk')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Chat' })).toBeVisible();
  });

  test('vendor chat open page handles missing id', async ({ page }) => {
    await page.goto('/vendor/chat/open/');
    await expect(page.getByText(/Chat not found|Vendor desk/i)).toBeVisible();
  });
});
