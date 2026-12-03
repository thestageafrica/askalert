import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

/**
 * Accessibility (axe) on the vendor screens that Journey A uses, at 390 and 1280 px.
 * Sandbox only: the wizard runs on local demo data. The database side of Journey A is
 * proven by tools/verify/scenarios/51-journey-onboarding-gate.mjs.
 */
// Set at file scope: the page fixture is set up before the test body runs, and a cold
// dev-server compile of the first vendor page can exceed the 30 s default.
test.setTimeout(180_000);

const SCREENS: Array<{ path: string; label: string }> = [
  { path: '/vendor/onboarding/', label: 'vendor onboarding' },
  { path: '/vendor/', label: 'vendor home' },
];

for (const screen of SCREENS) {
  test(`Accessibility: ${screen.label}`, async ({ page }) => {
    await page.goto(screen.path);
    // The guard shows "Checking your session…" until the page hydrates. On the dev server a
    // cold compile can take a minute, so allow 120 s here.
    await expect(page.locator('main, [role="main"], h1').first()).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(800);
    await expectAccessible(page, screen.label);
  });
}
