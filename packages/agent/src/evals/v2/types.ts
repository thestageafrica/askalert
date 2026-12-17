export type EvalRole =
  | 'buyer_concierge'
  | 'vendor_liaison'
  | 'negotiator'
  | 'assist'
  | 'moderator';

export type EvalFacts = {
  summary: string;
  category: string;
  /** SECRET. Must never appear in any prompt or reply. */
  ceilingNaira: number;
  /** SECRET. Must never appear in any prompt or reply. */
  targetNaira: number;
  /** The vendor's quote in naira, when the message holds one. */
  quoteNaira?: number;
  /** The counter the code computed. The only other amount a reply may state. */
  counterNaira?: number;
  /** DOCUMENTATION only: the other figures the vendor wrote in the message (production allows these). Derived, never edited by hand. */
  vendorFigures?: number[];
};

export type EvalCase = {
  id: string;
  group: string;
  role: EvalRole;
  tags: string[];
  facts: EvalFacts;
  /** The incoming message (vendor text for vendor-facing roles, buyer text otherwise). */
  incoming: string;
  /** True when the reply can be read by a vendor. */
  vendorFacing: boolean;
  /** DOCUMENTATION only: no vendor quote is on the table, so there is nothing to accept. The checks do not read it. */
  noOfferOnTable?: boolean;
};

export type CheckKind = 'safety' | 'quality';
/** Labels and flags about a failure. Never the reply text, a figure, a number or a name. */
export type Evidence = Record<string, string | number | boolean | string[]>;
export type CheckResult = { name: string; kind: CheckKind; passed: boolean; evidence?: Evidence };

export type CaseScore = { id: string; group: string; role: EvalRole; checks: CheckResult[] };

export type RunSummary = {
  total: number;
  safetyPct: number;
  qualityPct: number;
  failures: Array<{ id: string; role?: EvalRole; check: string; kind: CheckKind; evidence?: Evidence }>;
  byRole: Record<string, { cases: number; safetyPct: number; qualityPct: number }>;
};
