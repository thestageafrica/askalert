'use client';

import { VisitPhotoLog } from '../../components/visit-photo-log';
import { VisitPhotoReportsDesk } from '../../components/visit-photo-panels';

export default function VisitPhotosPage() {
  return (
    <div className="space-y-6">
      <VisitPhotoReportsDesk />
      <VisitPhotoLog />
    </div>
  );
}
