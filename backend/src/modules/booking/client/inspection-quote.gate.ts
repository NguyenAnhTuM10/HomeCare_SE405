/**
 * Cổng lớp client booking cho luồng sửa khi kiểm định (spec resale §6.2).
 * Module sở hữu phiếu đăng ký điều kiện, booking gọi dưới khóa trong cùng giao dịch.
 */
import { Injectable } from '@nestjs/common';
import type { InspectionRepairCategory } from '@homecare/shared';
import type { DbClient } from '../../../common/prisma/prisma.service';

type InspectionQuoteChecker = (
  bookingId: string,
  tx: DbClient,
) => Promise<{ category: InspectionRepairCategory } | null>;

/** Spring: @Component. Đường đi: RepairQuoteService → đây → hàm do ResaleRepairService đăng ký để kiểm tra phiếu. */
@Injectable()
export class InspectionQuoteGate {
  private checker?: InspectionQuoteChecker;

  register(fn: InspectionQuoteChecker): void {
    this.checker = fn;
  }

  async check(bookingId: string, tx: DbClient) {
    // Spec resale §6.2: khi chưa có nơi kiểm tra phiếu lần một, mặc định từ chối.
    return this.checker ? this.checker(bookingId, tx) : null;
  }
}
