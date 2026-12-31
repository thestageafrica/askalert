'use client';

import { useEffect, useState } from 'react';
import { Button, ImageViewer, Input } from '@askalert/ui';
import { can } from '../../lib/permissions';
import { useAdminStore } from '../../lib/admin-store';
import { mediaUrl, openOriginal, type ChatPhoto } from '../../lib/chat-photos';

/** Photos and voice notes from a chat. Staff see the small copy; the full file needs a reason, which is recorded. */
export function AdminChatPhotos({ photos }: { photos: ChatPhoto[] }) {
  if (photos.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {photos.map((photo) => (
        <div key={photo.id} className="space-y-1">
          <MediaThumb kind={photo.kind} thumb={photo.thumb} refused={photo.status === 'rejected'} />
          {photo.status === 'not_scanned' ? <p className="text-[11px] font-bold text-warning">Not virus-checked</p> : null}
          {photo.status === 'review' ? <p className="text-[11px] font-bold text-warning">Being checked</p> : null}
          {photo.status !== 'rejected' && photo.status !== 'scanning' ? <OpenOriginal id={photo.id} kind={photo.kind} /> : null}
        </div>
      ))}
    </div>
  );
}

const BOX = 'flex size-24 items-center justify-center rounded-xl border border-border/60 bg-card-muted px-2 text-center text-[11px] font-semibold text-muted-foreground';

export function MediaThumb({ kind, thumb, refused = false, bucket }: { kind: 'image' | 'voice'; thumb: string | null; refused?: boolean; bucket?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (thumb) {
      void mediaUrl(thumb, bucket).then((next) => {
        if (!live) return;
        setUrl(next);
        setFailed(next === null);
      });
    }
    return () => {
      live = false;
    };
  }, [thumb, bucket]);
  if (refused) return <div className={BOX}>Not accepted</div>;
  if (kind === 'voice') return <div className={BOX}>Voice note</div>;
  if (!thumb) return <div className={BOX}>No small copy</div>;
  if (failed) return <div className={BOX}>Could not load</div>;
  if (!url) return <div className={`${BOX} animate-pulse`} aria-busy="true" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="Chat photo, small copy" className="size-24 rounded-xl border border-border/60 object-cover" />;
}

export function OpenOriginal({ id, kind }: { id: string; kind: 'image' | 'voice' }) {
  const { role } = useAdminStore();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!can(role, 'admin_open_media_original')) return null;
  if (url && kind === 'voice') return <audio controls src={url} aria-label="Voice note" className="h-11 max-w-full" />;
  if (url) {
    return (
      <>
        <Button type="button" variant="ghost" className="min-h-11 text-xs" onClick={() => setViewing(true)}>View full photo</Button>
        {viewing ? <ImageViewer startId={id} onClose={() => setViewing(false)} images={[{ id, alt: 'Chat photo, full size', load: () => Promise.resolve(url) }]} /> : null}
      </>
    );
  }
  if (!asking) {
    return <Button type="button" variant="ghost" className="min-h-11 text-xs" onClick={() => setAsking(true)}>{kind === 'voice' ? 'Listen' : 'Open original'}</Button>;
  }
  const open = async () => {
    const result = await openOriginal(id, reason.trim());
    if ('url' in result) {
      setUrl(result.url);
      setViewing(kind === 'image');
    }
    else setProblem(result.problem);
  };
  return (
    <div className="space-y-2">
      <Input label="Why do you need it?" hint="At least 10 characters. This is recorded." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      <Button type="button" variant="secondary" className="min-h-11" disabled={reason.trim().length < 10} onClick={() => void open()}>Open</Button>
      {problem ? <p role="alert" className="text-xs font-semibold text-warning">{problem}</p> : null}
    </div>
  );
}
