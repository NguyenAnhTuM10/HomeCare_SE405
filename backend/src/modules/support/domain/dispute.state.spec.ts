// Unit test (không cần DB) cho bảng trạng thái khiếu nại HC-63: duyệt mọi cặp (from, to).
import { DISPUTE_STATUSES, type DisputeStatus } from '@homecare/shared';
import { assertDisputeTransition, canTransitionDispute } from './dispute.state';

const allowed = new Set([
  'OPEN:REVIEWING',
  'REVIEWING:RESOLVED',
  'REVIEWING:REJECTED',
  'OPEN:REJECTED',
]);

describe('dispute state table', () => {
  // Duyệt toàn bộ 16 cặp: chỉ 4 cặp trong luật được phép, còn lại bị từ chối 409.
  for (const from of DISPUTE_STATUSES) {
    for (const to of DISPUTE_STATUSES) {
      const ok = allowed.has(`${from}:${to}`);
      it(`${from} -> ${to} ${ok ? 'is allowed' : 'is rejected with 409'}`, () => {
        expect(canTransitionDispute(from as DisputeStatus, to as DisputeStatus)).toBe(ok);
        if (ok) {
          expect(() => assertDisputeTransition(from, to)).not.toThrow();
        } else {
          expect(() => assertDisputeTransition(from, to)).toThrow(
            expect.objectContaining({
              code: 'DISPUTE_INVALID_TRANSITION',
              status: 409,
            }) as Error,
          );
        }
      });
    }
  }
});
