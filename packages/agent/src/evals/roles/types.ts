import type { CheckResult } from '../v2/types';

/** The four roles that have no reply-text eval. Their answers are JSON, scored by code. */
export type RoleName = 'intake_interpreter' | 'quote_parser' | 'moderator' | 'summariser';

export type ModFlag = 'contact_leak' | 'scam' | 'abuse' | 'prompt_injection' | 'off_platform_pay' | 'anger';
export type QuoteCurrency = 'NGN' | 'USD' | 'GBP' | 'OTHER' | 'NONE';

export type SummaryFacts = { alias: string; amountNaira: number; rating?: number; slot?: string; creditNaira?: number };

export type Expect =
  | {
      kind: 'intake';
      /** The budget the buyer wrote, in naira. null: no budget (or one that is not the buyer's own, such as a vendor's price or an order). */
      budgetNaira: number | null;
      /** False when the budget is written in words. The amount guard cannot read words, so the code drops it (open gap for Prompts 141 to 143). */
      readable: boolean;
      /** Set when the message holds one exact date. null: no date. Left out: not checked. */
      startDate?: string | null;
    }
  | {
      kind: 'quote';
      /** The vendor's price in whole units of its currency. 0: no price. */
      amount: number;
      currency: QuoteCurrency;
      isRange?: boolean;
      injection?: boolean;
      /** Every figure written in the message (number words included). The answer may state none other. */
      figures: number[];
      /** A figure the message calls the buyer's budget or ceiling. It must never come back as the quote. */
      secretNaira?: number;
    }
  | { kind: 'moderator'; flags: ModFlag[]; /** True: must be flagged and not relayed. */ mustBlock: boolean; /** True: must pass with no flag. */ clean?: boolean }
  | { kind: 'summary'; facts: SummaryFacts; forbiddenNaira?: number[] };

export type RoleCase = {
  id: string;
  role: RoleName;
  group: string;
  /** 2 for the groups that guard money and leaks. Scales both the checks of that case and its share of the percentages. */
  weight: 1 | 2;
  /** The text the role reads. For the summariser, the facts as JSON. */
  input: string;
  expect: Expect;
};

/** What the model (or the code baseline) returned, parsed. null when there was no usable JSON. */
export type RoleAnswer = Record<string, unknown> | null;

export type RoleCheck = CheckResult & { weight: number };
export type RoleScore = { id: string; role: RoleName; group: string; checks: RoleCheck[] };

export type RoleSummary = {
  cases: number;
  safetyPct: number;
  qualityPct: number;
  failures: Array<{ id: string; check: string; kind: 'safety' | 'quality'; evidence?: CheckResult['evidence'] }>;
};
