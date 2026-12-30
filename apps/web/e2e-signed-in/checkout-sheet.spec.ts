import { expect, test, type Page } from '@playwright/test';
import { fakeServer, type FakeServer } from './fake-server';

const REQUEST = '22222222-2222-4222-8222-222222222222';
const BOOKING = '33333333-3333-4333-8333-333333333333';
const PAYMENT = '44444444-4444-4444-8444-444444444444';
const at = '2026-12-30T09:00:00Z';
const PRICE = 10_000_000;

const processing = {
  ok: true, status: 'pending_payment', price_minor: 10_075_250, fee_minor: null, total_minor: null,
  options: [
    { group: 'local', fee_minor: 220_050, total_minor: 10_295_300, methods: ['card'], transfer_unavailable: false },
    { group: 'international', fee_minor: 500_000, total_minor: 10_575_250, methods: ['card'], transfer_unavailable: false },
  ],
};

async function openBooking(page: Page): Promise<FakeServer> {
  let version = 1;
  const server = await fakeServer(page, {
    get_request_booking_id: BOOKING,
    get_booking_plan: () => ({
      booking_id: BOOKING, current_stage: 'awaiting_payment', state_version: version++, support_id: 'BK-1', caller_role: 'buyer', job_price_minor: PRICE,
      stages: [{ key: 'accepted', status: 'done', at }, { key: 'payment', status: 'current' }],
      next_action: { key: 'pay_service', purpose: 'service_payment', amount_minor: PRICE }, change_requests: [], timeline: [],
    }),
    buyer_get_request: {
      id: REQUEST, request_ref: 'ASK-1', category_slug: 'home-care', area_slug: 'lekki-phase-1', status: 'booked', created_at: at, updated_at: at, quotes: [], offers: [], booking: null, inspection_booking: null,
    },
    buyer_payment_check: (args: Record<string, unknown>) => {
      const pct = Number(args.p_start_pct ?? 0);
      return { price_minor: PRICE, vat_minor: 0, processing_fee_minor: 220_050, total_minor: pct ? 10_295_300 : 10_220_050, split: { max_pct: 100, start_pct: pct, fee_minor: pct ? 70_000 : 0, fee_vat_minor: pct ? 5_250 : 0 } };
    },
    buyer_choose_split: { ok: true, split: true },
    create_booking_payment: { payment_id: PAYMENT },
    get_payment_invoice: {
      id: PAYMENT, purpose: 'service_payment', status: 'pending_payment', request_ref: 'ASK-1', booking_id: BOOKING,
      breakdown: {
        purpose: 'service_payment', line_items: [{ label: 'Sink repair', quantity: 1, unit_minor: PRICE, total_minor: PRICE }], subtotal_minor: PRICE, vat_enabled: false, vat_pct: 0,
        net_minor: PRICE, staged_fee_minor: 70_000, staged_fee_vat_minor: 5_250, total_minor: 10_075_250, for_label: 'Sink repair',
      },
    },
    get_payment_processing: processing,
    get_refund_rules: { ok: true, rules: ['A refund goes back the way you paid.'], vat_note: null },
    payment_mode_public: { sandbox: false },
    'initiate-payment': async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return { checkout_url: 'http://localhost:3101/offline/' };
    },
  });
  await page.goto(`/app/request/open/?id=${REQUEST}`);
  await page.getByRole('button', { name: /^Pay/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Check your payment' })).toBeVisible();
  return server;
}

/** Marks the sheet in the page, and counts how often a sheet is added, removed or loses its place. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { sheet: Element; changes: number; jumps: number };
    w.sheet = document.querySelector('[role="dialog"]')!;
    w.changes = 0;
    w.jumps = 0;
    new MutationObserver((list) => {
      for (const m of list) for (const n of [...m.addedNodes, ...m.removedNodes]) if (n instanceof Element && (n.matches('[role="dialog"]') || n.querySelector('[role="dialog"]'))) w.changes += 1;
    }).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(() => { w.jumps += 1; }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  });
const seen = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { sheet: Element; changes: number; jumps: number };
    return { same: document.querySelector('[role="dialog"]') === w.sheet, sheets: document.querySelectorAll('[role="dialog"]').length, changes: w.changes, jumps: w.jumps };
  });
const STILL = { same: true, sheets: 1, changes: 0, jumps: 0 };

test('one sheet from the choice to the pay step, while updates keep arriving', async ({ page }) => {
  const server = await openBooking(page);
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('switch').check();
  const pct = sheet.getByRole('textbox');
  await pct.fill('30');
  await watch(page);

  const before = server.count('get_booking_plan');
  for (let i = 0; i < 4; i += 1) {
    server.push('bookings', 'UPDATE', { id: BOOKING, state_version: 100 + i });
    server.push('booking_events', 'INSERT', { id: `e${i}` });
    await sheet.getByText('Breakdown').click();
    await sheet.getByRole('heading', { name: 'Check your payment' }).click();
    await page.waitForTimeout(150);
  }
  await expect.poll(() => server.count('get_booking_plan')).toBeGreaterThan(before);
  // The number box keeps the keyboard while updates arrive.
  await pct.focus();
  server.push('bookings', 'UPDATE', { id: BOOKING, state_version: 200 });
  await page.waitForTimeout(300);
  await expect(pct).toBeFocused();
  await expect(pct).toHaveValue('30');
  expect(await seen(page)).toEqual(STILL);

  // Two taps in the same moment.
  await expect(sheet.getByRole('button', { name: 'Continue to invoice' })).toBeEnabled();
  await sheet.getByRole('button', { name: 'Continue to invoice' }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await expect(page.getByRole('dialog', { name: 'Your invoice' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to invoice' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: /^Pay ₦102,953/ })).toBeVisible();
  expect(server.count('buyer_choose_split')).toBe(1);
  expect(server.count('create_booking_payment')).toBe(1);
  expect(server.calls.find((c) => c.name === 'buyer_choose_split')?.args.p_start_pct).toBe(30);
  expect(await seen(page)).toEqual(STILL);

  // Back keeps the choice.
  await sheet.getByRole('button', { name: 'Back' }).click();
  await expect(pct).toHaveValue('30');
  await sheet.getByRole('button', { name: 'Continue to invoice' }).click();
  expect(await seen(page)).toEqual(STILL);

  // Paying asks once.
  await sheet.getByRole('button', { name: /^Pay ₦/ }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await page.waitForURL('**/offline/');
  expect(server.count('initiate-payment')).toBe(1);
});

