/** Turn WA capture / need_payload summaries into readable UI copy. */

export function askSummaryBulletLines(raw: string): string[] {
  const text = raw.trim();
  if (!text) {
    return [];
  }
  const withoutPrefix = text.replace(/^please confirm your ask:\s*/i, '');
  const parts = withoutPrefix
    .split(/\s*•\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    return parts;
  }
  return text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
}

export function askSummaryShortTitle(raw: string, fallback = 'New lead'): string {
  const lines = askSummaryBulletLines(raw);
  if (lines.length === 0) {
    return fallback;
  }
  const first = lines[0] ?? '';
  const category = first.split('·')[0]?.trim() ?? first;
  const services = lines.find((line) => line.includes('×')) ?? lines[1];
  const location = lines.find((line) => /lekki|lagos|phase|island/i.test(line));
  const bits = [category, services?.split('·')[0]?.trim(), location?.split('·').pop()?.trim()].filter(
    Boolean,
  );
  const title = [...new Set(bits)].slice(0, 3).join(' · ');
  return title.length > 4 ? title : fallback;
}

export function askSummaryPreview(raw: string, maxLen = 120): string {
  const lines = askSummaryBulletLines(raw);
  if (lines.length <= 1) {
    return raw.length > maxLen ? `${raw.slice(0, maxLen)}…` : raw;
  }
  const joined = lines.join(' · ');
  return joined.length > maxLen ? `${joined.slice(0, maxLen)}…` : joined;
}

/** The value after "Label:" on one line of a summary, or null. */
export function askSummaryField(raw: string, label: string): string | null {
  const prefix = `${label.toLowerCase()}:`;
  const line = askSummaryBulletLines(raw).find((l) => l.toLowerCase().startsWith(prefix));
  const value = line ? line.slice(prefix.length).trim() : '';
  return value || null;
}

/** The services line ("Plumbing × 1, Drain × 2"), or null when the summary has none. */
export function askSummaryServices(raw: string): string | null {
  const line = askSummaryBulletLines(raw).find((l) => l.includes('×'));
  return line ?? null;
}

/** The buyer's own words about the job, when they gave any. */
export function askSummaryProblem(raw: string): string | null {
  return askSummaryField(raw, 'Problem');
}
