'use client';

/** The one picture of a member of staff: their photo, or two letters on a colour that stays theirs. Used everywhere staff are shown. */
/* eslint-disable @next/next/no-img-element -- a static export has no image server, and these are already small */
import { cn } from '@askalert/ui';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAdminAuth } from '../lib/admin-auth';
import { adminRpc } from '../lib/admin-rpc';
import { colourOf, facesSchema, initialsOf, type StaffFace } from '../lib/staff-profile';
import { adminBrowserClient } from '../lib/supabase-browser';

const SIZES = { sm: 'size-6 text-[9px]', md: 'size-8 text-[11px]', lg: 'size-11 text-sm', xl: 'size-24 text-3xl' } as const;
const COLOURS = ['bg-navy-900 text-orange-400', 'bg-orange-500 text-navy-900', 'bg-success text-navy-900', 'bg-chart-2 text-navy-900', 'bg-navy-700 text-surface', 'bg-warning text-navy-900'] as const;

export function StaffAvatar({ name, seed, photo = null, size = 'md', className }: { name: string; /** The record ID: the colour comes from it. */ seed?: string; photo?: string | null; size?: keyof typeof SIZES; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const box = cn('inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full align-middle font-extrabold leading-none', SIZES[size], className);
  if (photo && broken !== photo) return <span className={cn(box, 'bg-card-muted')}><img src={photo} alt="" draggable={false} className="size-full object-cover object-center" onError={() => setBroken(photo)} /></span>;
  return <span aria-hidden className={cn(box, COLOURS[colourOf(seed || name, COLOURS.length)])}>{initialsOf(name)}</span>;
}

type Value = { find: (who: string | null | undefined) => StaffFace | null; reload: () => void };
const Faces = createContext<Value>({ find: () => null, reload: () => undefined });
export const useStaffFaces = () => useContext(Faces);

export function StaffFacesProvider({ children }: { children: ReactNode }) {
  const { user } = useAdminAuth();
  const [faces, setFaces] = useState<StaffFace[]>([]);
  const reload = useCallback(() => {
    const client = adminBrowserClient();
    if (client) void adminRpc(client, 'staff_faces').then(({ data }) => { const parsed = facesSchema.safeParse(data); if (parsed.success) setFaces(parsed.data); });
  }, []);
  useEffect(() => { if (user) reload(); }, [user, reload]);
  const value = useMemo(() => {
    const known = new Map<string, StaffFace>();
    for (const face of faces) { known.set(face.id, face); if (face.email) known.set(face.email.toLowerCase(), face); if (face.name && !known.has(face.name.toLowerCase())) known.set(face.name.toLowerCase(), face); }
    return { find: (who: string | null | undefined) => (who ? known.get(who.toLowerCase()) ?? null : null), reload };
  }, [faces, reload]);
  return <Faces.Provider value={value}>{children}</Faces.Provider>;
}

/** The picture of whoever did it, by record ID, email or name. Nothing for somebody who is not staff. */
export function StaffFaceOf({ who, size = 'sm', className }: { who: string | null | undefined; size?: keyof typeof SIZES; className?: string }) {
  const face = useStaffFaces().find(who);
  return face ? <StaffAvatar name={face.name || face.email || 'Staff'} seed={face.id} photo={face.photo} size={size} className={className} /> : null;
}
