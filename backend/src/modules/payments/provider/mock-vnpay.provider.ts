/**
 * Layer provider HC-36: tích hợp sandbox VNPay 2.1 theo ADR-0003.
 * PaymentService và PaymentIpnService gọi qua PaymentProvider; chữ ký dùng helper shared.
 */
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  buildVnpQuery,
  signVnpParams,
  SANDBOX_REFUND_PATH,
  sandboxRefundRejectionSchema,
  sandboxRefundSuccessSchema,
  verifyVnpSignature,
  VNP_AMOUNT_MULTIPLIER,
} from '@homecare/shared';
import { z } from 'zod';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { ipnParamsSchema } from '../domain/payment-ipn';
import {
  GatewayRefundRejectedError,
  type CheckoutPayment,
  type GatewayRefund,
  type PaymentProvider,
  type VerifiedCallback,
} from './payment-provider';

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
  private readonly logger = new Logger(MockVnpayProvider.name);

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
      vnp_OrderInfo: payment.orderInfo ?? `Thanh toan lich ${payment.bookingCode}`,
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

  async refund(refund: GatewayRefund): Promise<string> {
    const secret = this.config.get('VNPAY_HASH_SECRET');
    const params = {
      vnp_Command: 'refund',
      vnp_TmnCode: this.config.get('VNPAY_TMN_CODE'),
      vnp_TxnRef: refund.txnRef,
      vnp_TransactionNo: refund.providerTxnNo,
      vnp_RequestId: refund.refundId,
      vnp_Amount: String(refund.amount * VNP_AMOUNT_MULTIPLIER),
      vnp_PaidAmount: String(refund.paidAmount * VNP_AMOUNT_MULTIPLIER),
    };
    const url =
      this.config.get('VNPAY_REFUND_URL') ??
      new URL(SANDBOX_REFUND_PATH, this.config.get('VNPAY_PAYMENT_URL')).href;
    let rejected = false;
    try {
      const response = await fetch(url, {
        method: 'POST',
        body: new URLSearchParams({ ...params, vnp_SecureHash: signVnpParams(params, secret) }),
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
      const body: unknown = await response.json();
      // Chỉ 409 kèm mã 04 là từ chối dứt khoát. Mã 97/99 là lỗi cấu hình: sửa xong vẫn thử lại được,
      // nên để khoản hoàn ở PENDING.
      rejected = response.status === 409 && sandboxRefundRejectionSchema.safeParse(body).success;
      const result = sandboxRefundSuccessSchema.safeParse(body);
      if (
        response.ok &&
        result.success &&
        verifyVnpSignature(result.data, secret) &&
        result.data.vnp_RequestId === refund.refundId &&
        result.data.vnp_TxnRef === refund.txnRef &&
        result.data.vnp_Amount === params.vnp_Amount
      ) {
        return result.data.vnp_RefundRef;
      }
    } catch {
      // Giữ PENDING để thử lại cùng mã ngay cả khi cổng đã thực hiện nhưng phản hồi thất lạc.
    }
    if (rejected) {
      this.logger.warn({ refundId: refund.refundId }, 'Cổng từ chối hoàn tiền');
      throw new GatewayRefundRejectedError();
    }
    this.logger.warn({ refundId: refund.refundId }, 'Không xác nhận được phản hồi hoàn tiền');
    throw new AppException(
      'DEPENDENCY_UNAVAILABLE',
      'Chưa xác nhận được kết quả hoàn tiền từ cổng',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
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
