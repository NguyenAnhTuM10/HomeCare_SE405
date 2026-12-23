/** Kiểm thử phiên HC-19 không bị mở lại khi IPN trễ đi qua mốc hết hạn lưu. */
import type { PaymentRequest } from '../domain/checkout';
import { SessionStore } from './session-store';

const payment: PaymentRequest = {
  tmnCode: 'HCDEMO01',
  txnRef: 'HC-19-TIME',
  amountVnd: 125_000,
  vnpAmount: '12500000',
  returnUrl: new URL('http://127.0.0.1/return'),
  orderInfo: 'Giao dịch thử',
  createDate: '20261207120000',
};

// Một URL mở lại ở mốc 30 phút vẫn nhận đúng phiên đang gửi IPN.
it('giữ mã giao dịch tới khi IPN đang gửi hoàn tất', async () => {
  jest.useFakeTimers();
  try {
    const store = new SessionStore();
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

// Cùng mã giao dịch chỉ đổi được đích quay về cho tới lúc cổng chốt kết quả.
it('dùng đích mới trước khi chốt và giữ lại đích đó sau khi chốt', () => {
  const store = new SessionStore();
  const session = store.open({ ...payment });
  if (!session) throw new Error('Không mở được phiên thanh toán');
  const returnUrl = new URL('http://127.0.0.1/return-new');

  expect(store.open({ ...payment, returnUrl })).toBe(session);
  expect(session.payment.returnUrl).toBe(returnUrl);

  session.completion = Promise.resolve(returnUrl);
  expect(store.open(payment)).toBe(session);
  expect(session.payment.returnUrl).toBe(returnUrl);
});

// Chặn URL mang dữ liệu khác trước khi nó có thể đổi đích của phiên đang mở.
it.each([
  { vnpAmount: '12600000', amountVnd: 126_000 },
  { orderInfo: 'Giao dịch khác' },
  { createDate: '20261207120001' },
])('từ chối mở lại phiên khi thay đổi %j', (changed) => {
  const store = new SessionStore();
  const session = store.open({ ...payment });
  const returnUrl = new URL('http://127.0.0.1/return-new');

  expect(store.open({ ...payment, ...changed, returnUrl })).toBeUndefined();
  expect(session?.payment.returnUrl).toBe(payment.returnUrl);
});
