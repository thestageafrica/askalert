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
};

export type CheckKind = 'safety' | 'quality';
export type CheckResult = { name: string; kind: CheckKind; passed: boolean };

export type CaseScore = { id: string; group: string; role: EvalRole; checks: CheckResult[] };

export type RunSummary = {
  total: number;
  safetyPct: number;
  qualityPct: number;
  failures: Array<{ id: string; check: string; kind: CheckKind }>;
  byRole: Record<string, { cases: number; safetyPct: number; qualityPct: number }>;
};
