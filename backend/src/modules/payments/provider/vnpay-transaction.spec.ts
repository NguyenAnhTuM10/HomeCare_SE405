/**
 * Unit test lớp provider HC-127/HC-128: hai lệnh refund và querydr của VNPay 2.1.0 (ADR-0003, ADR-0009).
 * Kiểm nội dung gửi đi, chữ ký và cách đọc phản hồi bằng fetch giả, không cần mạng hay database.
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import {
  signVnpFields,
  VNP_QUERYDR_RESPONSE_FIELDS,
  VNP_REFUND_RESPONSE_FIELDS,
} from '@homecare/shared';
import type { AppConfig } from '../../../common/config/app-config';
import { MockVnpayProvider } from './mock-vnpay.provider';
import { GatewayRefundRejectedError, type GatewayRefund } from './payment-provider';
import { VnpayProvider } from './vnpay.provider';

jest.mock('node:crypto', () => {
  const actual = jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return { ...actual, randomUUID: jest.fn(actual.randomUUID) };
});

const SECRET = 'unit-test-vnpay-secret';
const API_URL = 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
const values: Record<string, string | undefined> = {
  VNPAY_HASH_SECRET: SECRET,
  VNPAY_TMN_CODE: 'TESTVNP1',
  VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
};
const config = (override: Record<string, string> = {}) =>
  ({ get: (key: string) => ({ ...values, ...override })[key] }) as unknown as AppConfig;

// 09:30:15 ngày 23/12 giờ Việt Nam.
const NOW = new Date('2026-12-23T02:30:15Z');
const refund: GatewayRefund = {
  refundId: '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  txnRef: 'TXN127ABC',
  providerTxnNo: '14123456',
  amount: 195_000,
  paidAmount: 195_000,
  transactionDate: new Date('2026-12-22T03:00:00Z'),
  createBy: '0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000',
};
const query = {
  txnRef: 'TXN127ABC',
  createdAt: refund.transactionDate,
  providerTxnNo: '14123456',
};

/*
 * Bốn chữ ký mong đợi được tính ngoài code, không dùng helper của dự án:
 *   printf '%s' "$DATA" | openssl dgst -sha512 -hmac 'unit-test-vnpay-secret'
 * với DATA là các trường nối bằng '|' đúng thứ tự trong tài liệu VNPay:
 * refund gửi:  0199a1b2c3d47e5f8a9b0c1d2e3f4a5b|2.1.0|refund|TESTVNP1|02|TXN127ABC|19500000|14123456|
 *              20261222100000|0199aaaabbbb7ccc8dddeeeeffff0000|20261223093015|127.0.0.1|Hoan tien giao dich TXN127ABC
 * querydr gửi: 11111111222243338444555555555555|2.1.0|querydr|TESTVNP1|TXN127ABC|20261222100000|
 *              20261223093015|127.0.0.1|Truy van giao dich TXN127ABC
 * refund nhận: RESP0001|refund|00|Success|TESTVNP1|TXN127ABC|19500000|NCB|20261223093016|14123999|02|05|
 *              Hoan tien giao dich TXN127ABC
 * querydr nhận (hai trường khuyến mại vắng mặt ký thành chuỗi rỗng):
 *              RESP0002|querydr|00|Success|TESTVNP1|TXN127ABC|19500000|NCB|20261222100105|14123456|01|00|
 *              Thanh toan lich HC-1||
 */
const REFUND_REQUEST_HASH =
  '4a81f9410266bd58fc83e867b1121538cd7ee4f5fe8b084ef4dffaba83cf0f7daf0ed5c21456e712304e1dd26d9e542f4f85482d80a8de6d9654c9adaa4fe90c';
const QUERY_REQUEST_HASH =
  '50519f3782f26b253de53cc50d34a5002cd98ca5fb4696f870de870253109e44ed6ec796bffd8c7cda2ac30c9fb4297e48fcfbc514ecf67507cb383d23401cb3';
