/**
 * Unit service HC-126/HC-128: kiểm cùng dữ liệu có chữ ký qua IPN, return và QueryDR.
 * Jest dùng provider mock thật, thay phần lưu trữ để kiểm PAY-7 khi không có PostgreSQL.
 */
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PaymentsController } from '../controller/payments.controller';
import { randomUUID } from 'node:crypto';
import { signVnpParams } from '@homecare/shared';
import type { AppConfig } from '../../../common/config/app-config';
import { MockVnpayProvider } from '../provider/mock-vnpay.provider';
import { BookingSettlementService } from './booking-settlement.service';
import { TopUpSettlementService } from './top-up-settlement.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { PaymentReturnService } from './payment-return.service';
import { PaymentReconcileService } from './payment-reconcile.service';

const secret = 'dev-test-hc126';
const amount = 100000;
const txnRef = 'HC126';
const charge = { outcome: 'paid', code: '00', amount, providerTxnNo: '126' } as const;
function callback(extra: Record<string, string> = {}) {
  const fields = {
    vnp_TxnRef: txnRef,
    vnp_TmnCode: 'HCDEMO01',
    vnp_Amount: String(amount * 100),
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: charge.providerTxnNo,
    ...extra,
  };
  return { ...fields, vnp_SecureHash: signVnpParams(fields, secret) };
}

function setup(paid = false) {
  const provider = new MockVnpayProvider({
    get: (key: string) => (key === 'VNPAY_TMN_CODE' ? 'HCDEMO01' : secret),
  } as unknown as AppConfig);
  const row = {
    id: randomUUID(),
    bookingId: randomUUID(),
    debtId: null,
    status: 'EXPIRED',
    amount,
    expiresAt: new Date(0),
  };
  const events: unknown[] = [],
    mismatches: unknown[] = [],
    outbox: unknown[] = [],
    audit: unknown[] = [];
  const dependencies = [
    { $transaction: (run: (tx: object) => unknown) => run({}) },
    {
      recordCallback: (kind: string) => events.push(kind),
      linkCallback: jest.fn(),
      findGatewayByReference: (ref: string) => (ref === txnRef ? row : null),
      lockById: () => row,
      lockTopUp: () => null,
      update: (_id: string, data: object) => Object.assign(row, data),
      recordMismatch: (data: unknown) => mismatches.push(data),
    },
    {
      getWorkflowContext: () => ({ customerId: randomUUID() }),
      getPaymentContext: () => ({
        status: 'WORK_DONE',
        paymentStatus: paid ? 'PAID' : 'UNPAID',
      }),
    },
    { transition: jest.fn() },
    { record: (data: unknown) => audit.push(data) },
    { enqueue: (_tx: unknown, data: unknown) => outbox.push(data) },
    { settlePayment: () => 'complete' },
    {},
    {},
  ] as const;
  // Dùng service tất toán thật và giữ các mock lưu trữ để các ca vẫn kiểm cùng hành vi.
  const [
    prisma,
    payments,
    bookings,
    transitions,
    auditService,
    outboxService,
    debts,
    ledger,
    dispatch,
  ] = dependencies;
  const bookingSettlement = new BookingSettlementService(
    ...([
      payments,
      bookings,
      transitions,
      debts,
      auditService,
      outboxService,
    ] as unknown as ConstructorParameters<typeof BookingSettlementService>),
  );
  const topUpSettlement = new TopUpSettlementService(
    ...([
      payments,
      ledger,
      dispatch,
      auditService,
      outboxService,
    ] as unknown as ConstructorParameters<typeof TopUpSettlementService>),
  );
  const service = new PaymentSettlementService(
    ...([
      prisma,
      payments,
      bookings,
      bookingSettlement,
      topUpSettlement,
      provider,
    ] as unknown as ConstructorParameters<typeof PaymentSettlementService>),
  );
  return {
    service,
    provider,
    row,
    events,
    mismatches,
    outbox,
    audit,
    returns: new PaymentReturnService(service),
  };
}

// ADR-0003: dữ liệu không được ký và tham số lặp không được tạo đường quay về.
it('rejects unsigned navigation fields, bad signatures, duplicate fields and unknown references', async () => {
  const { row, events, returns } = setup();
  const valid = callback();
  for (const query of [
    { ...valid, url: 'https://foreign.test' },
    { ...valid, redirect: 'https://foreign.test' },
    { ...valid, vnp_TxnRef: [txnRef, txnRef] },
    { ...valid, vnp_SecureHash: 'bad' },
    callback({ vnp_TxnRef: 'UNKNOWN' }),
  ]) {
    expect(await returns.render(query)).not.toMatch(/homecare:|refresh|foreign/i);
  }
  expect(events).toEqual(Array(5).fill('return'));
  expect(row.status).toBe('EXPIRED');
});

