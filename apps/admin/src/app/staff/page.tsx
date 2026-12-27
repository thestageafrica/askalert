'use client';

import { StaffAdmin } from '../../components/staff/staff-admin';
import { useAdminStore } from '../../lib/admin-store';

export default function StaffPage() {
  const { role } = useAdminStore();
  if (role !== 'super_admin') {
    return <p className="text-sm font-semibold text-foreground">Only a super admin can manage staff.</p>;
  }
  return <StaffAdmin />;
}
