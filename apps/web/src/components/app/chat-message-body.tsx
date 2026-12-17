'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Button, cn } from '@askalert/ui';

const VIEW_URL_RE = /(https?:\/\/[^\s]+\/app\/[^\s]*)/i;

function lines(text: string): string[] {
  return text
  .split(/\n+/)
  .map((line) => line.trim())
  .filter(Boolean);
}

type ParsedBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'request-card'; title: string; items: string[]; footer?: string; link?: string };

export function chatBodyIsStructured(raw: string | null | undefined): boolean {
  if (!raw?.trim()) {
    return false;
  }
  return parseChatBody(raw).some((block) => block.kind === 'request-card' || block.kind === 'list');
}

function parseChatBody(raw: string): ParsedBlock[] {
  const parts = lines(raw);
  if (parts.length === 0) {
    return [];
  }

  if (
    parts.some((line) => /confirm your ask/i.test(line)) &&
    parts.some((line) => line.startsWith('•'))
  ) {
    const items = parts
      .filter((line) => line.startsWith('•'))
      .map((line) => line.replace(/^•\s*/, ''));
  const titleLine = parts.find((line) => /confirm your ask/i.test(line));
    return [
      {
        kind: 'request-card',
        title: titleLine?.replace(/please confirm your ask:\s*/i, 'Your ask') ?? 'Your ask',
        items,
      },
    ];
  }

  const isRequestCard =
    parts.some((line) => /received\.?$/i.test(line) || /ASKALERT/i.test(line)) &&
    parts.some((line) => /confirm your ask/i.test(line) || line.startsWith('•'));

  if (isRequestCard) {
    const title =
      parts.find((line) => /received/i.test(line)) ??
      parts.find((line) => /ASKALERT/i.test(line)) ??
      'Request update';
    const items = parts
      .filter((line) => line.startsWith('•'))
      .map((line) => line.replace(/^•\s*/, ''));
    const footer = parts.find((line) => /contacting vendors/i.test(line));
    const linkLine = parts.find((line) => /^View:/i.test(line));
    const link = linkLine?.replace(/^View:\s*/i, '').trim();
    return [
      {
        kind: 'request-card',
        title: title.replace(/^ASKALERT\s*/i, '').trim(),
        items:
          items.length > 0
            ? items
            : parts.filter(
                (line) =>
                  line !== title &&
                  line !== footer &&
                  !line.startsWith('View:') &&
                  !/ASKALERT/i.test(line) &&
                  !/confirm your ask/i.test(line),
              ),
        footer,
        link: link && VIEW_URL_RE.test(link) ? link : link,
      },
    ];
  }

  const bulletRun = parts.every((line) => line.startsWith('•') || line.startsWith('-'));
  if (bulletRun) {
    return [
      {
        kind: 'list',
        items: parts.map((line) => line.replace(/^[•-]\s*/, '')),
      },
    ];
  }

  if (parts.length === 1) {
    return [{ kind: 'paragraph', text: parts[0] ?? raw }];
  }

  return parts.map((text) => ({ kind: 'paragraph', text }));
}

const ANY_URL_RE = /(https?:\/\/[^\s]+)/g;

/** Turns plain links into tappable ones that wrap inside the bubble instead of running past it. */
function linkify(text: string): ReactNode[] {
  return text.split(ANY_URL_RE).map((part, i) => {
    if (i % 2 === 0) {
      return part;
    }
    const trimmed = part.replace(/[.,;:!?)]+$/, '');
    const tail = part.slice(trimmed.length);
    return (
      <span key={i}>
        <a
          href={trimmed}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold underline underline-offset-2 [overflow-wrap:anywhere]"
        >
          {trimmed}
        </a>
        {tail}
      </span>
    );
  });
}

export function ChatMessageBody({
  text,
  variant,
}: {
  text: string | null | undefined;
  variant: 'buyer' | 'agent' | 'vendor' | 'system';
}) {
  if (!text?.trim()) {
    return null;
  }

  const blocks = parseChatBody(text);

  return (
    <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
      {blocks.map((block, index) => {
        if (block.kind === 'request-card') {
          return (
            <RequestCardShell key={index} variant={variant}>
              {variant === 'agent' ? (
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-orange-400">AskAlert</p>
              ) : null}
              <p className={cn('text-sm font-extrabold leading-snug', variant === 'agent' && 'mt-1')}>
                {block.title}
              </p>
              {block.items.length > 0 ? (
                <ul className="mt-3 space-y-1.5 border-t border-surface/15 pt-3 text-sm leading-snug">
                  {block.items.map((item) => (
                    <li key={item} className="flex gap-2">
                      <span className="text-orange-400" aria-hidden>
                        •
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {block.footer ? (
                <p className="mt-3 text-sm leading-snug opacity-90">{block.footer}</p>
              ) : null}
              {block.link ? (
                <div className="mt-3">
                  <Button
                    href={block.link}
                    variant="secondary"
                    className="min-h-9 w-full text-xs font-bold"
                  >
                    View request
                  </Button>
                </div>
              ) : null}
            </RequestCardShell>
          );
        }
        if (block.kind === 'list') {
          return (
            <ul key={index} className="space-y-1 text-sm leading-snug">
              {block.items.map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="opacity-70" aria-hidden>
                    •
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          );
        }
        const url = block.text.match(VIEW_URL_RE)?.[1];
        if (url && block.text.startsWith('View:')) {
          return (
            <Link key={index} href={url} className="text-sm font-bold underline underline-offset-2">
              Open in AskAlert
            </Link>
          );
        }
        return (
          <p key={index} className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
            {linkify(block.text)}
          </p>
        );
      })}
    </div>
  );
}

function RequestCardShell({
  children,
  variant,
}: {
  children: ReactNode;
  variant: 'buyer' | 'agent' | 'vendor' | 'system';
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border px-3.5 py-3',
        variant === 'agent'
          ? 'border-surface/20 bg-surface/5'
          : 'border-border/70 bg-card-muted/40',
      )}
    >
      {children}
    </div>
  );
}