/** Deno-local template component builder (mirrors @askalert/channels). */

/**
 * A template's words with its values filled in, for a normal message inside the 24-hour window, where Meta's approval is not
 * needed. Null when any value is missing, so a sample value or a raw {{name}} never reaches a person.
 */
export function templateAsText(body: string, values: Record<string, unknown>, link: string | null): string | null {
  let complete = true;
  const text = body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) => {
    const value = String(values[name] ?? '').replace(/\s+/g, ' ').trim();
    if (!value) complete = false;
    return value;
  });
  if (!complete || !text.trim()) return null;
  return link ? `${text}\n\n${link}` : text;
}

export function buildTemplateComponents(
  template: {
    name: string;
    languageCode: string;
    variableNames: string[];
    status: string;
  },
  values: Record<string, unknown>,
  /** A dynamic URL button (a vendor copy): the registry's buttons and the one value for {{1}}. */
  button?: { buttons: unknown; value: unknown } | null,
):
  | {
      ok: true;
      name: string;
      languageCode: string;
      components: Array<{
        type: 'body';
        parameters: Array<{ type: 'text'; text: string }>;
      } | { type: 'button'; sub_type: 'url'; index: string; parameters: Array<{ type: 'text'; text: string }> }>;
    }
  | { ok: false; error: string } {
  if (template.status !== 'approved') {
    return { ok: false, error: `template_not_approved:${template.status}` };
  }
  const positional: string[] = [];
  for (const name of template.variableNames) {
    const raw = values[name];
    if (raw == null) return { ok: false, error: `${name}:missing_variable` };
    let value = String(raw).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
    // A link to one of our own pages with an id in it is longer than a name or an amount.
    if (!value || value.length > (/^https:\/\/www\.askalert\.com\/\S*$/.test(value) ? 200 : 60)) {
      return { ok: false, error: `${name}:invalid_variable` };
    }
    positional.push(value);
  }
  const components: Array<
    | { type: 'body'; parameters: Array<{ type: 'text'; text: string }> }
    | { type: 'button'; sub_type: 'url'; index: string; parameters: Array<{ type: 'text'; text: string }> }
  > = [{ type: 'body', parameters: positional.map((text) => ({ type: 'text', text })) }];
  if (button) {
    const list = Array.isArray(button.buttons) ? (button.buttons as Array<Record<string, unknown>>) : [];
    const at = list.findIndex((b) => b?.type === 'url' && typeof b.url === 'string' && b.url.includes('{{1}}'));
    if (at >= 0) {
      // The value is an id: letters, digits, dash and underscore only, so it can only extend the vendor page address.
      const value = typeof button.value === 'string' ? button.value : '';
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(value)) return { ok: false, error: 'button_value_invalid' };
      components.push({ type: 'button', sub_type: 'url', index: String(at), parameters: [{ type: 'text', text: value }] });
    }
  }
  return {
    ok: true,
    name: template.name,
    languageCode: template.languageCode,
    components,
  };
}
