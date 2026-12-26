import Link from 'next/link';
import type { MoneyProblem } from '../lib/money-errors';
import { Notice } from './admin-ui';

export function MoneyProblemNotice({ problem, className }: { problem: MoneyProblem; className?: string }) {
  return (
    <Notice tone="danger" className={className}>
      {problem.text}
      {problem.link ? (
        <>
          {' '}
          <Link href={problem.link.href} className="inline-flex min-h-11 items-center font-bold underline">
            {problem.link.label}
          </Link>
        </>
      ) : null}
    </Notice>
  );
}