test('only the X, a swipe on the top bar or a tap behind closes it, and a choice is asked about first', async ({ page }) => {
  await openBooking(page);
  const sheet = page.getByRole('dialog');
  const ask = page.getByRole('alertdialog', { name: 'Leave without paying?' });
  const swipe = (selector: string) =>
    page.locator(selector).first().evaluate((node) => {
      const touch = (y: number) => new Touch({ identifier: 1, target: node, clientX: 100, clientY: y });
      node.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(100)], changedTouches: [touch(100)] }));
      node.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch(320)] }));
    });

  // A finger moving down over the page inside is a scroll.
  await swipe('[role="dialog"] h3');
  await expect(sheet).toBeVisible();
  // A press that starts inside and ends behind it is not a tap behind it.
  const box = (await sheet.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, 10);
  await page.mouse.up();
  await expect(sheet).toBeVisible();
  // The page behind does not scroll.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toContain('hidden');

  // Nothing chosen: it closes at once.
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: /^Pay/ }).first().click();

  await sheet.getByRole('switch').check();
  for (const close of [
    () => sheet.getByRole('button', { name: 'Close', exact: true }).click(),
    () => swipe('[role="dialog"] h2'),
    () => page.mouse.click(box.x + 60, 10),
  ]) {
    await close();
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Stay here' }).click();
    await expect(ask).toHaveCount(0);
    await expect(sheet.getByRole('switch')).toBeChecked();
  }
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await ask.getByRole('button', { name: 'Leave' }).click();
  await expect(sheet).toHaveCount(0);
});
