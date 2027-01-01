'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_WEEKLY_HOURS,
  type OnboardingStepId,
  type RateCard,
  type ServiceRateCard,
  type VendorBooking,
  type VendorDashboardStats,
  type VendorDocument,
  type VendorDocumentKind,
  type VendorLead,
  type VendorLeadStatus,
  type VendorProfileDraft,
} from './types';
import { DEFAULT_PRESENCE_RULES, leadsUnlocked, type PresenceRules } from '@askalert/db';
import { useAuth } from '../auth/auth-provider';
import { authClient } from '../auth/supabase-auth';
import { webSupabaseEnabled } from '../supabase-browser';
import {
  fetchRemoteVendorDashboardStats,
  listRemoteVendorBookings,
  listRemoteVendorLeads,
} from './vendor-quotes-remote';
import { resolveLead } from './vendor-desk';
import { leadsToAnswer, mergeLead } from './vendor-work';
import { submitForReview } from './status';
import { normalizePersistedDraft } from './migrate-draft';
import { prepareVendorDocument } from './document-prep';
import {
  deleteRemoteDocument,
  listRemoteDocuments,
  uploadRemoteDocument,
} from './vendor-documents-remote';
import {
  applyVendorFeedback,
  hasDraftContent,
  loadIdentityCheckOn,
  loadPresenceRules,
  loadRemoteVendor,
  loadVendorFeedback,
  rowToDraft,
  saveRemoteVendor,
  submitRemoteVendor,
  type IdentityMemo,
} from './vendor-remote';
import { browserSafeDraft } from '../privacy/browser-safe';
import { serviceRateCardKey } from './vendor-catalog';
import { claimInvite } from './vendor-invite';

const STORAGE_KEY = 'askalert.vendor.v2';
const LEGACY_STORAGE_KEY = 'askalert.vendor.v1';
/** Demo desk only (Supabase off). No personal data — sample leads/bookings for local UI. */
const DEMO_DESK_KEY = 'askalert.vendor.demo.desk.v1';
const AUTOSAVE_DELAY_MS = 800;
/** How often to check for a decision while the page is open. It also checks when the tab comes back. */
const FEEDBACK_POLL_MS = 60_000;
/** Refresh leads/bookings/stats while the vendor desk is open. */
const DESK_REFRESH_MS = 45_000;

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export type AddDocumentOptions = {
  expiresAt?: string | null;
  /** A licence belongs to one service ("category/service") and one required document. */
  serviceRef?: string | null;
  requirementKey?: string | null;
  /** A live face is taken during onboarding or before an inspection visit. */
  capturePurpose?: 'onboarding' | 'inspection' | null;
  /** The challenge the vendor answered on camera. */
  challenge?: string | null;
};

type PersistedDraftOnly = {
  draft: VendorProfileDraft;
};

type ListState = 'loading' | 'ready' | 'failed';

