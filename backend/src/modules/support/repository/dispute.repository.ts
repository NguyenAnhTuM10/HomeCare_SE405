/**
 * Layer repository (HC-63): nơi duy nhất trong support truy vấn bảng `disputes` và `dispute_history`.
 * DisputeService và DisputeAdminService gọi; mọi truy vấn dữ liệu của khách phải lọc theo customerId (chống IDOR).
 * Ràng buộc "một khiếu nại đang mở mỗi booking" do partial unique index trong DB ép, không phải ở đây.
 */
import { Injectable } from '@nestjs/common';
import type { DisputeKind, DisputeOutcome, DisputeStatus, UserRole } from '@homecare/shared';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Dispute } from '../../../generated/prisma/client';

export interface NewDispute {
  bookingId: string;
  customerId: string;
  technicianId: string | null;
  kind: DisputeKind;
  description: string;
  photoKeys: string[];
}

export interface DisputeHistoryEntry {
  disputeId: string;
  from: DisputeStatus | null;
  to: DisputeStatus;
  actorId: string | null;
  actorRole: UserRole | null;
  note?: string | null;
}

export interface DisputeListFilter {
  customerId?: string;
  status?: DisputeStatus;
  limit: number;
  cursor?: string;
}

export interface DisputeTransitionData {
  status: DisputeStatus;
  assigneeId?: string;
  // null = xóa giá trị (gỡ claim hoàn tiền), undefined = giữ nguyên.
  outcome?: DisputeOutcome | null;
  refundAmount?: number | null;
  resolutionNote?: string;
  resolvedAt?: Date;
}

@Injectable()
export class DisputeRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(data: NewDispute, tx: DbClient): Promise<Dispute> {
    return tx.dispute.create({ data });
  }

  addHistory(entry: DisputeHistoryEntry, tx: DbClient) {
    return tx.disputeHistory.create({ data: entry });
  }

  findById(id: string, tx?: DbClient): Promise<Dispute | null> {
    return (tx ?? this.prisma).dispute.findUnique({ where: { id } });
  }

  // Khách chỉ thấy khiếu nại của chính mình: sai chủ -> null -> service trả 404, không lộ sự tồn tại.
  findOwned(id: string, customerId: string): Promise<Dispute | null> {
    return this.prisma.dispute.findFirst({ where: { id, customerId } });
  }

  findActiveByBooking(bookingId: string, tx?: DbClient): Promise<Dispute | null> {
    return (tx ?? this.prisma).dispute.findFirst({
      where: { bookingId, status: { in: ['OPEN', 'REVIEWING'] } },
    });
  }

  // Mới nhất trước, sắp theo (createdAt, id). Đọc dư 1 dòng để biết còn trang sau (cùng quy ước list booking).
  // Cursor lạ trả null để service báo 400 giống nhau cho mọi trường hợp cursor sai.
  async listPage(filter: DisputeListFilter): Promise<Dispute[] | null> {
    const { customerId, status, limit, cursor } = filter;
    const base = { ...(customerId ? { customerId } : {}), ...(status ? { status } : {}) };
    let after: Dispute | null = null;
    if (cursor) {
      after = await this.prisma.dispute.findFirst({ where: { id: cursor, ...base } });
      if (!after) return null;
    }
    return this.prisma.dispute.findMany({
      where: {
        ...base,
        ...(after
          ? {
              OR: [
                { createdAt: { lt: after.createdAt } },
                { createdAt: after.createdAt, id: { lt: after.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
  }

  // HC-129: tập booking có ít nhất một khiếu nại (mọi trạng thái) để tính tỷ lệ khiếu nại.
  async findDisputedBookingIds(bookingIds: string[]): Promise<string[]> {
    if (bookingIds.length === 0) return [];
    const rows = await this.prisma.dispute.findMany({
      where: { bookingId: { in: bookingIds } },
      select: { bookingId: true },
      distinct: ['bookingId'],
    });
    return rows.map((row) => row.bookingId);
  }

  // Khóa lạc quan: UPDATE kèm version và trạng thái cũ, đếm số dòng để biết mình có thắng cuộc đua không.
  async transitionIfVersion(
    id: string,
    from: { status: DisputeStatus; version: number },
    data: DisputeTransitionData,
    tx: DbClient,
  ): Promise<number> {
    const { count } = await tx.dispute.updateMany({
      where: { id, status: from.status, version: from.version },
      data: { ...data, version: { increment: 1 } },
    });
    return count;
  }
}
