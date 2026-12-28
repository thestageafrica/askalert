import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { RETIRED_SECRETS } from '../../../../supabase/functions/process-jobs/retired-secrets';
import { RetiredSecretsText } from '../components/retired-secrets-notice';
import { readRetiredSecrets } from './retired-secrets';

vi.stubGlobal('React', React);

it('names each secret still set and the setting that replaced it', () => {
  const all = readRetiredSecrets(RETIRED_SECRETS.map((name) => ({ name })));
  expect(all).toHaveLength(RETIRED_SECRETS.length);
  expect(all.every((s) => s.setting.length > 0)).toBe(true);
  expect(renderToStaticMarkup(<RetiredSecretsText secrets={all.slice(0, 1)} />)).toContain('WHATSAPP_STT_DAILY_CAP');
  expect(renderToStaticMarkup(<RetiredSecretsText secrets={readRetiredSecrets(null)} />)).toBe('');
});
