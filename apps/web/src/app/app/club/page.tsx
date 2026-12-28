import type { Metadata } from 'next';
import { ClubImportView } from '../../../components/app/club-import-view';

export const metadata: Metadata = {
  title: 'Ivy Club: Import',
};

export default function ImportClubPage() {
  return <ClubImportView />;
}
