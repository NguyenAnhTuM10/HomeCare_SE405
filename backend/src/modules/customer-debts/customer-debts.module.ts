/**
 * Cấu hình module customer-debts (HC-106): sổ nợ của khách, dùng chung cho tiến trình api và worker.
 * Chỉ dựa vào shared kernel (Prisma, audit, outbox) để booking import được mà không tạo vòng.
 */
import { Module } from '@nestjs/common';
import { CustomerDebtRepository } from './repository/customer-debt.repository';
import { CustomerDebtService } from './service/customer-debt.service';

@Module({
  providers: [CustomerDebtRepository, CustomerDebtService],
  exports: [CustomerDebtService],
})
export class CustomerDebtsModule {}
