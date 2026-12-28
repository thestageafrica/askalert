import type { Metadata } from 'next';
import { ClubExportView } from '../../../components/app/club-export-view';

export const metadata: Metadata = {
  title: 'Ivy Club: Export',
};

export default function ExportClubPage() {
  return <ClubExportView />;
}
