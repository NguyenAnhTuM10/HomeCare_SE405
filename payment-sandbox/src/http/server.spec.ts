/** Kiểm thử HTTP của HC-19 và HC-80 qua một merchant giả chạy trên loopback.
 * Gửi request HTTP thật để kiểm cả chữ ký, thứ tự IPN/302 và tình huống gửi lại. */
import {
  mobilePaymentReturnUrl,
  signVnpFields,
  signVnpParams,
  verifyVnpFields,
  verifyVnpSignature,
  VNP_QUERYDR_REQUEST_FIELDS,
  VNP_QUERYDR_RESPONSE_FIELDS,
  VNP_REFUND_REQUEST_FIELDS,
  VNP_REFUND_RESPONSE_FIELDS,
  VNPAY_TRANSACTION_PATH,
} from '@homecare/shared';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { loadConfig } from '../config';
import { DECLINED_CARD_NUMBER, TEST_CARD, TEST_OTP } from '../domain/checkout';
import { createSandboxServer } from './server';

const LOOPBACK = '127.0.0.1';
const SIGNED_AMOUNT = '12500000';
const ORDER_INFO = 'Vệ sinh <nhà> + ban công';
const TXN_REF = 'HC-19-E2E';
const EXPIRE_DATE = '20261207121500';
// Giờ Việt Nam UTC+7; đặt đồng hồ theo mili giây để kiểm đúng biên hết hạn.
const EXPIRES_AT = Date.parse('2026-12-07T05:15:00.000Z');
const IPN_DELAY_OVERRIDE_MS = 100;
const secret = randomBytes(32).toString('hex');
const cardFields = {
  cardNumber: TEST_CARD.number,
  holder: TEST_CARD.holder,
  issueDate: TEST_CARD.issueDate,
};

let refundDirectory: string;
let sandbox: Server;
let merchant: Server;
let sandboxOrigin: string;
let merchantOrigin: string;
let ipns: Array<{ query: URLSearchParams; arrivedAt: number }>;
let merchantFailures: number;
let disconnectMerchant: boolean;
let logs: string[];
let onIpn: (() => Promise<void>) | undefined;
let clockMs: number;

async function listen(server: Server): Promise<string> {
  const listening = once(server, 'listening');
  server.listen(0, LOOPBACK);
  await listening;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Không tìm thấy cổng kiểm thử');
  return `http://${LOOPBACK}:${address.port}`;
}

beforeEach(async () => {
  refundDirectory = mkdtempSync(join(tmpdir(), 'hc-refund-test-'));
  ipns = [];
  logs = [];
  merchantFailures = 0;
  disconnectMerchant = false;
  onIpn = undefined;
  clockMs = EXPIRES_AT - 1;
  merchant = createServer(async (request, response) => {
    const query = new URL(request.url ?? '/', merchantOrigin).searchParams;
    ipns.push({ query, arrivedAt: Date.now() });
    await onIpn?.();
    if (disconnectMerchant) {
      request.socket.destroy();
    } else if (merchantFailures > 0) {
      merchantFailures--;
      response.writeHead(503).end();
    } else {
      const verified = verifyVnpSignature(Object.fromEntries(query), secret);
      const rspCode = verified ? (ipns.length === 1 ? '00' : '02') : '97';
      response
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ RspCode: rspCode }));
    }
  });
  merchantOrigin = await listen(merchant);
  await startSandbox();
});

// Dùng lại cùng thư mục lưu để mô phỏng tiến trình sandbox khởi động lại.
async function startSandbox(): Promise<void> {
  sandbox = createSandboxServer(
    loadConfig({
      SANDBOX_REFUND_DIRECTORY: refundDirectory,
      SANDBOX_HASH_SECRET: secret,
      SANDBOX_TMN_CODE: 'HCDEMO01',
      SANDBOX_IPN_URL: `${merchantOrigin}/ipn?merchant=homecare`,
      SANDBOX_IPN_DELAY_MS: String(IPN_DELAY_OVERRIDE_MS),
    }),
    (message) => logs.push(message),
    () => new Date(clockMs),
  );
  sandboxOrigin = await listen(sandbox);
}

