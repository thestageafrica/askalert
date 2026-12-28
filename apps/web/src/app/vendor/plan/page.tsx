import type { Metadata } from 'next';
import { PlanHubView } from '../../../components/app/plan-hub';

export const metadata: Metadata = {
  title: 'Your plan',
};

export default function VendorPlanPage() {
  return <PlanHubView mode="vendor" />;
}
