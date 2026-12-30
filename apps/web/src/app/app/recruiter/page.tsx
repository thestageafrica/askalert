import type { Metadata } from 'next';
import { RecruiterView } from '../../../components/app/recruiter-view';

export const metadata: Metadata = {
  title: 'Bring vendors',
};

export default function RecruiterPage() {
  return <RecruiterView />;
}
