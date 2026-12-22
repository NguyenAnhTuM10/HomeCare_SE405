/**
 * Unit test lớp provider HC-125: URL gửi sang cổng VNPay chính thức và việc từ chối hoàn tiền tạm thời.
 * Kiểm đúng đặc tả VNPay 2.1.0 (ADR-0003) mà không cần mạng hay database.
 */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../../common/config/app-config';
import { GatewayRefundRejectedError, type CheckoutPayment } from './payment-provider';
import { VnpayProvider } from './vnpay.provider';

const values: Record<string, string> = {
  VNPAY_HASH_SECRET: 'unit-test-vnpay-secret',
  VNPAY_TMN_CODE: 'TESTVNP1',
  VNPAY_PAYMENT_URL: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
};
const config = { get: (key: string) => values[key] } as unknown as AppConfig;

const RETURN_URL = 'https://homecare.example/return';

const payment: CheckoutPayment = {
  txnRef: 'TXN125ABC',
  amount: 215_000,
  createdAt: new Date('2026-12-22T03:00:00Z'),
  expiresAt: new Date('2026-12-22T03:15:00Z'),
  bookingCode: 'HC-1',
  orderInfo: 'Thanh toán lịch #HC-1: máy lạnh',
};

/*
 * Chữ ký mong đợi được tính ngoài code (không dùng buildVnpQuery/signVnpParams): viết tay chuỗi query
 * đã sắp theo tên rồi chạy
 *   printf '%s' "$QUERY" | openssl dgst -sha512 -hmac 'unit-test-vnpay-secret'
 * với QUERY =
 *   vnp_Amount=21500000&vnp_Command=pay&vnp_CreateDate=20261222100000&vnp_CurrCode=VND
 *   &vnp_ExpireDate=20261222101500&vnp_IpAddr=203.0.113.9&vnp_Locale=vn
 *   &vnp_OrderInfo=Thanh+toan+lich+HC-1+may+lanh&vnp_OrderType=other
 *   &vnp_ReturnUrl=https%3A%2F%2Fhomecare.example%2Freturn&vnp_TmnCode=TESTVNP1
 *   &vnp_TxnRef=TXN125ABC&vnp_Version=2.1.0
 */
const EXPECTED_HASH =
  'b6c8aaaabf742c91b97982a95e3159075d069fcb973a720831f027c961e3f9274fafdf21cd0bfd9ae178c651a62a0b816c97832fb5a7c38cc7d3eed06eaef65e';

describe('VnpayProvider.createPaymentUrl', () => {
  const provider = new VnpayProvider(config);
  const build = (override: Partial<CheckoutPayment> = {}, ip = '::ffff:203.0.113.9') =>
    new URL(provider.createPaymentUrl({ ...payment, ...override }, RETURN_URL, ip));

  it('is named vnpay so stored rows tell the two gateways apart', () => {
    expect(provider.name).toBe('vnpay');
  });

  // Một ca so toàn bộ tham số: thiếu, thừa (vnp_BankCode) hay sai định dạng đều đỏ.
  it('sends exactly the required fields, amount × 100 and Vietnam time', () => {
    const url = build();
    expect(url.origin + url.pathname).toBe(values.VNPAY_PAYMENT_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: 'TESTVNP1',
      vnp_Amount: '21500000',
      vnp_CreateDate: '20261222100000',
      vnp_ExpireDate: '20261222101500',
      vnp_CurrCode: 'VND',
      vnp_IpAddr: '203.0.113.9',
      vnp_Locale: 'vn',
      vnp_OrderInfo: 'Thanh toan lich HC-1 may lanh',
      vnp_OrderType: 'other',
      vnp_ReturnUrl: RETURN_URL,
      vnp_TxnRef: 'TXN125ABC',
      vnp_SecureHash: EXPECTED_HASH,
    });
  });

  it('signs the query with HMAC-SHA512 as computed outside the shared helper', () => {
    expect(build().searchParams.get('vnp_SecureHash')).toBe(EXPECTED_HASH);
  });

  it.each([
    ['Đặt lịch đợt 2, đường Đỗ Xuân Hợp.', 'Dat lich dot 2, duong Do Xuan Hop.'],
    ['Sửa   ống nước (tầng 3) - khẩn!', 'Sua ong nuoc tang 3 - khan'],
    ['Máy giặt\n& tủ lạnh', 'May giat tu lanh'],
  ])('writes order info %p without diacritics or special characters', (input, expected) => {
    expect(build({ orderInfo: input }).searchParams.get('vnp_OrderInfo')).toBe(expected);
  });

  it('falls back to the booking code when no order info is given', () => {
    expect(build({ orderInfo: undefined }).searchParams.get('vnp_OrderInfo')).toBe(
      'Thanh toan lich HC-1',
    );
  });

  it('cuts order info at 255 characters', () => {
    const info = build({ orderInfo: 'ữ'.repeat(300) }).searchParams.get('vnp_OrderInfo');
    expect(info).toBe('u'.repeat(255));
  });

  // Đặc tả VNPay yêu cầu vnp_IpAddr dài 7–45 ký tự.
  it.each([
    ['::1', '127.0.0.1'],
    ['', '127.0.0.1'],
    ['unknown', '127.0.0.1'],
    ['999.1.1.1', '127.0.0.1'],
    ['::ffff:203.0.113.9', '203.0.113.9'],
    ['::FFFF:203.0.113.9', '203.0.113.9'],
    ['203.0.113.9', '203.0.113.9'],
    ['2001:db8::8a2e:370:7334', '2001:db8::8a2e:370:7334'],
  ])('sends IP %p as %p', (input, expected) => {
    expect(build({}, input).searchParams.get('vnp_IpAddr')).toBe(expected);
  });
});

describe('VnpayProvider.refund', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  // Tạm thời đến HC-127: từ chối dứt khoát để RefundService đóng khoản hoàn, không gọi mạng.
  it('refuses definitively without any network call', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    await expect(
      new VnpayProvider(config).refund({
        refundId: randomUUID(),
        txnRef: 'TXN1',
        providerTxnNo: '1',
        amount: 10_000,
        paidAmount: 20_000,
      }),
    ).rejects.toBeInstanceOf(GatewayRefundRejectedError);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