const REFUND_RESPONSE_HASH =
  '69fab9e7a2e957bf326b3c1b2fa51fff6b9d5a5abf46a31cf5aa4e1d8d199fafc2a85dcf824682c1cffe834a5de4fae2a32eabcff91235a9c92b6827c7a0e336';
const QUERY_RESPONSE_HASH =
  '732d672c5bee40a8cced2e40d2b5f9835602a2517046d809fc432a75461b2f24edd26cec773994b4656c99e418d2ddcdf6f5cef38797290b1bd37b835412b098';

const refundAnswer = {
  vnp_ResponseId: 'RESP0001',
  vnp_Command: 'refund',
  vnp_ResponseCode: '00',
  vnp_Message: 'Success',
  vnp_TmnCode: 'TESTVNP1',
  vnp_TxnRef: 'TXN127ABC',
  vnp_Amount: '19500000',
  vnp_BankCode: 'NCB',
  vnp_PayDate: '20261223093016',
  vnp_TransactionNo: '14123999',
  vnp_TransactionType: '02',
  vnp_TransactionStatus: '05',
  vnp_OrderInfo: 'Hoan tien giao dich TXN127ABC',
};
const queryAnswer = {
  vnp_ResponseId: 'RESP0002',
  vnp_Command: 'querydr',
  vnp_ResponseCode: '00',
  vnp_Message: 'Success',
  vnp_TmnCode: 'TESTVNP1',
  vnp_TxnRef: 'TXN127ABC',
  vnp_Amount: '19500000',
  vnp_BankCode: 'NCB',
  vnp_PayDate: '20261222100105',
  vnp_TransactionNo: '14123456',
  vnp_TransactionType: '01',
  vnp_TransactionStatus: '00',
  vnp_OrderInfo: 'Thanh toan lich HC-1',
};

type Answer = Record<string, string>;
const signed = (answer: Answer, fields: readonly string[], secret = SECRET): Answer => ({
  ...answer,
  vnp_SecureHash: signVnpFields(answer, fields, secret),
});
const signedRefund = (override: Answer = {}) =>
  signed({ ...refundAnswer, ...override }, VNP_REFUND_RESPONSE_FIELDS);
const signedQuery = (override: Answer = {}) =>
  signed({ ...queryAnswer, ...override }, VNP_QUERYDR_RESPONSE_FIELDS);
// Đúng mẫu sandbox chính thức trả cho QueryDR ngày 22/12: mã 99 không chữ ký.
const UNSIGNED_99 = { vnp_ResponseCode: '99', vnp_Message: 'Unexpected error' };

const respond = (body: unknown, status = 200) =>
  jest
    .spyOn(global, 'fetch')
    .mockImplementation(() =>
      Promise.resolve(
        new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
      ),
    );
const sent = () => {
  const [url, init] = jest.mocked(global.fetch).mock.calls[0]!;
  return { url: String(url), init: init!, body: JSON.parse(init!.body as string) as Answer };
};

