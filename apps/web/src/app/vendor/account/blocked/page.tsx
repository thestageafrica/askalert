import type { Metadata } from 'next';
import { BlockedListView } from '../../../../components/chat/blocked-list-view';

export const metadata: Metadata = {
  title: 'Blocked people',
};

export default function BlockedPeoplePage() {
  return <BlockedListView mode="vendor" />;
}
