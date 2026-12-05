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
  type VendorDocument,
  type VendorDocumentKind,
  type VendorLead,
  type VendorLeadStatus,
  type VendorProfileDraft,
} from './types';
import { DEFAULT_PRESENCE_RULES, leadsUnlocked, type PresenceRules } from '@askalert/db';
import { useAuth } from '../auth/auth-provider';
import { authClient } from '../auth/supabase-auth';
import { SEED_VENDOR_BOOKINGS, SEED_VENDOR_LEADS } from './mock-leads';
import {
  listRemoteVendorBookings,
  listRemoteVendorLeads,
} from './vendor-quotes-remote';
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
import { serviceRateCardKey } from './vendor-catalog';

const STORAGE_KEY = 'askalert.vendor.v2';
const LEGACY_STORAGE_KEY = 'askalert.vendor.v1';
const AUTOSAVE_DELAY_MS = 800;
/** How often to check for a decision while the page is open. It also checks when the tab comes back. */
const FEEDBACK_POLL_MS = 60_000;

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

type Persisted = {
  draft: VendorProfileDraft;
  leads: VendorLead[];
  bookings: VendorBooking[];
};

type VendorStore = {
  ready: boolean;
  draft: VendorProfileDraft;
  leads: VendorLead[];
  bookings: VendorBooking[];
  /** Where the profile is saved. Browser-only when Supabase is not configured. */
  saveState: SaveState;
  saveError: string | null;
  updateDraft: (patch: Partial<VendorProfileDraft>) => void;
  setStep: (step: OnboardingStepId) => void;
  /** Save now instead of waiting for the short delay. Call when the vendor taps Next. */
  requestSave: () => void;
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
  submitOnboarding: () => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Show the face check result the server just saved. Never saved back by the app. */
  setIdentityCheckStatus: (status: string) => void;
  isOnboardingComplete: boolean;
  openLeads: number;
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

function readPersisted(): Persisted | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const rawV2 = window.localStorage.getItem(STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Persisted;
      if (parsed?.draft) {
        return {
          ...parsed,
          draft: normalizePersistedDraft(parsed.draft),
        };
      }
    }

    const rawV1 = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (rawV1) {
      const parsed = JSON.parse(rawV1) as Persisted;
      if (parsed?.draft) {
        const migrated: Persisted = {
          leads: parsed.leads,
          bookings: parsed.bookings,
          draft: normalizePersistedDraft(parsed.draft),
        };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
        return migrated;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Identity numbers and phone numbers never go into browser storage. */
function writePersisted(value: Persisted) {
  if (typeof window === 'undefined') {
    return;
  }
  const safe: Persisted = {
    ...value,
    draft: { ...value.draft, ninOrBvn: '', guarantorPhone: '' },
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
}

function removeLegacyDraft() {
  if (typeof window === 'undefined') {
    return;
  }
  window.localStorage.removeItem(LEGACY_STORAGE_KEY);
}

export function VendorStoreProvider({ children }: { children: ReactNode }) {
  const { user, ready: authReady } = useAuth();
  const client = authClient();
  const userId = user?.id ?? null;
  const remoteActive = Boolean(client && userId);

  const [localReady, setLocalReady] = useState(false);
  const [remoteLoaded, setRemoteLoaded] = useState(false);
  const [localCleared, setLocalCleared] = useState(false);
  const [draft, setDraft] = useState<VendorProfileDraft>(emptyDraft);
  const [leads, setLeads] = useState<VendorLead[]>([]);
  const [bookings, setBookings] = useState<VendorBooking[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveTick, setSaveTick] = useState(0);
  const [presenceRules, setPresenceRules] = useState<PresenceRules>(DEFAULT_PRESENCE_RULES);

  const draftRef = useRef(draft);
  draftRef.current = draft;
  const savedStamp = useRef<string | null>(null);
  const identityMemo = useRef<IdentityMemo>({ sent: '', guarantorSent: '' });
  const flushNext = useRef(false);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const localDraftRef = useRef<VendorProfileDraft | null>(null);
  const profileIdRef = useRef<string | null>(null);

  // Read the browser copy once. It feeds the one-time move to the database.
  useEffect(() => {
    const saved = readPersisted();
    if (saved?.draft) {
      localDraftRef.current = saved.draft;
      setDraft(normalizePersistedDraft(saved.draft));
      if (!saved.leads?.length && !saved.bookings?.length) {
        setLeads(SEED_VENDOR_LEADS);
        setBookings(SEED_VENDOR_BOOKINGS);
      } else {
        setLeads(saved.leads ?? SEED_VENDOR_LEADS);
        setBookings(saved.bookings ?? SEED_VENDOR_BOOKINGS);
      }
    }
    setLocalReady(true);
  }, []);

  // Load the saved profile from the database. A vendor resumes the same draft on any device.
  useEffect(() => {
    if (!localReady || !authReady) {
      return;
    }
    if (!client || !userId) {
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
  }, [authReady, client, localReady, userId]);

  useEffect(() => {
    if (!remoteLoaded || !client || !userId) {
      return;
    }
    if (!leadsUnlocked(draftRef.current.status)) {
      return;
    }
    let cancelled = false;
    void Promise.all([listRemoteVendorLeads(client), listRemoteVendorBookings(client)]).then(
      ([leadResult, bookingResult]) => {
        if (cancelled) {
          return;
        }
        if (leadResult.ok) {
          setLeads(leadResult.leads);
        }
        if (bookingResult.ok) {
          setBookings(bookingResult.bookings);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [remoteLoaded, client, userId, draft.status]);

  const ready = localReady && authReady && remoteLoaded;

  // The admin switches for presence checks and for the identity check.
  // If they cannot be read, the seeded presence switches apply and the identity check counts as off.
  useEffect(() => {
    if (!client || !userId) {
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
  }, [client, userId]);

  // Browser copy. Personal details stay out of it once the database holds the profile.
  useEffect(() => {
    if (!ready) {
      return;
    }
    if (remoteActive) {
      writePersisted({
        draft: localCleared ? emptyDraft() : (localDraftRef.current ?? emptyDraft()),
        leads,
        bookings,
      });
      if (localCleared) {
        removeLegacyDraft();
      }
      return;
    }
    writePersisted({ draft, leads, bookings });
  }, [ready, remoteActive, localCleared, draft, leads, bookings]);

  // The admin decides on their own time. Look for a new decision while the page is open and
  // whenever the vendor comes back to the tab. Only the decision fields change. Nothing the
  // vendor typed is touched, and nothing is saved because of this.
  useEffect(() => {
    if (!ready || !client || !userId) {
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
  }, [ready, client, userId]);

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

  // Autosave: shortly after any change, or at once after the vendor taps Next.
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
        // Files are not part of the profile save, so the saved stamp stays as it is.
        setDraft((current) => ({
          ...current,
          documents: [...current.documents, uploaded.document],
        }));
        return { ok: true };
      }

      // No Supabase: keep a preview on this device only. Nothing is stored or scanned.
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
          lead.id === leadId ? { ...lead, status, chatId: chatId ?? lead.chatId } : lead,
        ),
      );
    },
    [],
  );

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
      // The server clears these when the profile goes back to review. Show that at once.
      reviewReason: null,
      reviewItems: [],
      submittedAt: stamp,
      updatedAt: stamp,
      currentStep: 'review',
    }));
    // The server already holds the new status. The browser has nothing more to save.
    if (client && userId) {
      savedStamp.current = stamp;
    }
    return { ok: true as const };
  }, [client, runSave, userId]);

  // The server saved the result already. This only shows it. It does not mark the draft as changed,
  // so it never triggers a save.
  const setIdentityCheckStatus = useCallback((status: string) => {
    setDraft((current) =>
      current.identityCheckStatus === status ? current : { ...current, identityCheckStatus: status },
    );
  }, []);

  const isOnboardingComplete =
    draft.status === 'pending_review' ||
    draft.status === 'approved' ||
    draft.status === 'suspended';

  const openLeads = leads.filter(
    (lead) => lead.status === 'new' || lead.status === 'questioned',
  ).length;

  const value = useMemo(
    () => ({
      ready,
      draft,
      leads,
      bookings,
      saveState,
      saveError,
      updateDraft,
      setStep,
      requestSave,
      retrySave,
      addDocument,
      removeDocument,
      upsertRateCard,
      upsertServiceRateCard,
      setServiceRateCardStatus,
      setLeadStatus,
      submitOnboarding,
      setIdentityCheckStatus,
      isOnboardingComplete,
      openLeads,
      presenceRules,
    }),
    [
      ready,
      draft,
      leads,
      bookings,
      saveState,
      saveError,
      updateDraft,
      setStep,
      requestSave,
      retrySave,
      addDocument,
      removeDocument,
      upsertRateCard,
      upsertServiceRateCard,
      setServiceRateCardStatus,
      setLeadStatus,
      submitOnboarding,
      setIdentityCheckStatus,
      isOnboardingComplete,
      openLeads,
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
