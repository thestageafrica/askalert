export type { AdminUiRole as AdminRole } from '@askalert/db';
export {
  canApproveVendors,
  canInviteAdmins,
  canManageUsers,
  canReviewVendors,
  canSuspendUsers,
  canViewAuditLog,
} from '@askalert/db';

import type { AdminUiRole } from '@askalert/db';

export const roleLabels: Record<AdminUiRole, string> = {
  super_admin: 'Super admin',
  operations: 'Operations',
  finance: 'Finance',
  support: 'Support',
  read_only: 'Read-only',
  content_writer: 'Content writer',
};

/** Finance is given the money screens and nothing else. The server refuses the rest whatever is shown. */
const FINANCE_PAGES = ['/', '/payments', '/payouts', '/staged-payout', '/reports/fees', '/reports/request-cost', '/reports/wallets', '/notifications', '/club', '/pricing', '/usage-costs', '/disputes', '/plug', '/prize-draw', '/supply', '/security'];
export function mayOpenPage(role: AdminUiRole, path: string): boolean {
  // Everybody has their own profile. Who may see Security is a permission, checked by the server.
  if (path === '/profile' || path.startsWith('/profile/')) return true;
  // A writer has the Posts area and nothing else.
  if (role === 'content_writer') return path === '/posts' || path.startsWith('/posts/');
  if (path === '/posts' || path.startsWith('/posts/')) return role === 'super_admin';
  return role !== 'finance' || FINANCE_PAGES.some((page) => path === page || path.startsWith(`${page}/`));
}

/** Who records money by hand and sends an approved refund. */
export function canMoveMoney(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'finance';
}

export function canManageSettings(role: AdminUiRole): boolean {
  return role === 'super_admin';
}

/** Desk hours and escalation. Read-only staff can view, not save. */
export function canEditDeskSettings(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations' || role === 'support';
}

export function canEditUnitCosts(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations';
}

export function canGrantCredits(role: AdminUiRole): boolean {
  return role === 'super_admin';
}

export function canEditPublicPages(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations';
}

/** Prompt 45: catalog tree editor. */
export function canEditCatalog(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations';
}

/** Prompt 45: both super_admin and operations may publish catalog. */
export function canPublishCatalog(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations';
}

/** Prompt 45: geography tree editor. */
export function canEditGeography(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations';
}

/** Prompt 45: both super_admin and operations may publish geography. */
export function canPublishGeography(role: AdminUiRole): boolean {
  return role === 'super_admin' || role === 'operations';
}
