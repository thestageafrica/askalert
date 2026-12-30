import { describe, expect, it } from 'vitest';
import { WINDOW_COPY, detectWindowCode } from './window-copy';

describe('the pull-up message', () => {
  it('is read back, whatever the phone did to it', () => {
    for (const text of [
      WINDOW_COPY.prefill('K7Q2M'), 'keep my askalert alerts on k7q2m', 'Keep my Ask Alert alert on: K7 Q2M.', 'Keep  my AskAlert Alerts  on -k7q2m ', 'Keep my AskAllert alerts on\nK7Q2M', "KEEP my ask alert Alert's  on - k7 Q2M.", 'Hello, Keep my AskAlert alerts on · K7Q2M thanks',
    ]) expect(detectWindowCode(text), text).toEqual({ code: 'K7Q2M' });
  });
  it('is still ours without a readable code, so it is never passed on', () => {
    for (const text of ['Keep my AskAlert alerts on', 'Keep my AskAlert alerts on · K7', 'Keep my AskAlert alerts on · O0I1L']) expect(detectWindowCode(text), text).toEqual({ code: null });
  });
  it('leaves everything a person writes alone', () => {
    for (const text of ['Hi', 'K7Q2M', 'Keep the lights on', 'Please keep my AskAlert alerts on while I am travelling to Ibadan', 'The customer said: keep my AskAlert alerts on', undefined, '']) expect(detectWindowCode(text), text).toBeNull();
  });
});
