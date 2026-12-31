'use client';

import { channelHref, useChannelShown, type ChannelSource } from '../../lib/channel';

/** A plain link to our WhatsApp Channel page. Nothing at all while the Channel is off. */
export function ChannelLink({ src, className, children }: { src: ChannelSource; className: string; children: string }) {
  if (!useChannelShown()) return null;
  return <a href={channelHref(src)} target="_blank" rel="noopener" className={className}>{children}</a>;
}