async function restartSandbox(): Promise<void> {
  sandbox.closeAllConnections();
  await new Promise((resolve) => sandbox.close(resolve));
  await startSandbox();
}

afterEach(async () => {
  await Promise.all(
    [sandbox, merchant].map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

afterEach(() => rmSync(refundDirectory, { recursive: true, force: true }));

function paymentUrl(overrides: Record<string, string> = {}): URL {
  const url = new URL('/paymentv2/vpcpay.html', sandboxOrigin);
  const params = {
    vnp_TmnCode: 'HCDEMO01',
    vnp_Amount: SIGNED_AMOUNT,
    vnp_TxnRef: TXN_REF,
    vnp_ReturnUrl: `${merchantOrigin}/return?source=checkout&vnp_ResponseCode=old#receipt`,
    vnp_OrderInfo: ORDER_INFO,
    vnp_CreateDate: '20261207120000',
    ...overrides,
  };
  url.search = new URLSearchParams({
    ...params,
    vnp_SecureHash: signVnpParams(params, secret),
  }).toString();
  return url;
}

async function openCheckout(overrides: Record<string, string> = {}): Promise<string> {
  const response = await fetch(paymentUrl(overrides));
  expect(response.status).toBe(200);
  const path = /action="(\/checkout\/[^"]+)"/.exec(await response.text())?.[1];
  if (!path) throw new Error('Không tìm thấy biểu mẫu thanh toán');
  return path;
}

function post(
  path: string,
  action: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  return fetch(new URL(path, sandboxOrigin), {
    method: 'POST',
    redirect: 'manual',
    body: new URLSearchParams({ action, ...fields }),
  });
}

async function checkoutAfter(response: Response, path: string): Promise<string> {
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe(path);
  return (await fetch(new URL(path, sandboxOrigin))).text();
}

function onlyIpn(): URLSearchParams {
  expect(ipns).toHaveLength(1);
  const first = ipns[0];
  if (!first) throw new Error('Không nhận được IPN');
  return first.query;
}

function returnParams(response: Response): Record<string, string> {
  expect(response.status).toBe(302);
  const url = new URL(response.headers.get('location') ?? '');
  expect(url.origin + url.pathname).toBe(`${merchantOrigin}/return`);
  expect(url.searchParams.get('source')).toBe('checkout');
  expect(url.hash).toBe('#receipt');
  return Object.fromEntries(url.searchParams);
}

it('shows the app link after sending IPN and keeps signed VNPay fields out of the link', async () => {
  const bookingId = '019a6123-4567-7abc-8def-0123456789ab';
  const callback = mobilePaymentReturnUrl(bookingId);
  const path = await openCheckout({ vnp_ReturnUrl: callback });
  const result = await post(path, 'qr-paid');
  expect(result.status).toBe(200);
  const page = await result.text();
  expect(page).toContain(`href="${callback}"`);
  expect(page).not.toContain('vnp_SecureHash');
  expect(onlyIpn().get('vnp_ResponseCode')).toBe('00');
  const reopened = await fetch(paymentUrl({ vnp_ReturnUrl: callback }));
  expect(reopened.status).toBe(200);
  expect(await reopened.text()).toContain(`href="${callback}"`);
  expect(ipns).toHaveLength(1);
});

it('rejects a signed custom scheme with a destination outside the app payment route', async () => {
  const result = await fetch(paymentUrl({ vnp_ReturnUrl: 'homecare://technician/dashboard' }));
  expect(result.status).toBe(400);
  expect(ipns).toEqual([]);
});

// Chữ ký, khóa trùng và merchant sai bị chặn trước khi sandbox tạo phiên hay gửi IPN.
it('chỉ mở checkout khi đường dẫn VNPay hợp lệ', async () => {
  const valid = await fetch(paymentUrl());
  expect(valid.status).toBe(200);
  expect(await valid.text()).toEqual(expect.stringContaining('Vệ sinh &lt;nhà&gt; + ban công'));

  const tamperedAmount = paymentUrl();
  tamperedAmount.searchParams.set('vnp_Amount', '22500000');
  const tamperedHash = paymentUrl();
  tamperedHash.searchParams.set('vnp_SecureHash', 'x'.repeat(128));
  const repeatedAmount = paymentUrl();
  repeatedAmount.searchParams.append('vnp_Amount', SIGNED_AMOUNT);

  for (const url of [
    tamperedAmount,
    tamperedHash,
    repeatedAmount,
    paymentUrl({ vnp_TmnCode: 'ANOTHER1' }),
  ]) {
    const response = await fetch(url);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Chữ ký không hợp lệ');
  }
  expect(ipns).toHaveLength(0);
});

// OTP thành công ký cùng số tiền và chỉ trả 302 sau khi đọc RspCode của merchant.
it('hoàn tất thẻ hợp lệ và OTP qua IPN ký rồi quay về HomeCare', async () => {
  const path = await openCheckout();
  const otpPage = await checkoutAfter(await post(path, 'card', cardFields), path);
  expect(otpPage).toContain('Xác thực 3-D Secure');
  expect(otpPage).toContain('•••• 2198');
  expect(otpPage).not.toContain(TEST_CARD.number);
  const result = await checkoutAfter(await post(path, 'otp', { otp: TEST_OTP }), path);
  expect(result).toContain('Giao dịch thành công');
  expect(result).toContain('IPN gửi 2 lần');
  expect(ipns).toHaveLength(0);
  const response = await post(path, 'finish');
  const callback = returnParams(response);
  const ipn = onlyIpn();
  expect(Object.fromEntries(ipn)).toMatchObject({
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_Amount: SIGNED_AMOUNT,
    vnp_TxnRef: TXN_REF,
    vnp_CardType: 'ATM',
    vnp_BankCode: 'NCB',
    vnp_TransactionNo: expect.stringMatching(/^\d{1,15}$/),
    vnp_PayDate: expect.stringMatching(/^\d{14}$/),
  });
  expect(ipn.get('merchant')).toBe('homecare');
  expect(callback).toMatchObject(
    Object.fromEntries([...ipn].filter(([key]) => key.startsWith('vnp_'))),
  );
  expect(verifyVnpSignature(Object.fromEntries(ipn), secret)).toBe(true);
  expect(verifyVnpSignature(callback, secret)).toBe(true);
  expect(logs).toContain('IPN HTTP 200, RspCode=00');
});

// Thẻ bị từ chối đi thẳng đến kết quả 51 và không chạy OTP.
it('báo thẻ từ chối với mã 51', async () => {
  const path = await openCheckout();
  const page = await checkoutAfter(
    await post(path, 'card', { ...cardFields, cardNumber: DECLINED_CARD_NUMBER }),
    path,
  );
  expect(page).toContain('Số dư không đủ');
  expect(page).not.toContain('Mã OTP');
  returnParams(await post(path, 'finish'));
  expect(onlyIpn().get('vnp_ResponseCode')).toBe('51');
});

// Người dùng có thể bỏ giao dịch từ ngay bước phương thức hoặc trong màn hình OTP.
it.each(['method', 'otp'])('gửi mã hủy 24 ở bước %s', async (step) => {
  const path = await openCheckout();
  if (step === 'otp') await checkoutAfter(await post(path, 'card', cardFields), path);
  returnParams(await post(path, 'cancel'));
  expect(onlyIpn().get('vnp_ResponseCode')).toBe('24');
});

// Không thể bỏ qua OTP, và việc tải lại không đặt lại các lần nhập sai.
it('cho thử lại hai lần rồi chốt mã 79 khi OTP sai lần thứ ba', async () => {
  const path = await openCheckout();
  expect((await post(path, 'otp', { otp: TEST_OTP })).status).toBe(409);
  await checkoutAfter(await post(path, 'card', cardFields), path);
  for (const remaining of [2, 1]) {
    const page = await checkoutAfter(await post(path, 'otp', { otp: '000000' }), path);
    expect(page).toContain(`Còn ${remaining} lần thử`);
  }
  const result = await checkoutAfter(await post(path, 'otp', { otp: '000000' }), path);
  expect(result).toContain('Nhập sai OTP quá số lần cho phép');
  expect((await post(path, 'otp', { otp: TEST_OTP })).status).toBe(409);
  returnParams(await post(path, 'finish'));
  expect(onlyIpn().get('vnp_ResponseCode')).toBe('79');
});

// Hai bản IPN giống hệt nhau và hai POST đồng thời dùng chung lần chốt phiên.
it('gửi đúng hai IPN giống nhau dù trình duyệt gửi lại thao tác', async () => {
  const path = await openCheckout();
  const reopened = await fetch(paymentUrl());
  expect(await reopened.text()).toContain(`action="${path}"`);
  const responses = await Promise.all([
    post(path, 'qr-paid', { scenario: 'duplicate' }),
    post(path, 'qr-paid', { scenario: 'duplicate' }),
  ]);
  const [first, second] = responses.map(returnParams);
  expect(first).toEqual(second);
  expect(ipns).toHaveLength(2);
  expect(ipns[0]?.query.toString()).toBe(ipns[1]?.query.toString());
  expect(logs).toEqual(['IPN HTTP 200, RspCode=00', 'IPN HTTP 200, RspCode=02']);
});

// Rút ngắn độ trễ trong cấu hình kiểm thử mà vẫn dùng đồng hồ thật và HTTP thật.
it('đợi hết độ trễ đã cấu hình trước khi IPN đến merchant', async () => {
  const path = await openCheckout();
  const startedAt = Date.now();
  const pending = post(path, 'qr-paid', { scenario: 'delay' });
  await wait(10);
  expect(ipns).toHaveLength(0);
  returnParams(await pending);
  onlyIpn();
  expect(ipns[0]?.arrivedAt ?? 0).toBeGreaterThanOrEqual(startedAt + IPN_DELAY_OVERRIDE_MS);
});

// 97 từ merchant minh họa việc returnUrl có chữ ký đúng vẫn chỉ dùng để hiển thị.
it('gửi IPN chữ ký sai nhưng giữ chữ ký hợp lệ cho returnUrl', async () => {
  const path = await openCheckout();
  const callback = returnParams(await post(path, 'qr-paid', { scenario: 'bad-signature' }));
  const ipn = onlyIpn();
  expect(ipn.get('vnp_ResponseCode')).toBe('00');
  expect(ipn.get('vnp_SecureHash')).not.toBe(callback.vnp_SecureHash);
  expect(verifyVnpSignature(Object.fromEntries(ipn), secret)).toBe(false);
  expect(verifyVnpSignature(callback, secret)).toBe(true);
  expect(logs).toContain('IPN HTTP 200, RspCode=97');
});

// Hai báo cáo của ngân hàng dùng chung sender và luôn giữ kênh, số tiền ký trong IPN.
it.each([
  ['qr-paid', '00'],
  ['qr-short', '51'],
])('VietQR dựng SVG và gửi %s với mã %s', async (action, code) => {
  const path = await openCheckout();
  const qr = await fetch(new URL(`${path}?method=qr`, sandboxOrigin));
  expect(qr.status).toBe(200);
  const page = await qr.text();
  expect(page).toContain('<svg');
  expect(page).toContain('Ngân hàng báo đã nhận đủ tiền');
  expect(page).toContain('Chuyển thiếu tiền');
  returnParams(await post(path, action));
  const ipn = Object.fromEntries(onlyIpn());
  expect(ipn).toMatchObject({
    vnp_ResponseCode: code,
    vnp_CardType: 'QRCODE',
    vnp_BankCode: 'VIETQR',
    vnp_Amount: SIGNED_AMOUNT,
  });
  expect(verifyVnpSignature(ipn, secret)).toBe(true);
});

// Lỗi HTTP tạm thời dùng lại đúng query, lỗi mạng kéo dài vẫn cho trình duyệt quay về.
it('thử gửi lại khi merchant lỗi và tiếp tục phục vụ nếu mất kết nối', async () => {
  const first = await openCheckout();
  merchantFailures = 1;
  const firstCallback = returnParams(await post(first, 'qr-paid'));
  expect(ipns).toHaveLength(2);
  expect(ipns[0]?.query.toString()).toBe(ipns[1]?.query.toString());

  const second = await openCheckout({ vnp_TxnRef: 'HC-19-SECOND' });
  disconnectMerchant = true;
  const secondCallback = returnParams(await post(second, 'qr-paid'));
  expect(secondCallback.vnp_TransactionNo).not.toBe(firstCallback.vnp_TransactionNo);
  expect(logs).toContain('Gửi IPN thất bại hoặc phản hồi không đọc được');
  expect((await fetch(sandboxOrigin)).status).toBe(200);
});

// ---- HC-127/HC-128: API /merchant_webapi/api/transaction ----

const CREATE_DATE = '20261207120000';
const AMOUNT_VND = 125_000;

async function transaction(
  body: Record<string, string>,
  fields: readonly string[],
  key = secret,
): Promise<Record<string, string>> {
  const response = await fetch(new URL(VNPAY_TRANSACTION_PATH, sandboxOrigin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, vnp_SecureHash: signVnpFields(body, fields, key) }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, string>;
}

const common = () => ({
  vnp_RequestId: randomUUID().replaceAll('-', ''),
  vnp_Version: '2.1.0',
  vnp_TmnCode: 'HCDEMO01',
  vnp_TxnRef: TXN_REF,
  vnp_OrderInfo: 'Kiem thu',
  vnp_TransactionDate: CREATE_DATE,
  vnp_CreateDate: '20261207130000',
  vnp_IpAddr: '127.0.0.1',
});

async function querydr(override: Record<string, string> = {}, key = secret) {
  const answer = await transaction(
    { ...common(), vnp_Command: 'querydr', ...override },
    VNP_QUERYDR_REQUEST_FIELDS,
    key,
  );
  // Mọi câu trả lời, kể cả lỗi, đều có chữ ký theo thứ tự trường của querydr.
  expect(verifyVnpFields(answer, VNP_QUERYDR_RESPONSE_FIELDS, secret)).toBe(true);
  return answer;
}

async function refund(override: Record<string, string> = {}) {
  const answer = await transaction(
    {
      ...common(),
      vnp_Command: 'refund',
      vnp_TransactionType: '03',
      vnp_Amount: '5000000',
      vnp_CreateBy: 'admin01',
      ...override,
    },
    VNP_REFUND_REQUEST_FIELDS,
  );
  expect(verifyVnpFields(answer, VNP_REFUND_RESPONSE_FIELDS, secret)).toBe(true);
  return answer;
}

async function pay(scenario = 'normal'): Promise<Record<string, string>> {
  const path = await openCheckout();
  return returnParams(await post(path, 'qr-paid', { scenario }));
}

it('answers querydr for an unknown, unfinished and paid transaction', async () => {
  expect(await querydr()).toMatchObject({ vnp_ResponseCode: '91', vnp_TxnRef: TXN_REF });
  const path = await openCheckout();
  expect(await querydr()).toMatchObject({
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '01',
    vnp_TransactionType: '01',
    vnp_Amount: SIGNED_AMOUNT,
  });
  const callback = returnParams(await post(path, 'qr-paid'));
  expect(await querydr()).toMatchObject({
    vnp_ResponseCode: '00',
    vnp_TmnCode: 'HCDEMO01',
    vnp_TxnRef: TXN_REF,
    vnp_Amount: SIGNED_AMOUNT,
    vnp_TransactionNo: callback.vnp_TransactionNo,
    vnp_TransactionType: '01',
    vnp_TransactionStatus: '00',
  });
  expect(await querydr({ vnp_TransactionDate: '20261207115959' })).toMatchObject({
    vnp_ResponseCode: '91',
  });
});

it.each(['qr-short', 'cancel'])('reports status 02 after %s', async (action) => {
  const path = await openCheckout();
  returnParams(await post(path, action));
  expect(await querydr()).toMatchObject({ vnp_ResponseCode: '00', vnp_TransactionStatus: '02' });
});

it('refuses a bad checksum, another merchant and a malformed request', async () => {
  await pay();
  expect(await querydr({}, 'wrong-secret')).toMatchObject({ vnp_ResponseCode: '97' });
  expect(await querydr({ vnp_TmnCode: 'ANOTHER1' })).toMatchObject({ vnp_ResponseCode: '02' });
  expect(await querydr({ vnp_TransactionDate: 'today' })).toMatchObject({
    vnp_ResponseCode: '03',
  });
  const url = new URL(VNPAY_TRANSACTION_PATH, sandboxOrigin);
  expect((await fetch(url)).status).toBe(405);
  const text = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: 'not json',
  });
  expect(await text.json()).toMatchObject({ vnp_ResponseCode: '03' });
});

