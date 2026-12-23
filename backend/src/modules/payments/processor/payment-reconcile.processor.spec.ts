/**
 * Unit HC-128: hai worker dùng chung một mã job cho mỗi khoảng thời gian.
 * Jest thay Redis bằng hàng đợi ghi nhận lệnh để kiểm lịch và dừng timer.
 */
import type { Queue } from 'bullmq';
import type { AppConfig } from '../../../common/config/app-config';
import { PaymentReconcileScheduler } from './payment-reconcile.processor';

// HC-128: chỉ role worker đặt lịch, API không được gọi QueryDR.
it.each(['api', 'worker'])('schedules by time bucket for %s', async (role) => {
  jest.useFakeTimers({ now: 10000 });
  const add = jest.fn().mockResolvedValue({});
  const queue = { name: 'payments-reconcile', add } as unknown as Queue;
  const config = {
    get: (key: string) => (key === 'APP_ROLE' ? role : 5000),
  } as unknown as AppConfig;
  const workers = [
    new PaymentReconcileScheduler(config, queue),
    new PaymentReconcileScheduler(config, queue),
  ];
  try {
    workers.forEach((w) => w.onModuleInit());
    await jest.advanceTimersByTimeAsync(10000);
    workers.forEach((w) => w.onModuleDestroy());
    await jest.advanceTimersByTimeAsync(5000);
    const ids = add.mock.calls.map((call) => call[2].jobId);
    expect(ids).toEqual(
      role === 'worker'
        ? [
            'payment.reconcile.3',
            'payment.reconcile.3',
            'payment.reconcile.4',
            'payment.reconcile.4',
          ]
        : [],
    );
  } finally {
    jest.useRealTimers();
  }
});
