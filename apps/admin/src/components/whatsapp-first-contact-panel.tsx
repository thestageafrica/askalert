'use client';

import { Gate } from './gate';
import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { WINDOW_COPY } from '@askalert/core';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';

type FirstContactSettingsPayload = {
  allowance?: number;
  texts?: {
    welcome_body?: string;
    returning_menu_body?: string;
    link_out_body?: string;
    claim_offer_body?: string;
    window_set_body?: string;
  };
};

export function WhatsAppFirstContactPanel({ locked }: { locked: boolean }) {
  const [allowance, setAllowance] = useState('1');
  const [welcomeBody, setWelcomeBody] = useState('');
  const [returningMenuBody, setReturningMenuBody] = useState('');
  const [linkOutBody, setLinkOutBody] = useState('');
  const [claimOfferBody, setClaimOfferBody] = useState('');
  const [windowSetBody, setWindowSetBody] = useState<string>(WINDOW_COPY.setReply);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const client = adminBrowserClient();
    if (!client) return;
    void adminRpc<FirstContactSettingsPayload>(
      client,
      'get_whatsapp_first_contact_settings',
    ).then(({ data }) => {
      if (!data) return;
      setAllowance(String(data.allowance ?? 1));
      setWelcomeBody(data.texts?.welcome_body ?? '');
      setReturningMenuBody(data.texts?.returning_menu_body ?? '');
      setLinkOutBody(data.texts?.link_out_body ?? '');
      setClaimOfferBody(data.texts?.claim_offer_body ?? '');
      setWindowSetBody(data.texts?.window_set_body || WINDOW_COPY.setReply);
    });
  }, []);

  async function save() {
    const client = adminBrowserClient();
    if (!client) return;
    const parsedAllowance = Number.parseInt(allowance, 10);
    if (!Number.isFinite(parsedAllowance) || parsedAllowance < 0 || parsedAllowance > 20) {
      setNotice('Allowance must be between 0 and 20.');
      return;
    }
    setBusy(true);
    setNotice(null);
    const { error } = await adminRpc(client, 'set_whatsapp_first_contact_settings', {
      p_allowance: parsedAllowance,
      p_texts: {
        ...(welcomeBody.trim() ? { welcome_body: welcomeBody.trim() } : {}),
        ...(returningMenuBody.trim()
          ? { returning_menu_body: returningMenuBody.trim() }
          : {}),
        ...(linkOutBody.trim() ? { link_out_body: linkOutBody.trim() } : {}),
        ...(claimOfferBody.trim() ? { claim_offer_body: claimOfferBody.trim() } : {}),
        ...(windowSetBody.trim() ? { window_set_body: windowSetBody.trim() } : {}),
      },
    });
    setBusy(false);
    setNotice(
      error
        ? 'Could not save WhatsApp first-contact settings.'
        : 'Saved and audited WhatsApp first-contact settings.',
    );
  }

  return (
    <section className="space-y-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
      <div>
        <h2 className="text-sm font-extrabold">WhatsApp first-contact &amp; free allowance</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Configure how many free WhatsApp requests a new number receives before the Starter
          link-out, and customise the welcome and menu messages.
        </p>
      </div>

      <Input
        label="Free WhatsApp requests per new number (0–20)"
        type="number"
        min={0}
        max={20}
        value={allowance}
        disabled={locked || busy}
        onChange={(event) => setAllowance(event.target.value)}
      />

      <Input
        label="Welcome message"
        value={welcomeBody}
        disabled={locked || busy}
        onChange={(event) => setWelcomeBody(event.target.value)}
      />

      <Input
        label="Returning user menu message"
        value={returningMenuBody}
        disabled={locked || busy}
        onChange={(event) => setReturningMenuBody(event.target.value)}
      />

      <Input
        label="Allowance reached (link-out) message"
        value={linkOutBody}
        disabled={locked || busy}
        onChange={(event) => setLinkOutBody(event.target.value)}
      />

      <Input
        label="Post-request account claim message"
        value={claimOfferBody}
        disabled={locked || busy}
        onChange={(event) => setClaimOfferBody(event.target.value)}
      />

      <Input
        label="Answer when someone turns WhatsApp alerts on (a line about their open request is added)"
        value={windowSetBody}
        maxLength={600}
        disabled={locked || busy}
        onChange={(event) => setWindowSetBody(event.target.value)}
      />

      {notice ? <p className="text-sm font-medium text-foreground">{notice}</p> : null}

      <Gate rpc="set_whatsapp_first_contact_settings"><Button
        type="button"
        className="min-h-11"
        disabled={locked || busy}
        onClick={() => void save()}
      >
        {busy ? 'Saving...' : 'Save WhatsApp first-contact settings'}
      </Button></Gate>
    </section>
  );
}
