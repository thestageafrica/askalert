'use client';

import { useEffect, useState } from 'react';
import { NEUTRAL_COPY, stagedCopy, type StagedCopy } from '@askalert/core';
import { webBrowserClient } from './supabase-browser';

/**
 * The staged payout wording switch, as the public site sees it.
 *
 * The site is a static export, so the build and the first paint always carry the neutral wording. After the page loads, the flag
 * is asked for once (the database function public_staged_wording_enabled returns the boolean and nothing else) and kept in memory
 * for the session. The staged wording shows only when the answer is exactly true. A missing client, a network error, a refusal or
 * any other answer keeps the neutral wording, and is not retried until the page is loaded again.
 *
 * This hook and apps/web/src/components/staged-text.tsx are the only places in the web app that may show staged wording; the
 * dictionary itself lives in packages/core/src/staged-copy.ts. Nothing is written to localStorage or sessionStorage.
 */

type FlagClient = { rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }> };

let answer: boolean | null = null;
let inflight: Promise<boolean> | null = null;

/** Asks once per session. Resolves false on any failure. */
export function fetchStagedWording(client: FlagClient | null = webBrowserClient() as unknown as FlagClient | null): Promise<boolean> {
  if (answer !== null) return Promise.resolve(answer);
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      if (!client) return false;
      const { data, error } = await client.rpc('public_staged_wording_enabled');
      return !error && data === true;
    } catch {
      return false;
    }
  })().then((value) => {
    answer = value;
    return value;
  });
  return inflight;
}

/** For tests only. */
export function resetStagedWordingForTests(): void {
  answer = null;
  inflight = null;
}

/**
 * The flag itself: null until it is known. Pages that would otherwise swap words after load show nothing (or keep the space)
 * until then, so no visitor sees one wording turn into the other.
 */
export function useStagedFlag(): boolean | null {
  const [on, setOn] = useState<boolean | null>(answer);
  useEffect(() => {
    let live = true;
    void fetchStagedWording().then((value) => {
      if (live) setOn(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return on;
}

/** The wording to show: neutral first, the staged dictionary only after the flag is read as true. */
export function useStagedCopy(): StagedCopy {
  const [copy, setCopy] = useState<StagedCopy>(NEUTRAL_COPY);
  useEffect(() => {
    let live = true;
    void fetchStagedWording().then((on) => {
      if (live && on) setCopy(stagedCopy(true));
    });
    return () => {
      live = false;
    };
  }, []);
  return copy;
}
