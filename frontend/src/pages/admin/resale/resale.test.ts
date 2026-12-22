/**
 * Luật của trang quản trị đồ cũ (docs/specs/resale.md mục 5, 6.6, 7). Viết từ spec trước khi có thân hàm.
 */
import {
  adminResaleReasonSchema,
  adminResaleResolveSchema,
  adminResaleRestoreSchema,
} from '@homecare/shared';
import { describe, expect, it } from 'vitest';
import {
  decisionRequest,
  decisions,
  listingDecisions,
  listingLabel,
  rate,
  reasonValid,
  reportDecisions,
  resaleErrorMessage,
} from './resale';

const target = { listingId: 'tin', sellerId: 'nguoi-ban', reportId: 'bao-cao' };
const seller = { id: 'nguoi-ban', name: 'Lan', blocked: false };

describe('quản trị đồ cũ', () => {
  it.each([
    [{ status: 'PUBLISHED', hiddenReason: null, suspended: false }, 'Đang đăng'],
    [{ status: 'PUBLISHED', hiddenReason: null, suspended: true }, 'Đang bị treo · Đang đăng'],
    [{ status: 'HIDDEN', hiddenReason: 'SOLD', suspended: false }, 'Đã ẩn · đã bán'],
    [{ status: 'HIDDEN', hiddenReason: 'PAUSED', suspended: false }, 'Đã ẩn · tạm ngưng'],
    [{ status: 'HIDDEN', hiddenReason: 'EXPIRED', suspended: false }, 'Đã ẩn · hết hạn phiếu'],
    [{ status: 'HIDDEN', hiddenReason: 'BLOCKED', suspended: false }, 'Đã ẩn · người bán bị khóa'],
    [{ status: 'BLOCKED', hiddenReason: null, suspended: false }, 'Không đạt'],
  ] as const)('nhãn của tin %o', (listing, label) => {
    expect(listingLabel(listing)).toBe(label);
  });

  it('chỉ cho nút hợp với trạng thái', () => {
    expect(listingDecisions({ suspended: false, seller })).toEqual(['suspend', 'block']);
    expect(listingDecisions({ suspended: true, seller: { ...seller, blocked: true } })).toEqual([
      'restore',
      'unblock',
    ]);
    expect(reportDecisions({ status: 'OPEN' })).toEqual(['uphold', 'dismiss']);
    expect(reportDecisions({ status: 'ACTIONED' })).toEqual([]);
    expect(reportDecisions({ status: 'DISMISSED' })).toEqual([]);
  });

  // Mục 7: body phải qua được đúng schema server dùng, kể cả `.strict()`.
  it('gửi đúng đường dẫn và nội dung cho từng quyết định', () => {
    const reason = '  Ảnh không khớp  ';
    const send = (kind: keyof typeof decisions, invalidate = false) =>
      decisionRequest(kind, target, reason, invalidate);
    for (const [kind, path] of [
      ['suspend', '/admin/resale/listings/tin/suspend'],
      ['block', '/admin/resale/users/nguoi-ban/block'],
      ['unblock', '/admin/resale/users/nguoi-ban/unblock'],
    ] as const) {
      expect(send(kind, true).path).toBe(path);
      expect(adminResaleReasonSchema.parse(send(kind, true).body)).toEqual({
        reason: 'Ảnh không khớp',
      });
    }
    expect(send('restore', true)).toEqual({
      path: '/admin/resale/listings/tin/restore',
      body: { reason: 'Ảnh không khớp', invalidateReport: true },
    });
    expect(adminResaleRestoreSchema.safeParse(send('restore').body).success).toBe(true);
    const uphold = send('uphold', true);
    expect(uphold.path).toBe('/admin/resale/reports/bao-cao/resolve');
    expect(adminResaleResolveSchema.parse(uphold.body)).toEqual({
      outcome: 'SUSPEND',
      invalidateReport: true,
      reason: 'Ảnh không khớp',
    });
    // Bác thì không được kèm vô hiệu phiếu, dù ô chọn còn giữ giá trị cũ.
    expect(adminResaleResolveSchema.parse(send('dismiss', true).body)).toEqual({
      outcome: 'DISMISS',
      invalidateReport: false,
      reason: 'Ảnh không khớp',
    });
  });

  it('bắt lý do từ 5 ký tự', () => {
    expect(reasonValid('   abcd   ')).toBe(false);
    expect(reasonValid('Giả mạo')).toBe(true);
    expect(reasonValid('a'.repeat(501))).toBe(false);
  });

  it('tính tỷ lệ và không chia cho 0', () => {
    expect(rate(1, 4)).toBe('25%');
    expect(rate(1, 3)).toBe('33%');
    expect(rate(0, 5)).toBe('0%');
    expect(rate(0, 0)).toBe('Chưa có');
  });

  it('dịch mã lỗi', () => {
    expect(resaleErrorMessage('RESALE_INVALID_TRANSITION')).toContain('đã thay đổi');
    expect(resaleErrorMessage('NOT_FOUND')).toContain('Không tìm thấy');
    expect(resaleErrorMessage(undefined)).toContain('thử lại');
  });
});
