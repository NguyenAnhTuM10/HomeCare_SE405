/**
 * Layer service HC-36: xử lý callback server-to-server từ PaymentsController.
 * HC-126/HC-128: giữ mã phản hồi IPN, chuyển xác thực và luồng ghi sang PaymentSettlementService.
 */
import { Injectable, Logger } from '@nestjs/common';
import {
  VNP_IPN_RESPONSE_MESSAGE,
  type VnpIpnResponse,
  type VnpIpnResponseCode,
} from '@homecare/shared';
import { Counter } from 'prom-client';
import { metricsRegistry } from '../../../common/metrics/metrics';
import { toIpnResponseCode } from '../mapper/ipn-response.mapper';
import { PaymentSettlementService } from './payment-settlement.service';

// Theo dõi lỗi và IPN lặp chỉ theo mã cố định, không đưa chữ ký hoặc mã giao dịch vào metric.
const paymentIpnTotal = new Counter({
  name: 'payment_ipn_total',
  help: 'Payment IPN responses by merchant response code',
  labelNames: ['code'] as const,
  registers: [metricsRegistry],
});

@Injectable()
export class PaymentIpnService {
  private readonly logger = new Logger(PaymentIpnService.name);

  constructor(private readonly settlement: PaymentSettlementService) {}

  async handle(query: unknown): Promise<VnpIpnResponse> {
    let code: VnpIpnResponseCode;
    try {
      code = toIpnResponseCode((await this.settlement.callback(query, 'ipn')).outcome);
    } catch (error) {
      // 99 cho cổng thử lại sau rollback. Chỉ log loại lỗi, tránh lộ query hoặc chữ ký (quy tắc 8).
      this.logger.error(
        { errorType: error instanceof Error ? error.name : 'Unknown' },
        'Giao dịch IPN bị rollback',
      );
      code = toIpnResponseCode('malformed');
    }
    paymentIpnTotal.inc({ code });
    return { RspCode: code, Message: VNP_IPN_RESPONSE_MESSAGE[code] };
  }
}
