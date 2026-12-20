/**
 * Unit PAY-6/HC-63: kiểm tra điều kiện chặn thu theo khoản tiền mặt mới nhất.
 * Jest chạy cho các nhánh checkout, báo nợ và đóng khiếu nại dùng chung chính sách.
 */
import { isCashAwaitingDecision, isCashDenied } from './cash-decision';

describe('isCashAwaitingDecision', () => {
  it.each([
    [null, false],
    [{ status: 'PENDING', cashDecision: null }, true],
    [{ status: 'FAILED', cashDecision: null }, true],
    [{ status: 'FAILED', cashDecision: 'UNPAID' }, false],
    [{ status: 'SUCCEEDED', cashDecision: 'PAID' }, false],
    [{ status: 'SUCCEEDED', cashDecision: null }, false],
  ] as const)('xét khoản tiền mặt %j', (cash, expected) => {
    expect(isCashAwaitingDecision(cash)).toBe(expected);
  });

  // Khoản còn trong 24 giờ xác nhận chưa có gì để admin kết luận.
  it('chỉ coi là bị phủ nhận khi khách đã trả lời chưa trả', () => {
    expect(isCashDenied({ status: 'PENDING', cashDecision: null })).toBe(false);
    expect(isCashDenied({ status: 'FAILED', cashDecision: null })).toBe(true);
    expect(isCashDenied({ status: 'FAILED', cashDecision: 'UNPAID' })).toBe(false);
  });
});