// HC-128: kết quả phải nằm trên đĩa trước khi IPN đi, kể cả khi merchant hỏi lại ngay lúc nhận IPN.
it('stores the result before sending the IPN', async () => {
  let duringIpn: Record<string, string> | undefined;
  onIpn = async () => {
    duringIpn = await querydr();
  };
  await pay();
  expect(duringIpn).toMatchObject({ vnp_ResponseCode: '00', vnp_TransactionStatus: '00' });
});

it('sends no IPN for scenario none but still returns and reports paid', async () => {
  const path = await openCheckout();
  const page = await fetch(new URL(`${path}?method=qr`, sandboxOrigin));
  expect(await page.text()).toContain('Không gửi IPN (thử đối soát)');
  const callback = returnParams(await post(path, 'qr-paid', { scenario: 'none' }));
  expect(ipns).toHaveLength(0);
  expect(callback.vnp_ResponseCode).toBe('00');
  expect(verifyVnpSignature(callback, secret)).toBe(true);
  expect(await querydr()).toMatchObject({ vnp_TransactionStatus: '00' });
});

// Dùng TxnRef riêng cho lượt trước hạn để lần thử tại biên vẫn là phiên chưa mở.
it('C1 opens before expiry and rejects an unopened transaction at or after expiry', async () => {
  const expiry = { vnp_ExpireDate: EXPIRE_DATE };
  await openCheckout({ ...expiry, vnp_TxnRef: 'HC-19-BEFORE-EXPIRY' });
  for (const offset of [0, 1]) {
    clockMs = EXPIRES_AT + offset;
    const response = await fetch(paymentUrl(expiry), { redirect: 'manual' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Giao dịch đã hết hạn');
    expect((await querydr()).vnp_ResponseCode).toBe('91');
  }
  expect(ipns).toHaveLength(0);
});

// Phiên mở trước hạn tiếp tục xử lý cùng checkout khi khách quay lại.
it('C2 reopens and pays the same checkout after expiry', async () => {
  const expiry = { vnp_ExpireDate: EXPIRE_DATE };
  const path = await openCheckout(expiry);
  clockMs = EXPIRES_AT + 1;
  // Một mã chưa mở làm đối chứng rằng đồng hồ của cổng đã thực sự qua hạn.
  const unopened = await fetch(paymentUrl({ ...expiry, vnp_TxnRef: 'HC-19-UNOPENED' }));
  expect(unopened.status).toBe(400);
  expect(await openCheckout(expiry)).toBe(path);
  const callback = returnParams(await post(path, 'qr-paid'));
  expect(callback.vnp_ResponseCode).toBe('00');
  expect(onlyIpn().get('vnp_TransactionNo')).toBe(callback.vnp_TransactionNo);
});

// Kết quả đã lưu trên đĩa được ưu tiên trước hạn mở phiên mới.
it('C3 replays the paid result across a restart after expiry', async () => {
  const expiry = { vnp_ExpireDate: EXPIRE_DATE };
  const first = returnParams(
    await post(await openCheckout(expiry), 'qr-paid', { scenario: 'none' }),
  );
  clockMs = EXPIRES_AT + 1;
  await restartSandbox();
  expect(await querydr()).toMatchObject({
    vnp_TransactionStatus: '00',
    vnp_TransactionNo: first.vnp_TransactionNo,
  });
  // Mất phiên thì không còn đích cũ: phải về đích của đường dẫn vừa mở, không phải đích đã lưu trong kết quả.
  const target = `${merchantOrigin}/other-return`;
  const reopened = await fetch(paymentUrl({ ...expiry, vnp_ReturnUrl: target }), {
    redirect: 'manual',
  });
  expect(reopened.headers.get('location')).toMatch(new RegExp(`^${target}\\?`));
  const again = returnParams(await fetch(paymentUrl(expiry), { redirect: 'manual' }));
  expect(again.vnp_TransactionNo).toBe(first.vnp_TransactionNo);
  expect(again.vnp_ResponseCode).toBe('00');
  expect(verifyVnpSignature(again, secret)).toBe(true);
  expect(ipns).toHaveLength(0);
  expect((await refund()).vnp_ResponseCode).toBe('00');
});

// Ký lại mỗi URL để kiểm so khớp với giao dịch gốc, kể cả sau khi mất phiên.
const checkoutChanges = [
  ['vnp_Amount', '12500100'],
  ['vnp_OrderInfo', 'Nội dung khác'],
  ['vnp_CreateDate', '20261207120001'],
] as const;

it.each(checkoutChanges)('C4 rejects changed %s after restart and expiry', async (field, value) => {
  const expiry = { vnp_ExpireDate: EXPIRE_DATE };
  returnParams(await post(await openCheckout(expiry), 'qr-paid', { scenario: 'none' }));
  await restartSandbox();

  // Thử cả trước hạn: khi đó 400 chỉ có thể do dữ liệu khác bản đã lưu, không phải do hết hạn.
  for (const now of [EXPIRES_AT - 1, EXPIRES_AT + 1]) {
    clockMs = now;
    const changed = await fetch(paymentUrl({ ...expiry, [field]: value }), { redirect: 'manual' });
    expect(changed.status).toBe(400);
    expect(await changed.text()).toContain('Chữ ký không hợp lệ');
  }
  // URL gốc vẫn mở được để chứng minh 400 đến từ dữ liệu sai khác.
  expect((await fetch(paymentUrl(expiry), { redirect: 'manual' })).status).toBe(302);
  expect(ipns).toHaveLength(0);
});

// Đích chỉ được cập nhật trước lúc chốt; gửi lại URL web vẫn hiển thị đích app đã lưu.
it('C5 updates the return target before settlement and keeps it afterwards', async () => {
  const appUrl = mobilePaymentReturnUrl('019a6123-4567-7abc-8def-0123456789ab');
  const path = await openCheckout();
  expect(await openCheckout({ vnp_ReturnUrl: appUrl })).toBe(path);
  const settled = await post(path, 'qr-paid');
  expect(settled.status).toBe(200);
  expect(await settled.text()).toContain(`href="${appUrl}"`);

  const reopened = await fetch(paymentUrl(), { redirect: 'manual' });
  expect(reopened.status).toBe(200);
  expect(await reopened.text()).toContain(`href="${appUrl}"`);
  expect(onlyIpn().get('vnp_ResponseCode')).toBe('00');
});

// Phiên đang mở cũng phải so dữ liệu đã ký với lần mở đầu.
it.each(checkoutChanges)('C6 rejects changed %s on an existing checkout', async (field, value) => {
  const path = await openCheckout();
  const changed = await fetch(paymentUrl({ [field]: value }), { redirect: 'manual' });
  expect(changed.status).toBe(400);
  expect(await openCheckout()).toBe(path);
  expect(ipns).toHaveLength(0);
});

// Kiểm riêng lỗi định dạng đã ký và trường bị sửa sau khi ký; trường vắng vẫn hợp lệ.
it('C7 validates the optional signed expiration date', async () => {
  const tampered = paymentUrl({ vnp_ExpireDate: EXPIRE_DATE });
  tampered.searchParams.set('vnp_ExpireDate', '20261207121501');
  for (const url of [paymentUrl({ vnp_ExpireDate: '20261207' }), tampered]) {
    const response = await fetch(url);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('Chữ ký không hợp lệ');
  }
  await openCheckout();
  expect(ipns).toHaveLength(0);
});

it('refunds in full once', async () => {
  const callback = await pay();
  const request = {
    vnp_TransactionType: '02',
    vnp_Amount: SIGNED_AMOUNT,
    vnp_TransactionNo: callback.vnp_TransactionNo!,
  };
  const answer = await refund(request);
  expect(answer).toMatchObject({
    vnp_ResponseCode: '00',
    vnp_TransactionStatus: '00',
    vnp_TransactionType: '02',
    vnp_Amount: SIGNED_AMOUNT,
    vnp_TxnRef: TXN_REF,
  });
  expect(answer.vnp_TransactionNo).not.toBe(callback.vnp_TransactionNo);
  expect((await refund({ vnp_Amount: '100' })).vnp_ResponseCode).toBe('93');
});

it('refunds in parts up to the paid amount and replays the same request id', async () => {
  await pay();
  const requestId = randomUUID().replaceAll('-', '');
  const first = await refund({ vnp_RequestId: requestId, vnp_Amount: '7500000' });
  expect(first.vnp_ResponseCode).toBe('00');
  await restartSandbox();
  // Gửi lại cùng mã: cùng câu trả lời, không trừ hạn mức lần nữa.
  expect(
    await refund({
      vnp_RequestId: requestId,
      vnp_Amount: '7500000',
      vnp_CreateDate: '20261207140000',
    }),
  ).toEqual(first);
  expect((await refund({ vnp_RequestId: requestId })).vnp_ResponseCode).toBe('94');
  expect((await refund({ vnp_Amount: '5000100' })).vnp_ResponseCode).toBe('93');
  expect(
    (await refund({ vnp_Amount: SIGNED_AMOUNT, vnp_TransactionType: '02' })).vnp_ResponseCode,
  ).toBe('04');
  expect((await refund()).vnp_ResponseCode).toBe('00');
  expect((await refund({ vnp_Amount: '100' })).vnp_ResponseCode).toBe('93');
});

it('refuses a refund that does not match the original payment', async () => {
  expect((await refund()).vnp_ResponseCode).toBe('91');
  await pay();
  expect((await refund({ vnp_TransactionDate: '20261207115959' })).vnp_ResponseCode).toBe('91');
  expect((await refund({ vnp_TransactionNo: '1' })).vnp_ResponseCode).toBe('91');
  const short = 'HC-127-SHORT';
  const path = await openCheckout({ vnp_TxnRef: short });
  returnParams(await post(path, 'qr-short'));
  expect((await refund({ vnp_TxnRef: short })).vnp_ResponseCode).toBe('95');
  expect((await refund({ vnp_Amount: String(AMOUNT_VND * 100) })).vnp_ResponseCode).toBe('00');
});

it('no longer serves the old refund path', async () => {
  const response = await fetch(new URL('/api/refunds', sandboxOrigin), { method: 'POST' });
  expect(response.status).toBe(404);
});
