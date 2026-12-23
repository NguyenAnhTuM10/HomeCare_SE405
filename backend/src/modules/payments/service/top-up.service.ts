/**
 * Layer service HC-107/HC-126: PaymentsController mở và đọc lượt nạp tiền của KTV.
 * PAY-7: số tiền lấy từ sổ cái, cổng chính thức chỉ ký URL HTTPS của API.
 */
import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  MOBILE_TOP_UP_RETURN_URL,
  technicianTopUpCreatedEventSchema,
  type CreateTopUpResponse,
  type TopUpDetail,
} from '@homecare/shared';
import { AuditService } from '../../../common/audit/audit.service';
import { AppConfig } from '../../../common/config/app-config';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { TechnicianTopUp } from '../../../generated/prisma/client';
import { PAYMENT_PROVIDER, type PaymentProvider } from '../provider/payment-provider';
import { LedgerRepository } from '../repository/ledger.repository';
import { PaymentRepository } from '../repository/payment.repository';
import { assertSameGateway } from '../domain/gateway-session';

const EXPIRY_MS = 15 * 60_000;
const MAX_VND = 2_147_483_647;

@Injectable()
export class TopUpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentRepository,
    private readonly ledger: LedgerRepository,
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
      const existing = await this.payments.findActiveTopUp(technicianId, now, tx);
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
      const created = await this.payments.createTopUp(
        {
          technicianId,
          amount: -available,
          provider: this.provider.name,
          txnRef: randomBytes(12).toString('hex').toUpperCase(),
          expiresAt: new Date(now.getTime() + EXPIRY_MS),
          createdAt: now,
        },
        tx,
      );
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
        this.provider.name === 'mock-vnpay' && returnTo === 'MOBILE'
          ? MOBILE_TOP_UP_RETURN_URL
          : this.config.get('VNPAY_RETURN_URL'),
        ipAddr,
      ),
    };
  }

  async get(id: string, technicianId: string): Promise<TopUpDetail> {
    const topUp = await this.payments.findOwnedTopUp(id, technicianId);
    if (!topUp) throw AppException.notFound('Không tìm thấy giao dịch nạp tiền');
    return this.detail(topUp);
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
