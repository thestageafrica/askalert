/**
 * Local demo fixtures used only when Supabase is OFF.
 * Never imported into the live vendor path when Supabase is configured.
 */
import type { VendorBooking, VendorLead } from './types';

export const DEMO_VENDOR_LEADS: VendorLead[] = [
  {
    id: 'demo_lead_shortlet_1',
    categorySlug: 'shortlets',
    categoryName: 'Shortlets',
    title: '2-bedroom weekend stay · Lekki Phase 1',
    area: 'Lekki Phase 1',
    budgetMinor: 180_000_00,
    budgetMinMinor: 150_000_00,
    budgetMaxMinor: 180_000_00,
    summary: 'Fri–Sun, 3 guests, Wi-Fi and generator preferred.',
    status: 'new',
    createdAt: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 20).toISOString(),
    unread: true,
    buyerAlias: 'Buyer A',
    photos: [],
    transcript: null,
    deadline: new Date(Date.now() + 1000 * 60 * 60 * 48).toISOString(),
  },
  {
    id: 'demo_lead_events_1',
    categorySlug: 'events',
    categoryName: 'Events',
    title: 'Birthday dinner for 40 · Victoria Island',
    area: 'Victoria Island',
    budgetMinor: 450_000_00,
    budgetMinMinor: 400_000_00,
    budgetMaxMinor: 450_000_00,
    summary: 'Saturday evening. Needs catering quote and décor options.',
    status: 'new',
    createdAt: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 12).toISOString(),
    unread: true,
    buyerAlias: 'Buyer B',
    photos: [],
    transcript: null,
    deadline: null,
  },
  {
    id: 'demo_lead_home_1',
    categorySlug: 'home-care',
    categoryName: 'Home care',
    title: 'Deep clean · Ikoyi apartment',
    area: 'Ikoyi',
    budgetMinor: 45_000_00,
    budgetMinMinor: 35_000_00,
    budgetMaxMinor: 45_000_00,
    summary: '3-bed flat, tomorrow morning if possible.',
    status: 'questioned',
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 5).toISOString(),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 8).toISOString(),
    unread: false,
    chatId: 'chat_vendor_home_1',
    buyerAlias: 'Buyer C',
    photos: [],
    transcript: 'Buyer asked about cleaning products.',
    deadline: new Date(Date.now() + 1000 * 60 * 60 * 18).toISOString(),
  },
];

export const DEMO_VENDOR_BOOKINGS: VendorBooking[] = [];
