const PROMO_PATTERNS: RegExp[] = [
  /\boffer\b/i,
  /\bdiscount\b/i,
  /\bsale\b/i,
  /\blimited time\b/i,
  /\bfree gift\b/i,
  /\bpromo(tion)?\b/i,
  /\bdeal\b/i,
  /\bcoupon\b/i,
];

export type TemplateLintResult = {
  ok: boolean;
  errors: string[];
  warnings: string[];
};

export function lintTemplateContent(input: {
  category: string;
  body: string;
}): TemplateLintResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (input.category !== 'UTILITY' && input.category !== 'MARKETING') {
    errors.push('category_must_be_utility_or_marketing');
  }

  if (input.category === 'UTILITY') {
    for (const pattern of PROMO_PATTERNS) {
      if (pattern.test(input.body)) {
        errors.push(`promotional_wording:${pattern.source}`);
      }
    }
  }

  if (input.category === 'MARKETING') {
    if (!/\breply\s+stop\b/i.test(input.body)) {
      errors.push('marketing_requires_reply_stop');
    }
  }

  if (/\b(escrow|held funds|protected funds|hold payment)\b/i.test(input.body)) {
    errors.push('banned_payment_wording');
  }

  return { ok: errors.length === 0, errors, warnings };
}
