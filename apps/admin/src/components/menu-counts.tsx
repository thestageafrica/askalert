'use client';

import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { menuCountsSchema, NO_COUNTS, type MenuCounts } from '../lib/menu-counts';
import { adminBrowserClient } from '../lib/supabase-browser';
import { usePollSeconds, whileVisible } from '../lib/while-visible';

type Value = { counts: MenuCounts; opened: (page: string) => void };
const Counts = createContext<Value>({ counts: NO_COUNTS, opened: () => undefined });
export const useMenuCounts = () => useContext(Counts);

/** The numbers beside the menu items: read when a page opens, and once a minute (or as the setting says, when that is longer) while the tab is in view. */
export function MenuCountsProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [counts, setCounts] = useState<MenuCounts>(NO_COUNTS);
  const every = Math.max(60, usePollSeconds());
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client || document.visibilityState === 'hidden') return;
    const parsed = menuCountsSchema.safeParse((await adminRpc(client, 'admin_menu_counts')).data);
    if (parsed.success) setCounts(parsed.data);
  }, []);
  const opened = useCallback((page: string) => {
    const client = adminBrowserClient();
    if (!client) return;
    void adminRpc(client, 'admin_page_opened', { p_page: page }).then(({ error }) => {
      if (!error) setCounts((old) => ({ ...old, fresh: { ...old.fresh, [page]: 0 } }));
    });
  }, []);
  useEffect(() => {
    void load();
    return whileVisible(() => void load(), every * 1000);
  }, [pathname, load, every]);
  const value = useMemo(() => ({ counts, opened }), [counts, opened]);
  return <Counts.Provider value={value}>{children}</Counts.Provider>;
}
