/**
 * Layer service HC-36/HC-105: hết hạn giao dịch cổng và ghi audit cùng transaction.
 * PaymentExpiryProcessor gọi service khi đến hạn; Repository phân xử với IPN dưới khóa DB.
 */
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../../common/audit/audit.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { PaymentRepository } from '../repository/payment.repository';

@Injectable()
export class PaymentExpiryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentRepository,
    private readonly audit: AuditService,
  ) {}

  async expire(paymentId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // ADR-0009 mục 2: chỉ hết hạn lượt qua cổng. Booking vẫn chờ thanh toán để khách thử lại.
      const { count } = await this.payments.expireGatewayIfDue(paymentId, new Date(), tx);
      if (count === 0) return;

      // Chỉ lần UPDATE trúng dòng được ghi audit, nên chạy lại job không tạo audit thứ hai.
      await this.audit.record(
        { action: 'payment.expired', entityType: 'payment', entityId: paymentId },
        tx,
      );
    });
  }
}
