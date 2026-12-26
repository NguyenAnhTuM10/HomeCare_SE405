/**
 * Service rút tiền từ Ví (docs/specs/wallet.md mục 3). Chủ ví gửi yêu cầu, tiền bị giữ ngay; admin nhận xử lý,
 * chuyển khoản ngoài hệ thống rồi ghi mã giao dịch, hoặc từ chối thì tiền trở lại ví.
 */
import { Injectable } from '@nestjs/common';
import {
  WITHDRAWAL_DECIDED_EVENT,
  withdrawalDecidedSchema,
  type AdminWithdrawal,
  type ReleaseWithdrawal,
  type RequestWithdrawal,
  type WithdrawalStatus,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { Prisma, WalletWithdrawal } from '../../../generated/prisma/client';
import { UserDirectoryService } from '../../identity';
import { assertClaimedBy, assertWithdrawalTransition } from '../domain/withdrawal.state';
import { toAdminWithdrawal } from '../mapper/withdrawal.mapper';
import { WithdrawalRepository } from '../repository/withdrawal.repository';
import { WalletLedgerService } from './wallet-ledger.service';

export type NewWithdrawal = Omit<RequestWithdrawal, 'password'> & { ownerId: string };

@Injectable()
export class WithdrawalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly withdrawals: WithdrawalRepository,
    private readonly ledger: WalletLedgerService,
    private readonly users: UserDirectoryService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /**
   * Lập yêu cầu và giữ tiền trong cùng giao dịch. Bên gọi phải giữ `lockOwner` và tính `available` dưới khóa đó;
   * module này không biết tiền bán và hoa hồng nên không tự tính được số dư chung.
   */
  async open(
    { ownerId, amount, bankCode, accountNumber, accountName }: NewWithdrawal,
    available: number,
    tx: DbClient,
  ): Promise<WalletWithdrawal> {
    if (await this.withdrawals.hasPending(ownerId, tx))
      throw AppException.conflict(
        'WITHDRAWAL_NOT_ALLOWED',
        'Bạn đang có một yêu cầu rút tiền chờ xử lý',
      );
    if (amount > available)
      throw AppException.conflict('WITHDRAWAL_INSUFFICIENT', 'Số tiền rút vượt quá số dư rút được');
    const accountLast4 = accountNumber.slice(-4);
    const row = await this.withdrawals.create(
      { ownerId, amount, bankCode, accountNumber, accountName, accountLast4 },
      tx,
    );
    await this.ledger.holdWithdrawal(row, tx);
    await this.record(row, 'wallet.withdrawal_requested', { id: ownerId }, tx, { bankCode });
    return row;
  }

  listOf(ownerId: string, tx: DbClient) {
    return this.withdrawals.listOf(ownerId, tx);
  }

  async listForAdmin(status: WithdrawalStatus, adminId: string): Promise<AdminWithdrawal[]> {
    const rows = await this.withdrawals.listByStatus(status);
    const names = await this.users.usersByIds([...new Set(rows.map(({ ownerId }) => ownerId))]);
    return rows.map((row) => toAdminWithdrawal(row, names.get(row.ownerId) ?? '', adminId));
  }

  /** Nhận xử lý để thấy số tài khoản đầy đủ. Người khác đã nhận thì từ chối, nên không ai chuyển khoản trùng. */
  claim(id: string, adminId: string): Promise<AdminWithdrawal> {
    return this.change(id, adminId, async (row, tx) => {
      if (row.status !== 'PENDING') assertWithdrawalTransition(row.status, 'PAID');
      if (row.claimedBy === adminId) return row;
      if (row.claimedBy) assertClaimedBy(row.claimedBy, adminId);
      await this.record(row, 'wallet.withdrawal_claimed', { id: adminId, admin: true }, tx);
      return this.withdrawals.update(id, { claimedBy: adminId, claimedAt: new Date() }, tx);
    });
  }

  /** Mọi admin đều bỏ nhận được để yêu cầu không kẹt khi người nhận vắng; phải ghi lý do. */
  release(
    id: string,
    adminId: string,
    { note, claimedAt }: ReleaseWithdrawal,
  ): Promise<AdminWithdrawal> {
    return this.change(id, adminId, async (row, tx) => {
      if (row.status !== 'PENDING') assertWithdrawalTransition(row.status, 'PAID');
      if (row.claimedAt?.toISOString() !== claimedAt)
        throw AppException.conflict('CONFLICT', 'Lượt nhận xử lý đã thay đổi, hãy tải lại');
      const details = { note, claimedBy: row.claimedBy };
      await this.record(
        row,
        'wallet.withdrawal_released',
        { id: adminId, admin: true },
        tx,
        details,
      );
      return this.withdrawals.update(id, { claimedBy: null, claimedAt: null }, tx);
    });
  }

  /** Đã chuyển khoản. Gửi lại đúng mã của yêu cầu đã trả thì nhận kết quả cũ. */
  pay(id: string, adminId: string, reference: string): Promise<AdminWithdrawal> {
    return this.change(id, adminId, async (row, tx) => {
      if (row.status === 'PAID' && row.reference === reference) return row;
      assertWithdrawalTransition(row.status, 'PAID');
      assertClaimedBy(row.claimedBy, adminId);
      if (await this.withdrawals.isReferenceUsed(reference, tx))
        throw AppException.conflict(
          'CONFLICT',
          'Mã giao dịch này đã dùng cho một yêu cầu rút khác',
        );
      return this.close(row, adminId, { status: 'PAID', reference }, tx);
    });
  }

  reject(id: string, adminId: string, note: string): Promise<AdminWithdrawal> {
    return this.change(id, adminId, async (row, tx) => {
      if (row.status === 'REJECTED' && row.note === note) return row;
      assertWithdrawalTransition(row.status, 'REJECTED');
      assertClaimedBy(row.claimedBy, adminId);
      await this.ledger.returnWithdrawal(row, tx);
      return this.close(row, adminId, { status: 'REJECTED', note }, tx);
    });
  }

  private async change(
    id: string,
    adminId: string,
    step: (row: WalletWithdrawal, tx: DbClient) => Promise<WalletWithdrawal>,
  ): Promise<AdminWithdrawal> {
    const row = await this.prisma.$transaction(async (tx) => {
      const locked = await this.withdrawals.lock(id, tx);
      if (!locked) throw AppException.notFound('Không tìm thấy yêu cầu rút tiền');
      return step(locked, tx);
    });
    const names = await this.users.usersByIds([row.ownerId]);
    return toAdminWithdrawal(row, names.get(row.ownerId) ?? '', adminId);
  }

  /** Đóng yêu cầu: xóa số tài khoản đầy đủ, ghi audit và báo chủ ví, tất cả trong một giao dịch. */
  private async close(
    row: WalletWithdrawal,
    adminId: string,
    decision: { status: 'PAID'; reference: string } | { status: 'REJECTED'; note: string },
    tx: DbClient,
  ): Promise<WalletWithdrawal> {
    const { status } = decision;
    const closed = await this.withdrawals.update(
      row.id,
      { ...decision, accountNumber: null, decidedAt: new Date() },
      tx,
    );
    const action = status === 'PAID' ? 'wallet.withdrawal_paid' : 'wallet.withdrawal_rejected';
    await this.record(row, action, { id: adminId, admin: true }, tx, decision);
    await this.outbox.enqueue(tx, {
      type: WITHDRAWAL_DECIDED_EVENT,
      aggregateType: 'wallet_withdrawal',
      aggregateId: row.id,
      payload: withdrawalDecidedSchema.parse({
        withdrawalId: row.id,
        ownerId: row.ownerId,
        amount: row.amount,
        status,
      }),
    });
    return closed;
  }

  /** Audit chỉ ghi 4 số cuối, không bao giờ ghi số tài khoản đầy đủ. */
  private record(
    { id, ownerId, amount, accountLast4 }: WalletWithdrawal,
    action: string,
    actor: { id: string; admin?: boolean },
    tx: DbClient,
    details: Prisma.InputJsonObject = {},
  ): Promise<void> {
    return this.audit.record(
      {
        action,
        entityType: 'wallet_withdrawal',
        entityId: id,
        actorId: actor.id,
        ...(actor.admin ? { actorRole: 'ADMIN' as const } : {}),
        metadata: { ownerId, amount, accountLast4, ...details },
      },
      tx,
    );
  }
}
