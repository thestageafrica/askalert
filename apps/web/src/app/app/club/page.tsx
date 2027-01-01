import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ClubImportView } from '../../../components/app/club-import-view';

export const metadata: Metadata = {
  title: 'Ivy Club',
};

export default function ImportClubPage() {
  return <Suspense fallback={null}><ClubImportView /></Suspense>;
}
