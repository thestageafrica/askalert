import { describe, expect, it } from 'vitest';
import { approvalsSchema, needsApproval, openRequest, trailLines, type ApprovalRequest } from './payout-approval';

const request: ApprovalRequest = {
  id: 'r1', payout_id: 'p1', status: 'waiting', method: 'manual', amount_minor: 20_000_000, fee_minor: 5000,
  requested_by: 'Ada', requested_at: '2027-01-05T09:00:00Z', expires_at: '2027-01-07T09:00:00Z', decided_by: null,
  decided_at: null, reason: null, vendor_code: 'VN-000001', settlement_state: 'clear', bank_verified: true,
  account_last4: '0000', mine: false, can_approve: true, can_cancel: false,
};
const approvals = approvalsSchema.parse({ enabled: true, threshold_minor: 10_000_000, expiry_hours: 48, requests: [request] });

describe('second approval', () => {
  it('asks only at or above the threshold while switched on', () => {
    expect(needsApproval(approvals, 10_000_000)).toBe(true);
    expect(needsApproval(approvals, 9_999_999)).toBe(false);
    expect(needsApproval({ ...approvals, enabled: false }, 20_000_000)).toBe(false);
    expect(needsApproval(null, 20_000_000)).toBe(false);
  });

  it('finds the waiting request and tells the trail', () => {
    expect(openRequest(approvals, 'p1')?.id).toBe('r1');
    expect(openRequest(approvals, 'p2')).toBeUndefined();
    const lines = trailLines({ ...request, status: 'rejected', decided_by: 'Bo', decided_at: '2027-01-05T10:00:00Z', reason: 'wrong account' });
    expect(lines[0]).toContain('Requested by Ada');
    expect(lines[1]).toMatch(/^Rejected by Bo.*wrong account$/);
    expect(trailLines({ ...request, status: 'void', reason: 'bank_account_changed' })[1]).toContain('bank account changed');
  });
});
