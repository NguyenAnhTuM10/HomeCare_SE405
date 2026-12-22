import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  MOBILE_TOP_UP_RETURN_URL,
  technicianTopUpCreatedEventSchema,
  technicianTopUpFailedEventSchema,
  technicianTopUpSucceededEventSchema,
  VNP_IPN_RESPONSE_CODE,
  type CreateTopUpResponse,
  type TopUpDetail,
  type VnpIpnResponseCode,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import type { TechnicianTopUp } from '../../../generated/prisma/client';
import { decideIpn, type IpnParams } from '../domain/payment-ipn';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../provider/payment-provider';
import { LedgerRepository } from '../repository/ledger.repository';
import { DispatchLimitService } from './dispatch-limit.service';
import { assertSameGateway } from '../domain/gateway-session';

const EXPIRY_MS = 15 * 60_000;
const MAX_VND = 2_147_483_647;

@Injectable()
export class TopUpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerRepository,
    private readonly dispatchLimit: DispatchLimitService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  async create(
    technicianId: string,
    ipAddr: string,
    returnTo?: 'MOBILE',
  ): Promise<CreateTopUpResponse> {
    const topUp = await this.prisma.$transaction(async (tx) => {
      await this.ledger.lockTechnician(technicianId, tx);
      const available = (await this.ledger.sumAvailable(technicianId, tx))._sum.amount ?? 0;
      if (available >= 0 || -available > MAX_VND) {
        throw AppException.conflict('PAYMENT_NOT_ALLOWED', 'Không có khoản nợ hợp lệ để nạp tiền');
      }
      const now = new Date();
      const existing = await tx.technicianTopUp.findFirst({
        where: { technicianId, status: 'PENDING', expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        // HC-125: xét cổng trước số nợ, vì phiên của cổng khác thì số tiền đúng cũng không dùng lại được.
        assertSameGateway(existing, this.provider);
        if (existing.amount !== -available) {
          throw AppException.conflict(
            'CONFLICT',
            'Số nợ đã thay đổi, vui lòng chờ giao dịch cũ hết hạn',
          );
        }
        return existing;
      }
      const created = await tx.technicianTopUp.create({
        data: {
          technicianId,
          amount: -available,
          provider: this.provider.name,
          txnRef: randomBytes(12).toString('hex').toUpperCase(),
          expiresAt: new Date(now.getTime() + EXPIRY_MS),
          createdAt: now,
        },
      });
      // Parse theo hợp đồng shared: payload sai làm rollback cả giao dịch nạp.
      const payload = technicianTopUpCreatedEventSchema.parse({
        topUpId: created.id,
        technicianId,
        amount: created.amount,
        expiresAt: created.expiresAt.toISOString(),
      });
      await this.audit.record(
        {
          action: 'technician.top_up_created',
          entityType: 'technician_top_up',
          entityId: created.id,
          actorId: technicianId,
          actorRole: 'TECHNICIAN',
          metadata: payload,
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'technician.top_up_created',
        aggregateType: 'technician_top_up',
        aggregateId: created.id,
        payload,
      });
      return created;
    });
    return {
      topUpId: topUp.id,
      status: topUp.status,
      amount: topUp.amount,
      expiresAt: topUp.expiresAt.toISOString(),
      paymentUrl: this.provider.createPaymentUrl(
        { ...topUp, bookingCode: topUp.id, orderInfo: `Nap tien tra no hoa hong ${topUp.id}` },
        returnTo === 'MOBILE' ? MOBILE_TOP_UP_RETURN_URL : this.config.get('VNPAY_RETURN_URL'),
        ipAddr,
      ),
    };
  }

  async get(id: string, technicianId: string): Promise<TopUpDetail> {
    const topUp = await this.prisma.technicianTopUp.findFirst({ where: { id, technicianId } });
    if (!topUp) throw AppException.notFound('Không tìm thấy giao dịch nạp tiền');
    return this.detail(topUp);
  }

  findByReference(txnRef: string, tx: DbClient) {
    return tx.technicianTopUp.findUnique({ where: { txnRef, provider: this.provider.name } });
  }

  async handleIpn(
    topUp: TechnicianTopUp,
    params: IpnParams,
    tx: DbClient,
  ): Promise<VnpIpnResponseCode> {
    await tx.$queryRaw`SELECT 1 FROM "technician_top_ups" WHERE "id" = ${topUp.id}::uuid FOR UPDATE`;
    const current = await tx.technicianTopUp.findUniqueOrThrow({ where: { id: topUp.id } });
    const now = new Date();
    const decision = decideIpn({ ...current, method: 'GATEWAY' }, params, true, now);
    if (!('status' in decision)) return decision.code;
    const succeeded = decision.status === 'SUCCEEDED';
    await tx.technicianTopUp.update({
      where: { id: current.id },
      data: {
        status: decision.status,
        ...(succeeded ? { paidAt: now, providerTxnNo: params.vnp_TransactionNo } : {}),
      },
    });
    if (!succeeded) {
      await this.audit.record(
        {
          action: 'technician.top_up_failed',
          entityType: 'technician_top_up',
          entityId: current.id,
          metadata: { status: decision.status },
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'technician.top_up_failed',
        aggregateType: 'technician_top_up',
        aggregateId: current.id,
        payload: technicianTopUpFailedEventSchema.parse({
          topUpId: current.id,
          technicianId: current.technicianId,
          status: decision.status,
        }),
      });
      return decision.code;
    }
    await this.ledger.lockTechnician(current.technicianId, tx);
    const { entry, inserted } = await this.ledger.insertEntry(
      {
        technicianId: current.technicianId,
        kind: 'TOP_UP',
        amount: current.amount,
        status: 'AVAILABLE',
        availableAt: now,
        releasedAt: now,
        sourceKey: `technician.top_up_succeeded:${current.id}`,
      },
      tx,
    );
    if (inserted) await this.dispatchLimit.reconcile(current.technicianId, tx);
    const payload = technicianTopUpSucceededEventSchema.parse({
      topUpId: current.id,
      technicianId: current.technicianId,
      entryId: entry.id,
      amount: current.amount,
      paidAt: now.toISOString(),
    });
    await this.audit.record(
      {
        action: 'technician.top_up_succeeded',
        entityType: 'technician_top_up',
        entityId: current.id,
        metadata: payload,
      },
      tx,
    );
    await this.outbox.enqueue(tx, {
      type: 'technician.top_up_succeeded',
      aggregateType: 'technician_top_up',
      aggregateId: current.id,
      payload,
    });
    return VNP_IPN_RESPONSE_CODE.CONFIRMED;
  }

  private detail(topUp: TechnicianTopUp): TopUpDetail {
    return {
      topUpId: topUp.id,
      status:
        topUp.status === 'PENDING' && topUp.expiresAt <= new Date() ? 'EXPIRED' : topUp.status,
      amount: topUp.amount,
      paidAt: topUp.paidAt?.toISOString() ?? null,
      expiresAt: topUp.expiresAt.toISOString(),
    };
  }
}
