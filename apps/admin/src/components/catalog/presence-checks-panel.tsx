'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  EMPTY_PRESENCE_RULES,
  presenceChecksRequired,
  presenceChecksSource,
  serviceRef,
  serviceRuleFactsFromSeed,
  type PresenceRules,
  type PresenceSource,
} from '@askalert/db';
import type { ServiceDefinition } from '@askalert/catalog';
import { Button, cn } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import {
  loadPresenceRules,
  savePresenceChecks,
  type VerificationRulesClient,
} from '../../lib/verification-rules';

type Choice = 'default' | 'on' | 'off';

const CHOICES: ReadonlyArray<{ id: Choice; label: string }> = [
  { id: 'default', label: 'Use default' },
  { id: 'on', label: 'On' },
  { id: 'off', label: 'Off' },
];

const SOURCE_LABEL: Record<PresenceSource, string> = {
  service: 'set for this service',
  category: 'set for this category',
  default: 'the default for this kind of visit',
};

function toChoice(value: boolean | null | undefined): Choice {
  if (value === true) return 'on';
  if (value === false) return 'off';
  return 'default';
}

function toValue(choice: Choice): boolean | null {
  if (choice === 'on') return true;
  if (choice === 'off') return false;
  return null;
}

function ChoiceRow({
  legend,
  current,
  disabled,
  onPick,
}: {
  legend: string;
  current: Choice;
  disabled: boolean;
  onPick: (choice: Choice) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-bold text-foreground">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {CHOICES.map((choice) => (
          <button
            key={choice.id}
            type="button"
            disabled={disabled}
            aria-pressed={current === choice.id}
            onClick={() => onPick(choice.id)}
            className={cn(
              'min-h-11 min-w-11 rounded-xl border px-4 text-sm font-semibold disabled:opacity-50',
              current === choice.id
                ? 'border-orange-500 bg-orange-500 text-navy-900'
                : 'border-border bg-card text-foreground hover:bg-card-muted',
            )}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * The "in person" checks: guarantor, proof of address and work samples.
 * Saves to the same tables the vendor sign-up and the submit rules read.
 */
export function PresenceChecksPanel({
  categorySlug,
  service,
  canEdit,
}: {
  categorySlug: string;
  service: ServiceDefinition | null;
  canEdit: boolean;
}) {
  const [rules, setRules] = useState<PresenceRules>(EMPTY_PRESENCE_RULES);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
    if (!client) {
      setNotice('Supabase is not configured, so these switches are not saved.');
      return;
    }
    const result = await loadPresenceRules(client);
    if (result.ok) {
      setRules(result.value);
      setLoaded(true);
      setNotice(null);
    } else {
      setNotice(result.error);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = useCallback(
    async (serviceSlug: string | null, choice: Choice) => {
      const client = adminBrowserClient() as unknown as VerificationRulesClient | null;
      if (!client) {
        return;
      }
      setBusy(true);
      const result = await savePresenceChecks(client, {
        categorySlug,
        serviceSlug,
        value: toValue(choice),
      });
      setBusy(false);
      if (!result.ok) {
        setNotice(result.error);
        return;
      }
      setNotice('Saved. Files that were already uploaded are kept.');
      await refresh();
    },
    [categorySlug, refresh],
  );

  const facts = service ? serviceRuleFactsFromSeed(service) : null;
  const effective =
    service && facts ? presenceChecksRequired(categorySlug, service.slug, facts, rules) : null;
  const source = service ? presenceChecksSource(categorySlug, service.slug, rules) : null;
  const disabled = !canEdit || busy || !loaded;

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5">
      <h3 className="text-base font-extrabold">In-person checks</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        When these are on, a vendor needs a guarantor, proof of address and a work sample before
        they can send a profile for review. A service setting wins over a category setting.
      </p>
      <div className="mt-4 space-y-4">
        <ChoiceRow
          legend="Whole category"
          current={toChoice(rules.categories[categorySlug])}
          disabled={disabled}
          onPick={(choice) => void save(null, choice)}
        />
        {service ? (
          <>
            <ChoiceRow
              legend={service.name}
              current={toChoice(rules.services[serviceRef(categorySlug, service.slug)])}
              disabled={disabled}
              onPick={(choice) => void save(service.slug, choice)}
            />
            <p className="text-sm text-foreground" aria-live="polite">
              {effective ? 'In-person checks are on' : 'In-person checks are off'} for this service,
              from {source ? SOURCE_LABEL[source] : 'the default'}.
            </p>
          </>
        ) : null}
      </div>
      {!canEdit ? (
        <p className="mt-3 text-sm font-semibold text-danger">
          Only super admin and operations can change these.
        </p>
      ) : null}
      {notice ? (
        <p className="mt-3 text-sm font-medium text-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {loaded ? null : (
        <Button className="mt-3" variant="secondary" onClick={() => void refresh()}>
          Try again
        </Button>
      )}
    </div>
  );
}