type VendorStore = {
  ready: boolean;
  draft: VendorProfileDraft;
  leads: VendorLead[];
  bookings: VendorBooking[];
  dashboardStats: VendorDashboardStats | null;
  deskLoading: boolean;
  deskError: string | null;
  /** The first load of each list. Once a list has been shown, a failed refresh keeps it. */
  leadsState: ListState;
  bookingsState: ListState;
  /** Where the profile is saved. Browser-only when Supabase is not configured. */
  saveState: SaveState;
  saveError: string | null;
  updateDraft: (patch: Partial<VendorProfileDraft>) => void;
  setStep: (step: OnboardingStepId) => void;
  /** Save now instead of waiting for the short delay. Call when the vendor taps Next. */
  requestSave: () => void;
  /** Change something and save it at once. True only when it was saved. */
  saveNow: (patch: Partial<VendorProfileDraft>) => Promise<boolean>;
  retrySave: () => void;
  /** Check, shrink and upload one file. The file goes to the private bucket when signed in. */
  addDocument: (
    kind: VendorDocumentKind,
    file: File,
    options?: AddDocumentOptions,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  removeDocument: (documentId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  upsertRateCard: (card: RateCard) => void;
  upsertServiceRateCard: (card: ServiceRateCard) => void;
  setServiceRateCardStatus: (
    categorySlug: string,
    serviceSlug: string,
    status: ServiceRateCard['status'],
  ) => void;
  setLeadStatus: (leadId: string, status: VendorLeadStatus, chatId?: string) => void;
  upsertLead: (lead: VendorLead) => void;
  refreshDesk: () => Promise<void>;
  submitOnboarding: () => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Show the face check result the server just saved. Never saved back by the app. */
  setIdentityCheckStatus: (status: string) => void;
  isOnboardingComplete: boolean;
  openLeads: number;
  /** True only in labelled local demo mode (Supabase off). */
  usingMockFallback: boolean;
  /** Live vendor_profiles.id when Supabase is on. */
  profileId: string | null;
  /** Admin switches for presence checks. The server runs the same rules at submit. */
  presenceRules: PresenceRules;
};

const VendorStoreContext = createContext<VendorStore | null>(null);

function emptyDraft(): VendorProfileDraft {
  const now = new Date().toISOString();
  return {
    entityType: 'individual',
    displayName: '',
    legalName: '',
    dateOfBirth: '',
    address: '',
    businessName: '',
    businessAddress: '',
    businessDescription: '',
    rcOrBnNumber: '',
    guarantorName: '',
    guarantorRelationship: '',
    guarantorPhone: '',
    guarantorPhoneLast4: '',
    ninOrBvn: '',
    idKind: 'nin',
    idLast4: '',
    categorySlugs: [],
    typeSlugsByCategory: {},
    serviceSlugsByCategory: {},
    serviceRateCards: [],
    areaSlugs: [],
    rateCards: [],
    weeklyHours: DEFAULT_WEEKLY_HOURS,
    blackoutDates: [],
    documents: [],
    payout: { bankName: '', accountName: '', accountNumber: '' },
    status: 'draft',
    verificationTiers: ['phone'],
    currentStep: 'who',
    submittedAt: null,
    identityCheckStatus: 'self_declared',
    reviewReason: null,
    reviewItems: [],
    updatedAt: now,
  };
}

function readPersistedDraft(): VendorProfileDraft | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const rawV2 = window.localStorage.getItem(STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as PersistedDraftOnly & {
        leads?: unknown;
        bookings?: unknown;
      };
      if (parsed?.draft) {
        const draft = normalizePersistedDraft(parsed.draft);
        // Rewrites a copy saved by an earlier version, which held personal details.
        writePersistedDraft(draft);
        return draft;
      }
    }

    const rawV1 = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (rawV1) {
      const parsed = JSON.parse(rawV1) as PersistedDraftOnly;
      if (parsed?.draft) {
        const draft = normalizePersistedDraft(parsed.draft);
        writePersistedDraft(draft);
        removeLegacyDraft();
        return draft;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Profile draft only. Leads and bookings never go into browser storage. */
function writePersistedDraft(draft: VendorProfileDraft) {
  if (typeof window === 'undefined') {
    return;
  }
  const safe: PersistedDraftOnly = {
    draft: browserSafeDraft(draft),
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
}

function removeLegacyDraft() {
  if (typeof window === 'undefined') {
    return;
  }
  window.localStorage.removeItem(LEGACY_STORAGE_KEY);
}

function clearLeadsFromStorage() {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.removeItem(DEMO_DESK_KEY);
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if ('leads' in parsed || 'bookings' in parsed) {
      writePersistedDraft(
        parsed.draft
          ? normalizePersistedDraft(parsed.draft as VendorProfileDraft)
          : emptyDraft(),
      );
    }
  } catch {
    // Ignore corrupt storage.
  }
}

function readDemoDesk(): { leads: VendorLead[]; bookings: VendorBooking[] } | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(DEMO_DESK_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as { leads?: VendorLead[]; bookings?: VendorBooking[] };
    if (!Array.isArray(parsed.leads)) {
      return null;
    }
    return { leads: parsed.leads, bookings: parsed.bookings ?? [] };
  } catch {
    return null;
  }
}

function writeDemoDesk(leads: VendorLead[], bookings: VendorBooking[]) {
  if (typeof window === 'undefined') {
    return;
  }
  window.sessionStorage.setItem(DEMO_DESK_KEY, JSON.stringify({ leads, bookings }));
}

export function VendorStoreProvider({ children }: { children: ReactNode }) {
  const { user, ready: authReady } = useAuth();
  const client = authClient();
  const userId = user?.id ?? null;
  const supabaseOn = webSupabaseEnabled();
  const remoteActive = Boolean(supabaseOn && client && userId);

  const [localReady, setLocalReady] = useState(false);
  const [remoteLoaded, setRemoteLoaded] = useState(false);
  const [localCleared, setLocalCleared] = useState(false);
  const [draft, setDraft] = useState<VendorProfileDraft>(emptyDraft);
  const [leads, setLeads] = useState<VendorLead[]>([]);
  const [bookings, setBookings] = useState<VendorBooking[]>([]);
  const [dashboardStats, setDashboardStats] = useState<VendorDashboardStats | null>(null);
  const [deskLoading, setDeskLoading] = useState(false);
  const [deskError, setDeskError] = useState<string | null>(null);
  const [leadsState, setLeadsState] = useState<ListState>('loading');
  const [bookingsState, setBookingsState] = useState<ListState>('loading');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveTick, setSaveTick] = useState(0);
  const [presenceRules, setPresenceRules] = useState<PresenceRules>(DEFAULT_PRESENCE_RULES);
  const [usingMockFallback, setUsingMockFallback] = useState(false);
  const [profileId, setProfileId] = useState<string | null>(null);

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const savedStamp = useRef<string | null>(null);
  const identityMemo = useRef<IdentityMemo>({ sent: '', guarantorSent: '' });
  const flushNext = useRef(false);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const localDraftRef = useRef<VendorProfileDraft | null>(null);
  const profileIdRef = useRef<string | null>(null);

  // Browser draft only. Never seed marketplace leads when Supabase is configured.
  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      const savedDraft = readPersistedDraft();
      if (savedDraft) {
        localDraftRef.current = savedDraft;
        setDraft(savedDraft);
      }

      if (supabaseOn) {
        clearLeadsFromStorage();
        setLeads([]);
        setBookings([]);
        setUsingMockFallback(false);
      } else {
        const demo = await import('./vendor-demo-mode');
        if (cancelled) {
          return;
        }
        const savedDemo = readDemoDesk();
        const demoLeads = savedDemo?.leads?.length ? savedDemo.leads : demo.DEMO_VENDOR_LEADS;
        const demoBookings = savedDemo?.bookings ?? demo.DEMO_VENDOR_BOOKINGS;
        setLeads(demoLeads);
        setBookings(demoBookings);
        setUsingMockFallback(true);
        setLeadsState('ready');
        setBookingsState('ready');
        setDashboardStats({
          quotesSent: demoLeads.filter((row) => row.status === 'quoted' || row.activeQuote).length,
          bookings: demoBookings.length,
          responseRate: 0,
          acceptanceRate: 0,
        });
      }
      setLocalReady(true);
    };
    void boot();
    return () => {
      cancelled = true;
    };
  }, [supabaseOn]);

  // Load the saved profile from the database. A vendor resumes the same draft on any device.
  useEffect(() => {
    if (!localReady || !authReady) {
      return;
    }
    if (!supabaseOn || !client || !userId) {
      setRemoteLoaded(true);
      return;
    }

    let cancelled = false;
    void loadRemoteVendor(client, userId).then(async (result) => {
      if (cancelled) {
        return;
      }
      if (!result.ok) {
        setSaveState('error');
        setSaveError(result.error);
        setRemoteLoaded(true);
        return;
      }
      if (result.row) {
        const row = result.row;
        profileIdRef.current = row.id;
        setProfileId(row.id);
        const documents = await listRemoteDocuments(client, row.id);
        if (cancelled) {
          return;
        }
        const base: VendorProfileDraft = { ...emptyDraft(), documents };
        setDraft(rowToDraft(row, result.payout, base));
        savedStamp.current = row.updated_at;
        setLocalCleared(true);
      } else if (localDraftRef.current && hasDraftContent(localDraftRef.current)) {
        // One-time move of a browser draft. Account numbers and local files are not moved.
        const moved: VendorProfileDraft = {
          ...normalizePersistedDraft(localDraftRef.current),
          documents: [],
          payout: { ...localDraftRef.current.payout, accountNumber: '' },
          status: 'draft',
          updatedAt: new Date().toISOString(),
        };
        setDraft(moved);
      }
      setRemoteLoaded(true);
    });

    return () => {
      cancelled = true;
    };
  }, [authReady, client, localReady, supabaseOn, userId]);

  const refreshDesk = useCallback(async () => {
    if (!supabaseOn || !client || !userId) {
      return;
    }
    if (!leadsUnlocked(draftRef.current.status)) {
      setLeads([]);
      setBookings([]);
      setDashboardStats(null);
      setDeskError(null);
      setLeadsState('ready');
      setBookingsState('ready');
      return;
    }
    setDeskLoading(true);
    setLeadsState((s) => (s === 'failed' ? 'loading' : s));
    setBookingsState((s) => (s === 'failed' ? 'loading' : s));
    const [leadResult, bookingResult, statsResult] = await Promise.all([
      listRemoteVendorLeads(client),
      listRemoteVendorBookings(client),
      fetchRemoteVendorDashboardStats(client),
    ]);
    if (leadResult.ok) {
      setLeads((current) => {
        const before = new Map(current.map((lead) => [lead.id, lead]));
        return leadResult.leads.map((lead) => mergeLead(before.get(lead.id), lead));
      });
    }
    setLeadsState((s) => (leadResult.ok || s === 'ready' ? 'ready' : 'failed'));
    if (bookingResult.ok) {
      setBookings(bookingResult.bookings);
    }
    setBookingsState((s) => (bookingResult.ok || s === 'ready' ? 'ready' : 'failed'));
    if (statsResult.ok) {
      setDashboardStats(statsResult.stats);
    }
    const firstError =
      (!leadResult.ok && leadResult.error) ||
      (!bookingResult.ok && bookingResult.error) ||
      (!statsResult.ok && statsResult.error) ||
      null;
    setDeskError(firstError);
    setDeskLoading(false);
  }, [client, supabaseOn, userId]);

  useEffect(() => {
    if (!remoteLoaded || !remoteActive) {
      return;
    }
    void refreshDesk();
  }, [remoteLoaded, remoteActive, draft.status, refreshDesk]);

  useEffect(() => {
    if (!remoteActive || !leadsUnlocked(draft.status)) {
      return;
    }
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void refreshDesk();
      }
    };
    const timer = window.setInterval(tick, DESK_REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', tick);
    };
  }, [remoteActive, draft.status, refreshDesk]);

  const ready = localReady && authReady && remoteLoaded;

  // The admin switches for presence checks and for the identity check.
  useEffect(() => {
    if (!client || !userId || !supabaseOn) {
      return;
    }
    let cancelled = false;
    void Promise.all([loadPresenceRules(client), loadIdentityCheckOn(client)]).then(
      ([rules, identityCheckOn]) => {
        if (!cancelled) {
          setPresenceRules({ ...rules, identityCheckOn });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, supabaseOn, userId]);

  // Browser copy of the draft only. Live leads/bookings never go in localStorage.
  useEffect(() => {
    if (!ready) {
      return;
    }
    if (remoteActive) {
      writePersistedDraft(localCleared ? emptyDraft() : (localDraftRef.current ?? emptyDraft()));
      if (localCleared) {
        removeLegacyDraft();
      }
      return;
    }
    if (!supabaseOn) {
      writePersistedDraft(draft);
      writeDemoDesk(leads, bookings);
      setDashboardStats({
        quotesSent: leads.filter((row) => row.status === 'quoted' || row.activeQuote).length,
        bookings: bookings.length,
        responseRate: 0,
        acceptanceRate: 0,
      });
    }
  }, [ready, remoteActive, localCleared, draft, supabaseOn, leads, bookings]);

  useEffect(() => {
    if (!ready || !client || !userId || !supabaseOn) {
      return;
    }
    const check = () => {
      if (document.visibilityState !== 'visible' || draftRef.current.status === 'draft') {
        return;
      }
      void loadVendorFeedback(client, userId).then((feedback) => {
        if (feedback) {
          setDraft((current) => applyVendorFeedback(current, feedback));
        }
      });
    };
    const timer = window.setInterval(check, FEEDBACK_POLL_MS);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [ready, client, userId, supabaseOn]);

  const runSave = useCallback((): Promise<boolean> => {
    const task = async (): Promise<boolean> => {
      if (!client || !userId) {
        return true;
      }
      const snapshot = draftRef.current;
      if (!hasDraftContent(snapshot)) {
        return true;
      }
      setSaveState('saving');
      const result = await saveRemoteVendor(client, userId, snapshot, identityMemo.current);
      if (!result.ok) {
        setSaveState('error');
        setSaveError(result.error);
        return false;
      }
      savedStamp.current = snapshot.updatedAt;
      profileIdRef.current = result.profileId;
      setProfileId(result.profileId);
      void claimInvite(client as unknown as Parameters<typeof claimInvite>[0]);
      setSaveError(null);
      setSaveState('saved');
      setLocalCleared(true);
      const last4 = result.idLast4;
      if (last4) {
        setDraft((current) => (current.idLast4 === last4 ? current : { ...current, idLast4: last4 }));
      }
      const guarantorLast4 = result.guarantorLast4;
      if (guarantorLast4) {
        setDraft((current) =>
          current.guarantorPhoneLast4 === guarantorLast4
            ? current
            : { ...current, guarantorPhoneLast4: guarantorLast4 },
        );
      }
      setSaveTick((tick) => tick + 1);
      return true;
    };
    const next = saveQueue.current.then(task, task);
    saveQueue.current = next;
    return next;
  }, [client, userId]);

  useEffect(() => {
    if (!ready || !remoteActive) {
      return;
    }
    if (savedStamp.current === draft.updatedAt || !hasDraftContent(draft)) {
      flushNext.current = false;
      return;
    }
    const delay = flushNext.current ? 0 : AUTOSAVE_DELAY_MS;
    flushNext.current = false;
    const timer = window.setTimeout(() => {
      void runSave();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [ready, remoteActive, draft, saveTick, runSave]);

  const touch = useCallback((patch: (current: VendorProfileDraft) => VendorProfileDraft) => {
    setDraft((current) => ({ ...patch(current), updatedAt: new Date().toISOString() }));
  }, []);

  const updateDraft = useCallback(
    (patch: Partial<VendorProfileDraft>) => touch((current) => ({ ...current, ...patch })),
    [touch],
  );

  const setStep = useCallback(
    (step: OnboardingStepId) => touch((current) => ({ ...current, currentStep: step })),
    [touch],
  );

  const requestSave = useCallback(() => {
    flushNext.current = true;
    setSaveTick((tick) => tick + 1);
  }, []);

  const saveNow = useCallback(
    (patch: Partial<VendorProfileDraft>): Promise<boolean> => {
      const next = { ...draftRef.current, ...patch, updatedAt: new Date().toISOString() };
      // The save reads this copy, which a render would only bring up to date later.
      draftRef.current = next;
      setDraft(next);
      return runSave();
    },
    [runSave],
  );

  const retrySave = useCallback(() => {
    void runSave();
  }, [runSave]);

  const addDocument = useCallback(
    async (
      kind: VendorDocumentKind,
      file: File,
      options?: AddDocumentOptions,
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      const prepared = await prepareVendorDocument(file);
      if (!prepared.ok) {
        return prepared;
      }
      const expiresAt = options?.expiresAt ?? null;

      if (client && userId) {
        if (!profileIdRef.current) {
          await runSave();
        }
        const vendorProfileId = profileIdRef.current;
        if (!vendorProfileId) {
          return { ok: false, error: 'Save your details first, then upload.' };
        }
        const uploaded = await uploadRemoteDocument(client, {
          userId,
          vendorProfileId,
          kind,
          prepared: prepared.prepared,
          expiresAt,
          serviceRef: options?.serviceRef ?? null,
          requirementKey: options?.requirementKey ?? null,
          capturePurpose: options?.capturePurpose ?? null,
          challenge: options?.challenge ?? null,
        });
        if (!uploaded.ok) {
          return uploaded;
        }
        setDraft((current) => ({
          ...current,
          documents: [...current.documents, uploaded.document],
        }));
        return { ok: true };
      }

      const local: VendorDocument = {
        id: crypto.randomUUID(),
        kind,
        fileName: prepared.prepared.fileName,
        mime: prepared.prepared.mime,
        bytes: prepared.prepared.bytes,
        path: URL.createObjectURL(prepared.prepared.blob),
        ownerUserId: 'local-vendor',
        scanned: false,
        status: 'scan_not_configured',
        expiresAt,
        createdAt: new Date().toISOString(),
        serviceRef: options?.serviceRef ?? null,
        requirementKey: options?.requirementKey ?? null,
        capturePurpose: options?.capturePurpose ?? null,
      };
      touch((current) => ({ ...current, documents: [...current.documents, local] }));
      return { ok: true };
    },
    [client, runSave, touch, userId],
  );

  const removeDocument = useCallback(
    async (documentId: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      const found = draftRef.current.documents.find((doc) => doc.id === documentId);
      if (!found) {
        return { ok: true };
      }
      if (client && userId) {
        const result = await deleteRemoteDocument(client, found);
        if (!result.ok) {
          return result;
        }
        setDraft((current) => ({
          ...current,
          documents: current.documents.filter((doc) => doc.id !== documentId),
        }));
        return { ok: true };
      }
      if (found.path.startsWith('blob:')) {
        URL.revokeObjectURL(found.path);
      }
      touch((current) => ({
        ...current,
        documents: current.documents.filter((doc) => doc.id !== documentId),
      }));
      return { ok: true };
    },
    [client, touch, userId],
  );

  const upsertRateCard = useCallback(
    (card: RateCard) =>
      touch((current) => {
        const legacy = current.rateCards ?? [];
        const rest = legacy.filter((item) => item.categorySlug !== card.categorySlug);
        return { ...current, rateCards: [...rest, card] };
      }),
    [touch],
  );

  const upsertServiceRateCard = useCallback(
    (card: ServiceRateCard) =>
      touch((current) => {
        const key = serviceRateCardKey(card.categorySlug, card.serviceSlug);
        const rest = current.serviceRateCards.filter(
          (item) => serviceRateCardKey(item.categorySlug, item.serviceSlug) !== key,
        );
        return {
          ...current,
          serviceRateCards: [...rest, { ...card, updatedAt: new Date().toISOString() }],
        };
      }),
    [touch],
  );

  const setServiceRateCardStatus = useCallback(
    (categorySlug: string, serviceSlug: string, status: ServiceRateCard['status']) => {
      touch((current) => {
        const key = serviceRateCardKey(categorySlug, serviceSlug);
        const found = current.serviceRateCards.find(
          (item) => serviceRateCardKey(item.categorySlug, item.serviceSlug) === key,
        );
        if (!found) {
          return current;
        }
        return {
          ...current,
          serviceRateCards: current.serviceRateCards.map((item) =>
            serviceRateCardKey(item.categorySlug, item.serviceSlug) === key
              ? { ...item, status, updatedAt: new Date().toISOString() }
              : item,
          ),
        };
      });
    },
    [touch],
  );

  const setLeadStatus = useCallback(
    (leadId: string, status: VendorLeadStatus, chatId?: string) => {
      setLeads((current) =>
        current.map((lead) =>
          lead.id === leadId
            ? {
                ...lead,
                status,
                chatId: chatId ?? lead.chatId,
                unread: false,
                updatedAt: new Date().toISOString(),
              }
            : lead,
        ),
      );
    },
    [],
  );

  const upsertLead = useCallback((lead: VendorLead) => {
    setLeads((current) => {
      const index = current.findIndex((row) => row.id === lead.id);
      if (index < 0) {
        return [lead, ...current];
      }
      const next = [...current];
      next[index] = lead;
      return next;
    });
  }, []);

  const submitOnboarding = useCallback(async () => {
    const result = submitForReview(draftRef.current.status);
    if (!result.ok) {
      return result;
    }
    if (client && userId) {
      const saved = await runSave();
      if (!saved) {
        return { ok: false as const, error: 'Could not save your profile. Retry, then submit.' };
      }
      const submitted = await submitRemoteVendor(client);
      if (!submitted.ok) {
        return submitted;
      }
    }
    const stamp = new Date().toISOString();
    setDraft((current) => ({
      ...current,
      status: result.status,
      reviewReason: null,
      reviewItems: [],
      submittedAt: stamp,
      updatedAt: stamp,
      currentStep: 'review',
    }));
    if (client && userId) {
      savedStamp.current = stamp;
    }
    return { ok: true as const };
  }, [client, runSave, userId]);

  const setIdentityCheckStatus = useCallback((status: string) => {
    setDraft((current) =>
      current.identityCheckStatus === status ? current : { ...current, identityCheckStatus: status },
    );
  }, []);

  const isOnboardingComplete =
    draft.status === 'pending_review' ||
    draft.status === 'approved' ||
    draft.status === 'suspended';

  const deskLeads = useMemo(() => {
    const now = Date.now();
    return leads.map((lead) => resolveLead(lead, bookings, now));
  }, [leads, bookings]);

  const deskBookings = useMemo(() => {
    const areas = new Map(leads.map((lead) => [lead.requestId, lead.area]));
    return bookings.map((booking) => ({ ...booking, area: booking.area ?? areas.get(booking.leadId) ?? null }));
  }, [leads, bookings]);

  // The same number as the Open tab, so a lead that has ended is not counted.
  const openLeads = useMemo(() => leadsToAnswer(deskLeads).length, [deskLeads]);

  const value = useMemo(
    () => ({
      ready,
      draft,
      leads: deskLeads,
      bookings: deskBookings,
      leadsState,
      bookingsState,
      dashboardStats,
      deskLoading,
      deskError,
      saveState,
      saveError,
      updateDraft,
      setStep,
      requestSave,
      saveNow,
      retrySave,
      addDocument,
      removeDocument,
      upsertRateCard,
      upsertServiceRateCard,
      setServiceRateCardStatus,
      setLeadStatus,
      upsertLead,
      refreshDesk,
      submitOnboarding,
      setIdentityCheckStatus,
      isOnboardingComplete,
      openLeads,
      usingMockFallback,
      profileId,
      presenceRules,
    }),
    [
      ready,
      draft,
      deskLeads,
      deskBookings,
      leadsState,
      bookingsState,
      dashboardStats,
      deskLoading,
      deskError,
      saveState,
      saveError,
      updateDraft,
      setStep,
      requestSave,
      saveNow,
      retrySave,
      addDocument,
      removeDocument,
      upsertRateCard,
      upsertServiceRateCard,
      setServiceRateCardStatus,
      setLeadStatus,
      upsertLead,
      refreshDesk,
      submitOnboarding,
      setIdentityCheckStatus,
      isOnboardingComplete,
      openLeads,
      usingMockFallback,
      profileId,
      presenceRules,
    ],
  );

  return <VendorStoreContext.Provider value={value}>{children}</VendorStoreContext.Provider>;
}

export function useVendorStore() {
  const ctx = useContext(VendorStoreContext);
  if (!ctx) {
    throw new Error('useVendorStore must be used inside VendorStoreProvider');
  }
  return ctx;
}
