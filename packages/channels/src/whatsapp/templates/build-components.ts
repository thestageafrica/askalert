import type { TemplateComponent } from '../builders';
import { sanitizeVariableMap } from './sanitize';
import type { WhatsAppTemplateRecord } from './types';

export type BuiltTemplateSend =
  | {
      ok: true;
      name: string;
      languageCode: string;
      components: TemplateComponent[];
    }
  | { ok: false; error: string };

export function buildTemplateComponents(
  template: WhatsAppTemplateRecord,
  values: Record<string, unknown>,
): BuiltTemplateSend {
  if (template.status !== 'approved') {
    return { ok: false, error: `template_not_approved:${template.status}` };
  }

  const sanitized = sanitizeVariableMap(template.variableNames, values);
  if (!sanitized.ok) {
    return { ok: false, error: sanitized.error };
  }

  if (sanitized.positional.length !== template.variableNames.length) {
    return { ok: false, error: 'parameter_count_mismatch' };
  }

  const components: TemplateComponent[] = [
    {
      type: 'body',
      parameters: sanitized.positional.map((text) => ({
        type: 'text',
        text,
      })),
    },
  ];

  return {
    ok: true,
    name: template.name,
    languageCode: template.languageCode,
    components,
  };
}
