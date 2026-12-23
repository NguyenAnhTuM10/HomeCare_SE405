/**
 * Layer provider HC-36/HC-125: phần giao thức VNPay 2.1 chung cho cổng mock và cổng chính thức theo ADR-0003.
 * Dựng URL checkout, ký và xác minh callback bằng helper shared; MockVnpayProvider và VnpayProvider kế thừa.
 * HC-127/HC-128: hai lệnh refund và querydr cũng chung một giao thức nên nằm ở đây.
 * PaymentService, TopUpService, PaymentIpnService, RefundService và worker đối soát gọi qua PAYMENT_PROVIDER.
 */
import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  buildVnpQuery,
  formatVnpDate,
  signVnpParams,
  verifyVnpSignature,
  VNP_AMOUNT_MULTIPLIER,
  VNP_QUERYDR_REQUEST_FIELDS,
  VNP_QUERYDR_RESPONSE_FIELDS,
  VNP_REFUND_REQUEST_FIELDS,
  VNP_REFUND_RESPONSE_FIELDS,
  VNP_VERSION,
  VNPAY_TRANSACTION_PATH,
} from '@homecare/shared';
import { z } from 'zod';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { toGatewayResult, vnpCallbackSchema } from './vnpay-callback';
import {
  GatewayRefundRejectedError,
  type CheckoutPayment,
  type GatewayQuery,
  type GatewayQueryResult,
  type GatewayRefund,
  type PaymentProvider,
  type VerifiedCallback,
} from './payment-provider';
import { callTransactionApi, readQueryAnswer, readRefundAnswer } from './vnpay-transaction-api';

// VNPay yêu cầu IP của máy chủ gọi API; địa chỉ thật không dùng để đối chiếu giao dịch.
const SERVER_IP = '127.0.0.1';
const querySchema = z.record(z.string(), z.string());
const eventFields = [
  ...Object.keys(vnpCallbackSchema.shape),
  'vnp_OrderInfo',
  'vnp_PayDate',
  'vnp_BankCode',
  'vnp_BankTranNo',
  'vnp_CardType',
] as const;
const MAX_EVENT_FIELD_LENGTH = 255;

// [GoF: Template Method] Thứ tự dựng và ký URL cố định ở đây; mỗi cổng chỉ thay bước định dạng.
@Injectable()
export abstract class VnpayGatewayProvider implements PaymentProvider {
  abstract readonly name: string;
  protected readonly logger = new Logger(this.constructor.name);

  constructor(protected readonly config: AppConfig) {}