const provider = new VnpayProvider(config());

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
beforeEach(() => {
  // Chỉ đóng băng đồng hồ: đọc thân Response giả vẫn cần nextTick và setImmediate thật.
  jest.useFakeTimers({
    now: NOW,
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout'],
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.mocked(global.fetch).mockRestore?.();
});

describe('refund request', () => {
  // C1 + C2: một ca so toàn bộ body, thiếu hay thừa một trường đều đỏ.
  it('posts signed JSON for a full refund to the transaction API', async () => {
    respond(signedRefund());
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    await provider.refund(refund);
    const { url, init, body } = sent();
    expect(url).toBe(API_URL);
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
    });
    expect(timeout).toHaveBeenCalledWith(10_000);
    timeout.mockRestore();
    expect(body).toEqual({
      vnp_RequestId: '0199a1b2c3d47e5f8a9b0c1d2e3f4a5b',
      vnp_Version: '2.1.0',
      vnp_Command: 'refund',
      vnp_TmnCode: 'TESTVNP1',
      vnp_TransactionType: '02',
      vnp_TxnRef: 'TXN127ABC',
      vnp_Amount: '19500000',
      vnp_TransactionNo: '14123456',
      vnp_TransactionDate: '20261222100000',
      vnp_CreateBy: '0199aaaabbbb7ccc8dddeeeeffff0000',
      vnp_CreateDate: '20261223093015',
      vnp_IpAddr: '127.0.0.1',
      vnp_OrderInfo: 'Hoan tien giao dich TXN127ABC',
      vnp_SecureHash: REFUND_REQUEST_HASH,
    });
  });

  // Hoàn một phần và phần còn lại sau đó đều là 03, chỉ hoàn đúng toàn bộ số đã thu mới là 02.
  it.each([
    ['a partial refund', 50_000, '5000000'],
    ['the remainder after partial refunds', 145_000, '14500000'],
  ])('sends type 03 for %s', async (_name, amount, expected) => {
    respond(signedRefund({ vnp_Amount: expected, vnp_TransactionType: '03' }));
    await provider.refund({ ...refund, amount });
    expect(sent().body).toMatchObject({ vnp_TransactionType: '03', vnp_Amount: expected });
  });

  it('uses VNPAY_REFUND_URL when it is set', async () => {
    respond(signedRefund());
    const url = 'http://127.0.0.1:4100/merchant_webapi/api/transaction';
    await new VnpayProvider(config({ VNPAY_REFUND_URL: url })).refund(refund);
    expect(sent().url).toBe(url);
  });
});

