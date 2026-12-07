/**
 * Layer provider HC-36: tích hợp sandbox VNPay 2.1 theo ADR-0003.
 * PaymentService và PaymentIpnService gọi qua PaymentProvider; chữ ký dùng helper shared.
 */
import { Injectable } from '@nestjs/common';
import {
  buildVnpQuery,
  signVnpParams,
  verifyVnpSignature,
  VNP_AMOUNT_MULTIPLIER,
} from '@homecare/shared';
import { z } from 'zod';
import { AppConfig } from '../../../common/config/app-config';
import { ipnParamsSchema } from '../domain/payment-ipn';
import type { CheckoutPayment, PaymentProvider, VerifiedCallback } from './payment-provider';

const vnpDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const querySchema = z.record(z.string(), z.string());
const eventFields = [
  ...Object.keys(ipnParamsSchema.shape),
  'vnp_OrderInfo',
  'vnp_PayDate',
  'vnp_BankCode',
  'vnp_BankTranNo',
  'vnp_CardType',
] as const;
const MAX_EVENT_FIELD_LENGTH = 255;

@Injectable()
export class MockVnpayProvider implements PaymentProvider {
  readonly name = 'mock-vnpay';

  constructor(private readonly config: AppConfig) {}

  createPaymentUrl(payment: CheckoutPayment, returnUrl: string, ipAddr: string): string {
    // PAY-7: quy đổi VND và định dạng giờ Việt Nam ngay tại biên sandbox theo ADR-0003.
    const params = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: this.config.get('VNPAY_TMN_CODE'),
      vnp_Amount: String(payment.amount * VNP_AMOUNT_MULTIPLIER),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: payment.txnRef,
      vnp_OrderInfo: `Thanh toan lich ${payment.bookingCode}`,
      vnp_OrderType: 'other',
      vnp_Locale: 'vn',
      vnp_IpAddr: ipAddr,
      vnp_CreateDate: vnpDate.format(payment.createdAt).replace(/\D/g, ''),
      vnp_ExpireDate: vnpDate.format(payment.expiresAt).replace(/\D/g, ''),
      // ADR-0009: trình duyệt quay về để hiển thị, app đọc trạng thái do IPN cập nhật qua GET.
      vnp_ReturnUrl: returnUrl,
    };
    const url = new URL(this.config.get('VNPAY_PAYMENT_URL'));
    url.search = buildVnpQuery(params);
    url.searchParams.set(
      'vnp_SecureHash',
      signVnpParams(params, this.config.get('VNPAY_HASH_SECRET')),
    );
    return url.toString();
  }

  verifyCallback(query: unknown): VerifiedCallback {
    // Tham số lặp thành mảng là IPN sai cấu trúc; giữ metadata an toàn để vẫn ghi nhận lần gửi.
    const raw = z.looseObject({}).safeParse(query);
    const payload: Record<string, string> = {};
    for (const key of eventFields) {
      const value = raw.data?.[key];
      if (typeof value === 'string') {
        // Bỏ chữ ký theo CLAUDE.md quy tắc 8 và bỏ NUL vì PostgreSQL JSONB không lưu được.
        payload[key] = [...value.replaceAll('\0', '')].slice(0, MAX_EVENT_FIELD_LENGTH).join('');
      }
    }

    // ADR-0003: kiểm HMAC trên chuỗi gốc; kiểm mã merchant riêng trước khi cho service tìm payment.
    const full = querySchema.safeParse(query);
    if (!full.success) return { params: null, signatureValid: false, payload };
    const signatureValid = verifyVnpSignature(full.data, this.config.get('VNPAY_HASH_SECRET'));
    const parsed = ipnParamsSchema.safeParse(full.data);
    return {
      params:
        parsed.success && parsed.data.vnp_TmnCode === this.config.get('VNPAY_TMN_CODE')
          ? parsed.data
          : null,
      signatureValid,
      payload,
    };
  }
}
