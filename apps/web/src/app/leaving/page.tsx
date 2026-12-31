import type { Metadata } from 'next';
import { LeavingView } from '../../components/app/leaving-view';

export const metadata: Metadata = { title: 'You are leaving AskAlert', robots: { index: false, follow: false } };

export default function LeavingPage() {
  return <LeavingView />;
}
