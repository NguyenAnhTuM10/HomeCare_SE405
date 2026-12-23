// Unit test cho cửa sổ khiếu nại HC-63 (luật 5.8): 24 giờ mọi loại, 7 ngày chỉ WARRANTY_REDO cho sửa chữa.
import type { DisputeKind, ServiceDomain } from '@homecare/shared';
import { assertCanOpenDispute, assertRedoAllowed } from './dispute-window.policy';

const HOUR = 3_600_000;
const now = new Date('2026-12-18T00:00:00Z');
const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);

const open = (
  hoursAgo: number | null,
  kind: DisputeKind,
  serviceDomain: ServiceDomain = 'REPAIR',
  status: 'COMPLETED' | 'WORK_DONE' = 'COMPLETED',
) =>
  assertCanOpenDispute({
    status,
    serviceDomain,
    completedAt: hoursAgo === null ? null : ago(hoursAgo),
    kind,
    now,
  });

describe('assertCanOpenDispute', () => {
  it('allows any kind within 24 hours', () => {
    expect(() => open(23, 'DAMAGE', 'CLEANING')).not.toThrow();
    expect(() => open(24, 'OTHER')).not.toThrow();
  });

  // Ví dụ của AC2: sửa chữa quá 24 giờ nhưng chưa quá 7 ngày chỉ nhận WARRANTY_REDO.
  it('allows only WARRANTY_REDO on repair between 24 hours and 7 days', () => {
    expect(() => open(25, 'WARRANTY_REDO')).not.toThrow();
    expect(() => open(24 * 7, 'WARRANTY_REDO')).not.toThrow();
    expect(() => open(25, 'DAMAGE')).toThrow(
      expect.objectContaining({ code: 'DISPUTE_WINDOW_CLOSED' }) as Error,
    );
  });

  it('closes the window for cleaning after 24 hours and for everything after 7 days', () => {
    expect(() => open(25, 'WARRANTY_REDO', 'CLEANING')).toThrow(
      expect.objectContaining({ code: 'DISPUTE_WINDOW_CLOSED', status: 409 }) as Error,
    );
    expect(() => open(24 * 7 + 1, 'WARRANTY_REDO')).toThrow(
      expect.objectContaining({ code: 'DISPUTE_WINDOW_CLOSED' }) as Error,
    );
  });

  // Spec resale 6.1: lịch kiểm định khiếu nại được trong 24 giờ, nhưng không có "làm lại" miễn phí.
  it('refuses the free redo on an inspection booking', () => {
    expect(() => open(1, 'SERVICE_QUALITY', 'INSPECTION')).not.toThrow();
    expect(() => open(1, 'DAMAGE', 'INSPECTION')).not.toThrow();
    const notAllowed = expect.objectContaining({
      code: 'DISPUTE_NOT_ALLOWED',
      status: 409,
    }) as Error;
    expect(() => open(1, 'WARRANTY_REDO', 'INSPECTION')).toThrow(notAllowed);
    expect(() => assertRedoAllowed('INSPECTION')).toThrow(notAllowed);
    for (const domain of ['CLEANING', 'REPAIR', 'APPLIANCE'] as const) {
      expect(() => assertRedoAllowed(domain)).not.toThrow();
    }
  });

  it('rejects a booking that is not completed and fails closed without a completion time', () => {
    expect(() => open(1, 'OTHER', 'REPAIR', 'WORK_DONE')).toThrow(
      expect.objectContaining({ code: 'DISPUTE_NOT_ALLOWED', status: 409 }) as Error,
    );
    expect(() => open(null, 'OTHER')).toThrow(
      expect.objectContaining({ code: 'DISPUTE_WINDOW_CLOSED' }) as Error,
    );
  });
});
