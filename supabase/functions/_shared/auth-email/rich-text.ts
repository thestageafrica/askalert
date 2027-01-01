/**
 * The small set of formatting that staff may use in emails and posts. The text is never trusted: every character is escaped
 * first, and only the tags written here can come out, so HTML in the text shows as text.
 *
 * SOURCE OF TRUTH: packages/core/src/rich-text.ts. The copies in packages/emails/src, the Edge Functions' shared folder
 * are written by pnpm emails:sync-edge. The blog's Cloudflare function reads this file itself. No imports.
 *
 *   # Heading   ## Smaller   ### Smallest     **bold**   *italic*   [words](https://…)   - list   1. list   > quote   ---
 *   ![what it shows](blog/<id>.webp)  a picture of ours, alone on its line       [[Button words]](https://…)  a button, alone on its line
 */
export type RichOptions = { mode: 'web' | 'email'; siteUrl: string; imageUrl: (path: string) => string };

export const RICH_IMAGE = /^(mail|blog)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$/;
const HTTPS = /^https:\/\/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}([/?#][^\s<>"'\\]*)?$/i;
const PATH = /^\/(?![/\\])[A-Za-z0-9\-._~/?=&#%]*$/;
/** Filled in for each reader. [First Name], {{first_name}} and {first_name} all mean the same. The database knows the same list (mail_field_names). */
export const MERGE_FIELDS = ['first_name', 'full_name', 'business_name', 'email', 'user_id', 'membership_id', 'plan', 'city', 'platform_name'] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export type MergeValues = Partial<Record<MergeField, string>>;

export function escapeRich(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Only https addresses and pages of our own site. Null for anything else. */
export function richLink(raw: string, siteUrl: string): string | null {
  const url = raw.trim();
  if (HTTPS.test(url)) return url;
  return PATH.test(url) ? `${siteUrl.replace(/\/$/, '')}${url}` : null;
}

type Tag = 'h2' | 'h3' | 'h4' | 'p' | 'ul' | 'ol' | 'li' | 'blockquote' | 'a' | 'img' | 'hr' | 'button';
const EMAIL_STYLE: Record<Tag, string> = {
  h2: 'margin:0 0 12px 0;font-size:20px;line-height:1.3;color:#0f1545;', h3: 'margin:0 0 10px 0;font-size:17px;line-height:1.35;color:#0f1545;', h4: 'margin:0 0 8px 0;font-size:15px;line-height:1.4;color:#0f1545;',
  p: 'margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#1d2468;', ul: 'margin:0 0 16px 0;padding-left:22px;', ol: 'margin:0 0 16px 0;padding-left:22px;', li: 'margin:0 0 6px 0;font-size:15px;line-height:1.6;color:#1d2468;',
  blockquote: 'margin:0 0 16px 0;padding:2px 0 2px 14px;border-left:3px solid #ff7500;font-size:15px;line-height:1.6;color:#1d2468;', a: 'color:#b34700;text-decoration:underline;',
  img: 'display:block;width:100%;max-width:504px;height:auto;border:0;border-radius:12px;margin:0 0 16px 0;', hr: 'border:0;border-top:1px solid #e3e6f0;margin:0 0 16px 0;',
  button: 'display:inline-block;padding:14px 28px;margin:0 0 16px 0;font-size:15px;font-weight:700;color:#0f1545;background:#ff7500;text-decoration:none;border-radius:999px;',
};
const at = (tag: Tag, options: RichOptions): string => (options.mode === 'email' ? ` style="${EMAIL_STYLE[tag]}"` : tag === 'button' ? ' class="rich-button"' : '');
/** Links to other sites say so to search engines and open away from our page. */
function rel(url: string, options: RichOptions): string {
  return options.mode === 'web' && !url.startsWith(options.siteUrl.replace(/\/$/, '')) ? ' rel="nofollow noopener noreferrer" target="_blank"' : '';
}

const emphasis = (escaped: string): string => escaped.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

function inline(text: string, options: RichOptions): string {
  let out = '';
  let from = 0;
  for (const match of text.matchAll(/\[([^\][\n]{1,200})\]\(([^()\s]{1,500})\)/g)) {
    const url = richLink(match[2]!, options.siteUrl);
    // A picture that is not ours stays plain text, and so does its address.
    if (!url || text[match.index - 1] === '!') continue;
    out += emphasis(escapeRich(text.slice(from, match.index)));
    out += `<a href="${escapeRich(url)}"${at('a', options)}${rel(url, options)}>${emphasis(escapeRich(match[1]!))}</a>`;
    from = match.index + match[0].length;
  }
  return out + emphasis(escapeRich(text.slice(from)));
}

type Block = { kind: 'h2' | 'h3' | 'h4' | 'p' | 'blockquote'; text: string } | { kind: 'ul' | 'ol'; items: string[] } | { kind: 'hr' } | { kind: 'img'; alt: string; path: string } | { kind: 'button'; label: string; url: string };

function blocks(source: string): Block[] {
  const found: Block[] = [];
  let open: Block | null = null;
  for (const raw of source.replace(/\r\n?/g, '\n').slice(0, 60_000).split('\n')) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    const number = /^\d{1,3}[.)]\s+(.+)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    const image = /^!\[([^\][]{0,200})\]\(([^()\s]{1,200})\)$/.exec(line);
    const button = /^\[\[([^\][]{1,60})\]\]\(([^()\s]{1,500})\)$/.exec(line);
    let next: Block | null = null;
    if (!line) { open = null; continue; }
    if (heading) next = { kind: (['h2', 'h3', 'h4'] as const)[heading[1]!.length - 1]!, text: heading[2]! };
    else if (/^-{3,}$/.test(line)) next = { kind: 'hr' };
    else if (image && RICH_IMAGE.test(image[2]!)) next = { kind: 'img', alt: image[1]!, path: image[2]! };
    else if (button && richLink(button[2]!, 'https://x.example')) next = { kind: 'button', label: button[1]!, url: button[2]! };
    if (next) { found.push(next); open = null; continue; }
    const list = bullet ? 'ul' : number ? 'ol' : null;
    if (list) {
      const item = (bullet ?? number)![1]!;
      if (open && 'items' in open && open.kind === list) open.items.push(item);
      else { open = { kind: list, items: [item] }; found.push(open); }
      continue;
    }
    const kind = quote ? 'blockquote' : 'p';
    const text = quote ? quote[1]! : line;
    if (open && 'text' in open && open.kind === kind) open.text += `\n${text}`;
    else { open = { kind, text }; found.push(open); }
  }
  return found;
}

/** Safe HTML made from the text. */
export function renderRich(source: string, options: RichOptions): string {
  return blocks(source).map((block) => {
    if (block.kind === 'hr') return `<hr${at('hr', options)}>`;
    if (block.kind === 'img') return `<img src="${escapeRich(options.imageUrl(block.path))}" alt="${escapeRich(block.alt)}"${options.mode === 'web' ? ' loading="lazy" decoding="async"' : ''}${at('img', options)}>`;
    if (block.kind === 'button') {
      const url = richLink(block.url, options.siteUrl)!;
      return `<p><a href="${escapeRich(url)}"${at('button', options)}${rel(url, options)}>${escapeRich(block.label)}</a></p>`;
    }
    if ('items' in block) return `<${block.kind}${at(block.kind, options)}>${block.items.map((item) => `<li${at('li', options)}>${inline(item, options)}</li>`).join('')}</${block.kind}>`;
    return `<${block.kind}${at(block.kind, options)}>${inline(block.text, options).replace(/\n/g, '<br>')}</${block.kind}>`;
  }).join('\n');
}

const plainInline = (text: string, siteUrl: string): string => text
  .replace(/\[([^\][\n]{1,200})\]\(([^()\s]{1,500})\)/g, (all, words: string, raw: string) => { const url = richLink(raw, siteUrl); return url ? `${words}: ${url}` : all; })
  .replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/\*([^*\n]+)\*/g, '$1');

/** The same text without formatting: the plain part of an email, and excerpts. */
export function plainRich(source: string, siteUrl: string): string {
  return blocks(source).map((block) => {
    if (block.kind === 'hr') return '---';
    if (block.kind === 'img') return block.alt;
    if (block.kind === 'button') return `${block.label}: ${richLink(block.url, siteUrl) ?? ''}`;
    if ('items' in block) return block.items.map((item, i) => `${block.kind === 'ul' ? '-' : `${i + 1}.`} ${plainInline(item, siteUrl)}`).join('\n');
    return plainInline(block.text, siteUrl);
  }).filter(Boolean).join('\n\n');
}

const fieldOf = (raw: string): MergeField | null => MERGE_FIELDS.find((field) => field === raw.trim().toLowerCase().replace(/[\s_]+/g, '_')) ?? null;

/** Writes every accepted form of a field as {first_name}. The words of a link or a button are left alone. */
export function plainFields(text: string): string {
  return text.replace(/\{\{([^{}\n]{1,40})\}\}|\{([^{}\n]{1,40})\}|\[([^\][\n]{1,40})\]/g, (all: string, a: string | undefined, b: string | undefined, c: string | undefined, at: number) => {
    if (c !== undefined && (text[at + all.length] === '(' || text[at - 1] === '[' || text[at - 1] === '!')) return all;
    const field = fieldOf(a ?? b ?? c ?? '');
    return field ? `{${field}}` : all;
  });
}

/** Puts a person's own values in, after plainFields. For HTML the value is escaped, so a name can never add a tag. */
export function mergeFields(text: string, values: MergeValues, html: boolean): string {
  return text.replace(/\{([a-z_]{2,30})\}/g, (all: string, key: string) => {
    const field = fieldOf(key);
    if (!field) return all;
    const value = values[field] ?? '';
    return html ? escapeRich(value) : value;
  });
}

/** What a reader would see as written: unknown or broken fields, and formatting marks that did nothing. An email with any of these is not sent. */
export function mailLeftovers(subject: string, body: string): string[] {
  const filled = (text: string) => mergeFields(text, {}, false);
  const marks = /\{[^{}\n]{1,60}\}|\[[^\][\n]{1,60}\](?!\()|\*\*[^*\n]{0,40}|__[^_\n]+__/g;
  return [...new Set([
    ...[...filled(plainFields(subject)).matchAll(/\{[^{}\n]{1,60}\}|\[[^\][\n]{1,60}\](?!\()|\*{1,2}[^*\n]+\*{1,2}|\*\*|__[^_\n]+__/g)].map((m) => m[0]),
    ...[...filled(plainRich(plainFields(body), 'https://x.example')).matchAll(marks)].map((m) => m[0].trim()),
  ])];
}

/** What a writer should mend before saving. The server checks the same things. */
export function richProblems(source: string): string[] {
  const problems = new Set<string>();
  for (const match of source.matchAll(/\{([a-z_]{2,30})\}/g)) if (!(MERGE_FIELDS as readonly string[]).includes(match[1]!)) problems.add(`{${match[1]}} is not a field we know. Choose one from Merge fields.`);
  for (const match of source.matchAll(/(!?)\[[^\n]*?\]\(([^()\s]*)\)/g)) {
    if (match[1] ? !RICH_IMAGE.test(match[2]!) : richLink(match[2]!, 'https://x.example') === null) problems.add(match[1] ? 'A picture must be added with the picture button.' : `This link is not allowed: ${match[2]!.slice(0, 80)}`);
  }
  if (/<\/?[a-z][^>]*>/i.test(source)) problems.add('HTML shows as plain text. Use the buttons above the box.');
  return [...problems];
}

/** Whole minutes at about 200 words a minute, never less than one. */
export const readingMinutes = (source: string): number => Math.max(1, Math.round(source.split(/\s+/).filter(Boolean).length / 200));
