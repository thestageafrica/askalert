export type FoundSection = { id: string; label: string; text: string };

/** The headings and setting names that contain every word typed. */
export function findSections(sections: readonly { id: string; label: string; finds?: readonly string[] }[], query: string): FoundSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return sections.flatMap((s) =>
    (s.finds ?? []).filter((text) => words.every((w) => `${text} ${s.label}`.toLowerCase().includes(w))).map((text) => ({ id: s.id, label: s.label, text })),
  ).slice(0, 12);
}
