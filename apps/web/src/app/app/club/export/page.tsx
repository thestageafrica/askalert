import type { Metadata } from 'next';
import { ExportListView } from '../../../../components/club/export-showcase';

export const metadata: Metadata = {
  title: 'Ivy Club Export',
};

export default function ClubExportPage() {
  return <ExportListView />;
}
