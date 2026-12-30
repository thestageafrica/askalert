'use client';

import { Component, useCallback, useEffect, useState, type ReactNode } from 'react';
import type { z } from 'zod';
import { adminRpc } from '../../lib/admin-rpc';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { ErrorState } from '../admin-ui';

const LIMIT_MS = 12_000;

/** A short code staff can quote. TIME: no answer. 57014: the database stopped a slow question. */
export function partCode(error: { code?: string; message?: string } | null): string {
  return error?.code || (/fetch|network/i.test(error?.message ?? '') ? 'NET' : 'UNKNOWN');
}

type Part<T> = { data: T | null; code: string | null; busy: boolean; reload: () => void };

/** Reads one part of the Health page. It fails by itself, and what was read before stays on screen. */
export function useHealthPart<S extends z.ZodTypeAny>(schema: S, fn: string, args: Record<string, unknown> = {}): Part<z.infer<S>> {
  const [turn, setTurn] = useState(0);
  const [state, setState] = useState<{ data: z.infer<S> | null; code: string | null; busy: boolean }>({ data: null, code: null, busy: true });
  const key = JSON.stringify(args);
  useEffect(() => {
    const client = adminBrowserClient();
    if (!client) { setState({ data: null, code: 'SETUP', busy: false }); return; }
    let live = true;
    const settle = (data: z.infer<S> | null, code: string | null) => {
      if (!live) return;
      live = false;
      window.clearTimeout(timer);
      // The function name and the code only.
      if (code) console.error('health_part_failed', fn, code);
      setState((old) => ({ data: data ?? old.data, code, busy: false }));
    };
    const timer = window.setTimeout(() => settle(null, 'TIME'), LIMIT_MS);
    setState((old) => ({ ...old, busy: true }));
    adminRpc(client, fn, JSON.parse(key) as Record<string, unknown>).then(({ data, error }) => {
      if (error) return settle(null, partCode(error));
      const parsed = schema.safeParse(data);
      settle(parsed.success ? parsed.data : null, parsed.success ? null : 'SHAPE');
    }, () => settle(null, 'NET'));
    return () => { live = false; window.clearTimeout(timer); };
  }, [schema, fn, key, turn]);
  return { ...state, reload: useCallback(() => setTurn((n) => n + 1), []) };
}

export function PartFailed({ code, onRetry }: { code: string; onRetry: () => void }) {
  return <ErrorState message={`Could not read this part. Reason code: ${code}`} onRetry={onRetry} />;
}

/** A panel that breaks while it draws shows the same message, and leaves the other tabs alone. */
export class PartGuard extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override render() {
    return this.state.broken ? <PartFailed code="DRAW" onRetry={() => this.setState({ broken: false })} /> : this.props.children;
  }
}
