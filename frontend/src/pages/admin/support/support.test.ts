/**
 * HC-78: kiểm tra quy tắc của /admin/disputes và /support/tickets.
 * Không cần máy chủ cho các tình huống xung đột và trùng tin.
 */
import { describe, it, expect } from 'vitest';
import { actionsFor, errorMessage, mergeMessages, resolution } from './support';

describe('HC-78', () => {
  // Câu báo lỗi phải giải thích đúng giới hạn khi server đã giữ khoản hoàn.
  it('hiển thị hướng dẫn gửi lại khi gặp 409', () => {
    expect(errorMessage('DISPUTE_REFUND_IN_PROGRESS')).toBe(
      'Khoản hoàn đang được xử lý — chỉ có thể gửi lại đúng số tiền đã chọn',
    );
  });
  // Phân biệt lỗi thanh toán, trạng thái và dữ liệu nhập.
  it.each([
    ['DISPUTE_INVALID_TRANSITION', 'Trạng thái'],
    ['DISPUTE_CASH_DECISION_REQUIRED', 'Cần kết luận'],
    ['PAYMENT_NOT_ALLOWED', 'kết quả mới nhất'],
    ['REFUND_AMOUNT_EXCEEDED', 'vượt quá'],
    ['REFUND_NOT_ALLOWED', 'Không thể hoàn'],
    ['VALIDATION_FAILED', 'không hợp lệ'],
    ['UNKNOWN', 'thử lại'],
  ])('dịch mã %s', (code, text) => {
    expect(errorMessage(code)).toContain(text);
  });
  // Chỉ được nhận khi đang chờ và giải quyết sau khi nhận.
  it.each([
    ['OPEN', true, false, true],
    ['REVIEWING', false, true, true],
    ['RESOLVED', false, false, false],
    ['REJECTED', false, false, false],
  ] as const)('nút cho %s', (status, review, resolve, reject) => {
    expect(actionsFor({ status, outcome: null, cash: null })).toEqual({
      review,
      resolve,
      reject,
      locked: false,
      cashDecision: false,
      cashPending: false,
    });
  });
  // Không được từ chối khi tiền có thể đã ra khỏi cổng.
  it('khóa khoản hoàn đang xử lý', () => {
    expect(actionsFor({ status: 'REVIEWING', outcome: 'REFUND', cash: null })).toEqual({
      review: false,
      resolve: true,
      reject: false,
      locked: true,
      cashDecision: false,
      cashPending: false,
    });
  });
  // Ca gộp vẫn mở sau kết luận; khiếu nại riêng hết thao tác khi server đã đóng.
  it('khóa đóng khiếu nại cho tới khi có kết luận tiền mặt', () => {
    const cash = {
      paymentId: 'p',
      amount: 10000,
      collectedAt: '2026-12-20T10:30:00Z',
      decision: null,
    };
    expect(actionsFor({ status: 'OPEN', outcome: null, cash })).toMatchObject({
      review: true,
      resolve: false,
      reject: false,
      cashDecision: false,
      cashPending: true,
    });
    expect(actionsFor({ status: 'REVIEWING', outcome: null, cash })).toMatchObject({
      review: false,
      resolve: false,
      reject: false,
      cashDecision: true,
    });
    expect(
      actionsFor({ status: 'REVIEWING', outcome: null, cash: { ...cash, decision: 'UNPAID' } }),
    ).toMatchObject({
      resolve: true,
      reject: true,
      cashDecision: false,
      cashPending: false,
    });
    expect(
      actionsFor({ status: 'RESOLVED', outcome: 'CASH_PAID', cash: { ...cash, decision: 'PAID' } }),
    ).toMatchObject({
      resolve: false,
      reject: false,
      cashDecision: false,
      cashPending: false,
    });
  });
  // Chặn số tiền sai trước khi gửi cho máy chủ.
  it.each(['', '0', '-2', '1.5', '1e3', '2147483648'])('loại số tiền %s', (amount) => {
    expect(resolution('REFUND', amount, 'Lỗi dịch vụ').success).toBe(false);
  });
  // Không gửi số tiền cũ khi đổi phương án.
  it('chuẩn hóa ghi chú và số tiền theo quyết định', () => {
    expect(resolution('REFUND', '12000', ' hoàn ').data).toEqual({
      outcome: 'REFUND',
      refundAmount: 12000,
      note: 'hoàn',
    });
    expect(resolution('REDO', '12000', 'sửa').data).toEqual({ outcome: 'REDO', note: 'sửa' });
    expect(resolution('NO_ACTION', '', '   ').success).toBe(false);
    expect(resolution('REFUND', '100', ' ').success).toBe(false);
  });
  // Tin tới qua REST và socket chỉ xuất hiện một lần, tin mới nhất đứng đầu trang API.
  it('gộp sự kiện trùng và đến sai thứ tự', () => {
    const message = {
      id: 'a',
      ticketId: 't',
      senderKind: 'CUSTOMER' as const,
      createdAt: '2026-01-02T10:00:00Z',
      body: 'Xin chào',
    };
    const older = { ...message, id: 'b', createdAt: '2026-01-01T10:00:00Z' };
    expect(mergeMessages(mergeMessages([message], older), { ...message })).toEqual([
      message,
      older,
    ]);
  });
});
