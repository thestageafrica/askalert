'use client';

import type { StagedCopy } from '@askalert/core';
import { useStagedCopy } from '../lib/staged-wording';

/** One line of the staged-wording dictionary: neutral at build and first paint, staged only when the flag reads true. */
export function StagedText({ name }: { name: keyof StagedCopy }) {
  const copy = useStagedCopy();
  return <>{copy[name]}</>;
}
