import type { Metadata } from 'next';
import { PlugTrackView } from '../../../components/app/plug-track-view';

export const metadata: Metadata = {
  title: 'Plug Track',
};

export default function PlugPage() {
  return <PlugTrackView mode="vendor" />;
}