  createPaymentUrl(payment: CheckoutPayment, returnUrl: string, ipAddr: string): string {
    // PAY-7: quy đổi VND và định dạng giờ Việt Nam ngay tại biên sandbox theo ADR-0003.
    const params = {
      vnp_Version: VNP_VERSION,
      vnp_Command: 'pay',
      vnp_TmnCode: this.config.get('VNPAY_TMN_CODE'),
      vnp_Amount: String(payment.amount * VNP_AMOUNT_MULTIPLIER),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: payment.txnRef,
      vnp_OrderInfo: this.formatOrderInfo(
        payment.orderInfo ?? `Thanh toan lich ${payment.bookingCode}`,
      ),
      vnp_OrderType: 'other',
      vnp_Locale: 'vn',
      vnp_IpAddr: this.formatClientIp(ipAddr),
      vnp_CreateDate: formatVnpDate(payment.createdAt),
      vnp_ExpireDate: formatVnpDate(payment.expiresAt),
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

  // Bước thay được: cổng mock nhận nguyên văn, cổng thật phải chuẩn hóa theo đặc tả (xem VnpayProvider).
  protected formatOrderInfo(orderInfo: string): string {
    return orderInfo;
  }

  protected formatClientIp(ipAddr: string): string {
    return ipAddr;
  }

  // HC-127: chỉ lời từ chối có chữ ký mới đóng khoản hoàn (HC-62). Mọi trường hợp chưa rõ trả 503 để khoản
  // ở PENDING, admin thử lại với cùng mã yêu cầu nên cổng không hoàn hai lần.
  async refund(refund: GatewayRefund): Promise<string> {
    const tmnCode = this.config.get('VNPAY_TMN_CODE');
    const amount = String(refund.amount * VNP_AMOUNT_MULTIPLIER);
    // 02 chỉ khi hoàn đúng toàn bộ số đã thu; phần còn lại sau các lần hoàn một phần vẫn là 03.
    const type = refund.amount === refund.paidAmount ? '02' : '03';
    const params = {
      // UUID bỏ gạch nối đúng 32 ký tự, giới hạn của vnp_RequestId.
      vnp_RequestId: refund.refundId.replaceAll('-', ''),
      vnp_Version: VNP_VERSION,
      vnp_Command: 'refund',
      vnp_TmnCode: tmnCode,
      vnp_TransactionType: type,
      vnp_TxnRef: refund.txnRef,
      vnp_Amount: amount,
      vnp_TransactionNo: refund.providerTxnNo,
      vnp_TransactionDate: formatVnpDate(refund.transactionDate),
      vnp_CreateBy: refund.createBy.replace(/[^A-Za-z0-9]/g, ''),
      vnp_CreateDate: formatVnpDate(new Date()),
      vnp_IpAddr: SERVER_IP,
      vnp_OrderInfo: `Hoan tien giao dich ${refund.txnRef}`,
    };
    const answer = await callTransactionApi(
      this.transactionUrl(),
      params,
      VNP_REFUND_REQUEST_FIELDS,
      VNP_REFUND_RESPONSE_FIELDS,
      this.config.get('VNPAY_HASH_SECRET'),
    );
    const result = readRefundAnswer(answer, { tmnCode, txnRef: refund.txnRef, amount, type });
    if (result.kind === 'accepted') return result.reference;

    const context = { refundId: refund.refundId, code: answer.code };
    if (result.kind === 'refused') {
      this.logger.warn(context, 'Cổng từ chối hoàn tiền');
      throw new GatewayRefundRejectedError();
    }
    this.logger.warn(context, 'Không xác nhận được phản hồi hoàn tiền');
    throw new AppException(
      'DEPENDENCY_UNAVAILABLE',
      'Chưa xác nhận được kết quả hoàn tiền từ cổng',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  // HC-128: hỏi cổng kết quả một lượt thanh toán. Không ném lỗi, không đổi dữ liệu: service quyết định.
  async queryTransaction(query: GatewayQuery): Promise<GatewayQueryResult> {
    const tmnCode = this.config.get('VNPAY_TMN_CODE');
    const params = {
      // VNPay cấm trùng mã yêu cầu trong ngày nên mỗi lần hỏi sinh mã mới.
      vnp_RequestId: randomUUID().replaceAll('-', ''),
      vnp_Version: VNP_VERSION,
      vnp_Command: 'querydr',
      vnp_TmnCode: tmnCode,
      vnp_TxnRef: query.txnRef,
      vnp_OrderInfo: `Truy van giao dich ${query.txnRef}`,
      // Mã giao dịch VNPay là tùy chọn và chỉ có sau khi đã nhận IPN hoặc return.
      ...(query.providerTxnNo ? { vnp_TransactionNo: query.providerTxnNo } : {}),
      vnp_TransactionDate: formatVnpDate(query.createdAt),
      vnp_CreateDate: formatVnpDate(new Date()),
      vnp_IpAddr: SERVER_IP,
    };
    const answer = await callTransactionApi(
      this.transactionUrl(),
      params,
      VNP_QUERYDR_REQUEST_FIELDS,
      VNP_QUERYDR_RESPONSE_FIELDS,
      this.config.get('VNPAY_HASH_SECRET'),
    );
    const result = readQueryAnswer(answer, { tmnCode, txnRef: query.txnRef });
    if (result.outcome === 'unknown') {
      this.logger.warn(
        { txnRef: query.txnRef, code: result.code },
        'Không xác nhận được kết quả truy vấn giao dịch',
      );
    }
    return result;
  }

  // VNPAY_REFUND_URL nay dùng cho cả querydr lẫn refund; để trống thì lấy cùng máy chủ với URL thanh toán.
  private transactionUrl(): string {
    return (
      this.config.get('VNPAY_REFUND_URL') ??
      new URL(VNPAY_TRANSACTION_PATH, this.config.get('VNPAY_PAYMENT_URL')).href
    );
  }

  verifyCallback(query: unknown, source?: 'ipn' | 'return'): VerifiedCallback {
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
    if (!full.success) return { result: null, signatureValid: false, payload };
    const signatureValid = verifyVnpSignature(full.data, this.config.get('VNPAY_HASH_SECRET'));
    const parsed = vnpCallbackSchema.safeParse(full.data);
    // ADR-0003: chữ ký chỉ bao phủ trường của cổng, nên đường về từ chối cả tham số ngoài giao thức.
    const unexpected =
      source === 'return' && Object.keys(full.data).some((key) => !key.startsWith('vnp_'));
    return {
      result:
        !unexpected &&
        parsed.success &&
        parsed.data.vnp_TmnCode === this.config.get('VNPAY_TMN_CODE')
          ? toGatewayResult(parsed.data)
          : null,
      signatureValid,
      payload,
    };
  }
}
