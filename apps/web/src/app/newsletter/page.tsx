import type { Metadata } from 'next';
import { NewsletterConfirm } from '../../components/site/newsletter-confirm';

export const metadata: Metadata = {
  title: 'Confirm your email',
  robots: { index: false, follow: false },
};

export default function NewsletterPage() {
  return <NewsletterConfirm />;
}
