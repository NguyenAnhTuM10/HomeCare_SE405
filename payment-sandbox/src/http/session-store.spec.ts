/** Kiểm thử phiên HC-19 không bị mở lại khi IPN trễ đi qua mốc hết hạn lưu. */
import type { PaymentRequest } from '../domain/checkout';
import { SessionStore } from './session-store';

// Một URL mở lại ở mốc 30 phút vẫn nhận đúng phiên đang gửi IPN.
it('giữ mã giao dịch tới khi IPN đang gửi hoàn tất', async () => {
  jest.useFakeTimers();
  try {
    const store = new SessionStore();
    const payment: PaymentRequest = {
      tmnCode: 'HCDEMO01',
      txnRef: 'HC-19-TIME',
      amountVnd: 125_000,
      vnpAmount: '12500000',
      returnUrl: new URL('http://127.0.0.1/return'),
      orderInfo: 'Giao dịch thử',
      createDate: '20261207120000',
    };
    const session = store.open(payment);
    if (!session) throw new Error('Không mở được phiên thanh toán');
    session.completion = new Promise((resolve) => {
      setTimeout(() => resolve(payment.returnUrl), 30 * 60_000 + 1);
    });
    jest.advanceTimersByTime(30 * 60_000);
    expect(store.open(payment)).toBe(session);

    jest.advanceTimersByTime(1);
    await session.completion;
    expect(store.get(session.id)).toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});
