import type { Metadata } from 'next';
import { ChannelLanding } from '../../components/public/channel-landing';

export const metadata: Metadata = { title: 'AskAlert on WhatsApp', description: 'News and tips from AskAlert on WhatsApp.', robots: { index: false } };

export default function CommunityPage() {
  return <ChannelLanding kind="community" />;
}
