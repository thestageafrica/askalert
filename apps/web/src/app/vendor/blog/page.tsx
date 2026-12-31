import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BlogView } from '../../../components/app/blog-view';

export const metadata: Metadata = { title: 'Blog and updates' };

export default function BlogPage() {
  return <Suspense fallback={null}><BlogView mode="vendor" /></Suspense>;
}
