/**
 * Layer provider HC-36: tích hợp sandbox VNPay 2.1 theo ADR-0003.
 * PaymentService và PaymentIpnService gọi qua PaymentProvider; chữ ký dùng helper shared.
 * HC-125: phần URL và chữ ký chung với cổng chính thức nằm ở VnpayGatewayProvider; file này còn phần hoàn tiền.
 */
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  signVnpParams,
  SANDBOX_REFUND_PATH,
  sandboxRefundRejectionSchema,
  sandboxRefundSuccessSchema,
  verifyVnpSignature,
  VNP_AMOUNT_MULTIPLIER,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { GatewayRefundRejectedError, type GatewayRefund } from './payment-provider';
import { VnpayGatewayProvider } from './vnpay-gateway.provider';

@Injectable()
export class MockVnpayProvider extends VnpayGatewayProvider {
  readonly name = 'mock-vnpay';
  private readonly logger = new Logger(MockVnpayProvider.name);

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
}