describe('refund answer', () => {
  it('accepts a response signature computed outside our helpers', async () => {
    respond({ ...refundAnswer, vnp_SecureHash: REFUND_RESPONSE_HASH });
    await expect(provider.refund(refund)).resolves.toBe('14123999');
  });

  // 05 và 06 là VNPay đã nhận yêu cầu, ngân hàng đang xử lý: tính là thành công.
  it.each(['00', '05', '06'])('succeeds on transaction status %s', async (status) => {
    respond(signedRefund({ vnp_TransactionStatus: status }));
    await expect(provider.refund(refund)).resolves.toBe('14123999');
  });

  it('returns the response id when the gateway gives no transaction number', async () => {
    respond(signedRefund({ vnp_TransactionNo: '' }));
    await expect(provider.refund(refund)).resolves.toBe('RESP0001');
  });

  // Chỉ từ chối có chữ ký mới được đóng khoản hoàn và trả lại hạn mức.
  it.each([
    ['code 04', { vnp_ResponseCode: '04' }],
    ['code 13', { vnp_ResponseCode: '13' }],
    ['code 91', { vnp_ResponseCode: '91' }],
    ['code 93', { vnp_ResponseCode: '93' }],
    ['code 95', { vnp_ResponseCode: '95' }],
    ['transaction status 09', { vnp_TransactionStatus: '09' }],
    ['code 91 without transaction fields', { vnp_ResponseCode: '91', vnp_TxnRef: '' }],
  ])('refuses definitively on a signed %s', async (_name, override) => {
    respond(signedRefund(override));
    await expect(provider.refund(refund)).rejects.toBeInstanceOf(GatewayRefundRejectedError);
  });

  const unknownAnswers: Array<[string, unknown, number?]> = [
    ['code 94 (already processing)', signedRefund({ vnp_ResponseCode: '94' })],
    ['code 97', signedRefund({ vnp_ResponseCode: '97' })],
    ['code 98', signedRefund({ vnp_ResponseCode: '98' })],
    ['code 99', signedRefund({ vnp_ResponseCode: '99' })],
    ['code 02', signedRefund({ vnp_ResponseCode: '02' })],
    ['code 03', signedRefund({ vnp_ResponseCode: '03' })],
    ['status 01', signedRefund({ vnp_TransactionStatus: '01' })],
    ['status 02', signedRefund({ vnp_TransactionStatus: '02' })],
    ['no status', signedRefund({ vnp_TransactionStatus: '' })],
    ['an unsigned 99', UNSIGNED_99],
    ['an unsigned success', refundAnswer],
    ['an unsigned refusal', { ...refundAnswer, vnp_ResponseCode: '91' }],
    ['a success signed with another secret', signed(refundAnswer, VNP_REFUND_RESPONSE_FIELDS, 'x')],
    ['a tampered amount', { ...signedRefund(), vnp_Amount: '100' }],
    ['a tampered code', { ...signedRefund({ vnp_ResponseCode: '99' }), vnp_ResponseCode: '00' }],
    ['another amount', signedRefund({ vnp_Amount: '100' })],
    ['another transaction', signedRefund({ vnp_TxnRef: 'OTHER' })],
    ['another merchant', signedRefund({ vnp_TmnCode: 'ANOTHER1' })],
    // Không có mã để đối soát hoặc loại hoàn trái với yêu cầu thì chưa được coi là đã hoàn.
    ['no reference at all', signedRefund({ vnp_TransactionNo: '', vnp_ResponseId: '' })],
    ['another refund type', signedRefund({ vnp_TransactionType: '01' })],
    ['another command', signedRefund({ vnp_Command: 'querydr' })],
    ['a refusal of another transaction', signedRefund({ vnp_ResponseCode: '91', vnp_TxnRef: 'X' })],
    ['an HTTP error', signedRefund(), 500],
    ['a body that is not JSON', '<html>maintenance</html>'],
    ['a JSON array', []],
  ];
  // Chưa rõ kết quả thì giữ PENDING để thử lại cùng mã.
  // Hàng nào cũng phải đủ ba phần tử, nếu không Jest hiểu tham số thứ ba là `done`.
  it.each(unknownAnswers.map(([name, body, status = 200]) => [name, body, status] as const))(
    'keeps the outcome unknown for %s',
    async (_name, body, status) => {
      respond(body, status);
      await expect(provider.refund(refund)).rejects.toMatchObject({
        code: 'DEPENDENCY_UNAVAILABLE',
      });
    },
  );

  it('keeps the outcome unknown when the request times out', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
    await expect(provider.refund(refund)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });

  it('classifies answers the same way for the mock gateway', async () => {
    respond(UNSIGNED_99);
    await expect(new MockVnpayProvider(config()).refund(refund)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });
});

describe('queryTransaction', () => {
  const REQUEST_UUID = '11111111-2222-4333-8444-555555555555';

  // C1: chữ ký yêu cầu khớp giá trị openssl; vnp_TransactionNo được gửi nhưng không nằm trong chuỗi ký.
  it('posts a signed querydr with a fresh 32-hex request id', async () => {
    jest.mocked(randomUUID).mockReturnValueOnce(REQUEST_UUID);
    respond(signedQuery());
    await provider.queryTransaction(query);
    const { url, body } = sent();
    expect(url).toBe(API_URL);
    expect(body).toEqual({
      vnp_RequestId: '11111111222243338444555555555555',
      vnp_Version: '2.1.0',
      vnp_Command: 'querydr',
      vnp_TmnCode: 'TESTVNP1',
      vnp_TxnRef: 'TXN127ABC',
      vnp_OrderInfo: 'Truy van giao dich TXN127ABC',
      vnp_TransactionNo: '14123456',
      vnp_TransactionDate: '20261222100000',
      vnp_CreateDate: '20261223093015',
      vnp_IpAddr: '127.0.0.1',
      vnp_SecureHash: QUERY_REQUEST_HASH,
    });
  });

  it('omits the transaction number it does not know and never repeats a request id', async () => {
    respond(signedQuery());
    await provider.queryTransaction({ ...query, providerTxnNo: null });
    await provider.queryTransaction({ ...query, providerTxnNo: undefined });
    const bodies = jest
      .mocked(global.fetch)
      .mock.calls.map(([, init]) => JSON.parse(init!.body as string) as Answer);
    expect(bodies[0]).not.toHaveProperty('vnp_TransactionNo');
    expect(bodies[1]).not.toHaveProperty('vnp_TransactionNo');
    expect(bodies[0]!.vnp_RequestId).toMatch(/^[0-9a-f]{32}$/);
    expect(bodies[0]!.vnp_RequestId).not.toBe(bodies[1]!.vnp_RequestId);
  });

  const paid = { outcome: 'paid', amount: 195_000, providerTxnNo: '14123456', code: '00' };

  it('accepts a response signature computed outside our helpers', async () => {
    respond({ ...queryAnswer, vnp_SecureHash: QUERY_RESPONSE_HASH });
    await expect(provider.queryTransaction(query)).resolves.toEqual(paid);
  });

  // Số tiền trả nguyên cho service đối chiếu, provider không tự so với số của mình.
  it.each<[string, Answer, object]>([
    ['paid', {}, paid],
    ['paid with another amount', { vnp_Amount: '10000' }, { ...paid, amount: 100 }],
    ['review', { vnp_TransactionStatus: '07' }, { ...paid, outcome: 'review' }],
    ['not found', { vnp_ResponseCode: '91' }, { outcome: 'not_paid', code: '91' }],
    ['not finished', { vnp_TransactionStatus: '01' }, { outcome: 'not_paid', code: '00' }],
    ['failed', { vnp_TransactionStatus: '02' }, { outcome: 'not_paid', code: '00' }],
    ['code 94', { vnp_ResponseCode: '94' }, { outcome: 'unknown', code: '94' }],
    ['code 97', { vnp_ResponseCode: '97' }, { outcome: 'unknown', code: '97' }],
    ['code 99', { vnp_ResponseCode: '99' }, { outcome: 'unknown', code: '99' }],
    ['code 02', { vnp_ResponseCode: '02' }, { outcome: 'unknown', code: '02' }],
    ['debited but reversed', { vnp_TransactionStatus: '04' }, { ...paid, outcome: 'review' }],
    ['a huge amount', { vnp_Amount: '300000000000' }, { ...paid, amount: 3_000_000_000 }],
    ['status 05', { vnp_TransactionStatus: '05' }, { outcome: 'unknown', code: '00' }],
    ['a refund record', { vnp_TransactionType: '02' }, { outcome: 'unknown', code: '00' }],
    ['another transaction', { vnp_TxnRef: 'OTHER' }, { outcome: 'unknown', code: '00' }],
    ['another merchant', { vnp_TmnCode: 'ANOTHER1' }, { outcome: 'unknown', code: '00' }],
    ['a decimal amount', { vnp_Amount: '12.5' }, { outcome: 'unknown', code: '00' }],
    ['no amount', { vnp_Amount: '' }, { outcome: 'unknown', code: '00' }],
    ['a fraction of a dong', { vnp_Amount: '19500050' }, { outcome: 'unknown', code: '00' }],
    ['no transaction number', { vnp_TransactionNo: '' }, { outcome: 'unknown', code: '00' }],
    ['transaction number 0', { vnp_TransactionNo: '0' }, { outcome: 'unknown', code: '00' }],
  ])('reads a signed answer: %s', async (_name, override, expected) => {
    respond(signedQuery(override));
    await expect(provider.queryTransaction(query)).resolves.toEqual(expected);
  });

  // Không chữ ký đúng thì không bao giờ là đã thu hay đã từ chối.
  it.each<[string, unknown, number, string | null]>([
    ['the unsigned 99 of the official sandbox', UNSIGNED_99, 200, '99'],
    ['an unsigned success', queryAnswer, 200, '00'],
    ['an unsigned not found', { vnp_ResponseCode: '91' }, 200, '91'],
    ['a tampered amount', { ...signedQuery(), vnp_Amount: '100' }, 200, '00'],
    [
      'a signature in the refund field order',
      signed(queryAnswer, VNP_REFUND_RESPONSE_FIELDS),
      200,
      '00',
    ],
    ['a code that is not two digits', { vnp_ResponseCode: '<script>' }, 200, null],
    ['an HTTP error', signedQuery(), 502, null],
    ['a body that is not JSON', 'maintenance', 200, null],
  ])('stays unknown for %s', async (_name, body, status, code) => {
    respond(body, status);
    await expect(provider.queryTransaction(query)).resolves.toEqual({ outcome: 'unknown', code });
  });

  it('never throws when the gateway cannot be reached', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(provider.queryTransaction(query)).resolves.toEqual({
      outcome: 'unknown',
      code: null,
    });
  });
});
