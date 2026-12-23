/**
 * Layer service HC-126: PaymentsController trả HTML kể cả khi chưa xác nhận được giao dịch.
 * ADR-0003: dùng chung xác minh và tất toán với IPN, không tin trạng thái trên trình duyệt.
 */
import { Injectable, Logger } from '@nestjs/common';
import { paymentReturnPage } from '../mapper/payment-return.mapper';
import { PaymentSettlementService } from './payment-settlement.service';

@Injectable()
export class PaymentReturnService {
  private readonly logger = new Logger(PaymentReturnService.name);
  constructor(private readonly settlement: PaymentSettlementService) {}
  async render(query: unknown) {
    try {
      return paymentReturnPage(await this.settlement.callback(query, 'return'));
    } catch {
      // ADR-0009: rollback để IPN hoặc worker thử lại, không đưa query vào log hay HTML.
      this.logger.warn('Chưa xác nhận được giao dịch khi quay về');
      return paymentReturnPage({ outcome: 'malformed' });
    }
  }
}
