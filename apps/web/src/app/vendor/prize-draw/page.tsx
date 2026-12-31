import type { Metadata } from 'next';
import { PrizeDrawView } from '../../../components/app/prize-draw-view';

export const metadata: Metadata = {
  title: 'Prize Draw',
};

export default function PrizeDrawPage() {
  return <PrizeDrawView mode="vendor" />;
}
