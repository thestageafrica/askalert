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

/** A dynamic URL button ends in {{1}}: the one value that completes the address. */
export const DYNAMIC_BUTTON_MARK = '{{1}}';

/** The index of the template's dynamic URL button, or -1 when it has none. */
export function dynamicButtonIndex(template: Pick<WhatsAppTemplateRecord, 'buttons'>): number {
  return template.buttons.findIndex((b) => b.type === 'url' && b.url.includes(DYNAMIC_BUTTON_MARK));
}

export function buildTemplateComponents(
  template: WhatsAppTemplateRecord,
  values: Record<string, unknown>,
  /** The value for the dynamic button (a booking id), when the template has one. */
  buttonValue?: string | null,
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

  const at = dynamicButtonIndex(template);
  if (at >= 0) {
    // The value is an id (letters, digits, dash, underscore), so it can only extend the page address, never change where it points.
    if (typeof buttonValue !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(buttonValue)) {
      return { ok: false, error: 'button_value_invalid' };
    }
    components.push({ type: 'button', sub_type: 'url', index: String(at), parameters: [{ type: 'text', text: buttonValue }] });
  }

  return {
    ok: true,
    name: template.name,
    languageCode: template.languageCode,
    components,
  };
}
