/** Deno-local template component builder (mirrors @askalert/channels). */

export function buildTemplateComponents(
  template: {
    name: string;
    languageCode: string;
    variableNames: string[];
    status: string;
  },
  values: Record<string, unknown>,
):
  | {
      ok: true;
      name: string;
      languageCode: string;
      components: Array<{
        type: 'body';
        parameters: Array<{ type: 'text'; text: string }>;
      }>;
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
    if (!value || value.length > 60) {
      return { ok: false, error: `${name}:invalid_variable` };
    }
    positional.push(value);
  }
  return {
    ok: true,
    name: template.name,
    languageCode: template.languageCode,
    components: [
      {
        type: 'body',
        parameters: positional.map((text) => ({ type: 'text', text })),
      },
    ],
  };
}