// PAY-7: kết quả đã ghi quyết định trang quay về, không hiển thị trường do trình duyệt gửi lên.
it.each(['ipn', 'return'] as const)('accepts late %s once across all sources', async (source) => {
  const { service, returns, row, audit, outbox, mismatches } = setup();
  const signed = callback({ vnp_OrderInfo: '<script>foreign</script>' });
  expect(await service.callback(signed, source)).toMatchObject({
    outcome: 'applied',
    status: 'SUCCEEDED',
  });
  const page = await returns.render(signed);
  expect(page).toContain('bookingId=' + row.bookingId);
  expect(page).toContain('Thanh toán thành công');
  expect(page).not.toMatch(/<script|foreign/);
  expect(await service.reconcile(txnRef, charge)).toMatchObject({ outcome: 'ignored' });
  expect(audit).toHaveLength(1);
  expect(outbox).toHaveLength(1);
  expect(mismatches).toHaveLength(0);
});

// ADR-0009: khoản đã trả không được hoàn tất hoặc phát sự kiện thêm.
it('records the second debit without updating the payment', async () => {
  const { service, row, mismatches, outbox } = setup(true);
  expect(await service.reconcile(txnRef, charge)).toMatchObject({ outcome: 'double_payment' });
  expect(row.status).toBe('EXPIRED');
  expect(outbox).toHaveLength(0);
  expect(mismatches).toMatchObject([
    { kind: 'DOUBLE_PAYMENT', source: 'reconcile', targetId: row.id, providerTransactionNo: '126' },
  ]);
});

// HC-128: một lỗi mạng không cản trở việc hỏi và xử lý những lượt tiếp theo.
it('continues a batch after errors and only settles a verified debit', async () => {
  const { provider, row, service, mismatches, outbox } = setup();
  const spy = jest
    .spyOn(provider, 'queryTransaction')
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ outcome: 'unknown', code: '99' })
    .mockResolvedValueOnce({ outcome: 'not_paid', code: '01' })
    .mockResolvedValueOnce({ ...charge, outcome: 'review', code: '07' })
    .mockResolvedValueOnce({ ...charge, amount: amount + 1 })
    .mockResolvedValueOnce(charge);
  const attempts = {
    candidates: () => Array.from({ length: 6 }, () => ({ txnRef, createdAt: new Date() })),
    claim: () => true,
  };
  const scan = new PaymentReconcileService(
    attempts as unknown as ConstructorParameters<typeof PaymentReconcileService>[0],
    service,
    provider,
  );
  await scan.scan();
  expect(spy).toHaveBeenCalledTimes(6);
  expect(row.status).toBe('SUCCEEDED');
  expect(mismatches).toMatchObject([{ kind: 'REVIEW' }, { kind: 'AMOUNT' }]);
  expect(outbox).toHaveLength(1);
});

// HC-126: đi qua bộ phân tích query thật của Express và header của Nest, không cần hạ tầng e2e.
it('serves protected HTML over HTTP and rejects duplicate query keys', async () => {
  const { returns, row } = setup();
  const moduleRef = await Test.createTestingModule({
    controllers: [PaymentsController],
    providers: [{ provide: PaymentReturnService, useValue: returns }],
  })
    .useMocker(() => ({}))
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  try {
    await app.init();
    const visit = () => request(app.getHttpServer()).get('/payments/vnpay/return');
    const signed = callback({ vnp_OrderInfo: 'foreign-marker' });
    // Hai lần query(object) sẽ gộp khóa, nên gửi chuỗi có hai trường trùng thật.
    const duplicate = new URLSearchParams(signed);
    duplicate.append('vnp_TxnRef', txnRef);
    const rejected = await visit().query(duplicate.toString()).expect(200);
    expect(rejected.text).not.toMatch(/homecare:|refresh|foreign-marker/i);
    expect(row.status).toBe('EXPIRED');
    const valid = await visit()
      .query(signed)
      .expect(200)
      .expect('Content-Type', /text\/html/)
      .expect('Cache-Control', 'no-store')
      .expect('Referrer-Policy', 'no-referrer')
      .expect('Content-Security-Policy', /default-src 'none'/);
    expect(valid.text).not.toMatch(/<script|foreign-marker/i);
    expect(valid.text).toContain('bookingId=' + row.bookingId);
    expect(row.status).toBe('SUCCEEDED');
  } finally {
    await app.close();
  }
});
