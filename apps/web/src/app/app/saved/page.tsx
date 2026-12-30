import { Suspense } from 'react';
import { SavedVendorsView } from '../../../components/app/saved-vendors-view';

export default function SavedVendorsPage() {
  return (
    <Suspense fallback={null}>
      <SavedVendorsView />
    </Suspense>
  );
}
