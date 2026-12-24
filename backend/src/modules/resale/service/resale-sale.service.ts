/** Layer service: khóa, giữ và kết thúc tin đồ cũ trong giao dịch đơn hàng. */
import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import type { DbClient } from '../../../common/prisma/prisma.service';
import type { SaleLine } from '../../shop';
import { ResaleChatRepository } from '../repository/resale-chat.repository';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleHistoryService } from './resale-history.service';
import { ResaleOfferService } from './resale-offer.service';

export abstract class ResaleSaleService {
  abstract lockForSale(ids: string[], buyerId: string, tx: DbClient): Promise<SaleLine[]>;
  abstract hold(listingId: string, until: Date, tx: DbClient): Promise<void>;
  abstract releaseHold(listingId: string, tx: DbClient): Promise<void>;
  abstract markSold(listingId: string, tx: DbClient): Promise<void>;
  /** Hủy trước khi giao: hàng chưa rời tay người bán nên phiếu kiểm còn giá trị, tin trở lại chợ. */
  abstract reopenAfterCancel(listingId: string, tx: DbClient): Promise<void>;
  abstract reopenAfterReturn(listingId: string, tx: DbClient): Promise<void>;
}

const unavailable = () => AppException.conflict('ITEM_UNAVAILABLE', 'Tin không còn bán được');

@Injectable()
export class PrismaResaleSaleService implements ResaleSaleService {
  constructor(
    private readonly resale: ResaleRepository,
    private readonly history: ResaleHistoryService,
    private readonly offers: ResaleOfferService,
    private readonly chats: ResaleChatRepository,
  ) {}

  async lockForSale(ids: string[], buyerId: string, tx: DbClient): Promise<SaleLine[]> {
    const normalized = ids.map((id) => id.toLowerCase());
    const unique = [...new Set(normalized)].sort();
    if (unique.length !== ids.length) throw unavailable();
    for (const id of unique) {
      if (!(await this.resale.lockListing(id, null, tx))) throw unavailable();
    }
    const now = new Date();
    const offers = await this.chats.acceptedOffers(unique, buyerId, tx);
    const prices = new Map(offers.map((offer) => [offer.listingId, offer]));
    return Promise.all(
      normalized.map(async (id) => {
        const row = await this.resale.findMarketListing(id, now, tx);
        if (
          !row ||
          row.askingPrice === null ||
          row.sellerId === buyerId ||
          row.soldAt ||
          (row.heldUntil && row.heldUntil > now)
        )
          throw unavailable();
        const offer = prices.get(id);
        return {
          ref: { kind: 'LISTING', id },
          variantId: null,
          sellerId: row.sellerId,
          category: row.category,
          title: row.title ?? [row.brand, row.model].join(' '),
          variantLabel: null,
          photoKey: row.photoKeys[0] ?? null,
          unitPrice: offer?.listingPrice === row.askingPrice ? offer.amount : row.askingPrice,
          district: row.district ?? '',
        };
      }),
    );
  }

  async hold(listingId: string, until: Date, tx: DbClient) {
    await this.resale.updateListing(listingId, { heldUntil: until }, tx);
  }

  async releaseHold(listingId: string, tx: DbClient) {
    await this.resale.updateListing(listingId, { heldUntil: null }, tx);
  }

  async markSold(listingId: string, tx: DbClient) {
    const row = await this.lock(listingId, tx);
    if (row.soldAt) return;
    await this.resale.updateListing(
      listingId,
      { soldAt: new Date(), heldUntil: null, status: 'HIDDEN', hiddenReason: 'SOLD' },
      tx,
    );
    await this.offers.closeForListing(listingId, tx);
    await this.history.record(
      { listingId, from: row.status, to: 'HIDDEN', actorId: null, reason: 'listing_sold' },
      tx,
    );
  }

  async reopenAfterCancel(listingId: string, tx: DbClient) {
    const row = await this.lock(listingId, tx);
    if (!row.soldAt) return;
    const back = {
      soldAt: null,
      heldUntil: null,
      hiddenReason: null,
      status: 'PUBLISHED' as const,
    };
    await this.resale.updateListing(listingId, back, tx);
    // Phiếu có thể hết hạn hoặc bị khiếu nại trong lúc giữ: khi đó tin nằm ẩn để người bán xử lý.
    const visible = await this.resale.findMarketListing(listingId, new Date(), tx);
    if (!visible)
      await this.resale.updateListing(listingId, { status: 'HIDDEN', hiddenReason: 'EXPIRED' }, tx);
    const to = visible ? 'PUBLISHED' : 'HIDDEN';
    await this.history.record(
      { listingId, from: row.status, to, actorId: null, reason: 'order_cancelled' },
      tx,
    );
  }

  async reopenAfterReturn(listingId: string, tx: DbClient) {
    const row = await this.lock(listingId, tx);
    if (!row.soldAt) return;
    if (row.currentInspectionId)
      await this.resale.updateInspection(
        row.currentInspectionId,
        { invalidatedAt: new Date() },
        tx,
      );
    await this.resale.updateListing(
      listingId,
      {
        soldAt: null,
        heldUntil: null,
        status: 'HIDDEN',
        hiddenReason: 'PAUSED',
        currentInspectionId: null,
        serialKey: null,
      },
      tx,
    );
    await this.history.record(
      { listingId, from: row.status, to: 'HIDDEN', actorId: null, reason: 'listing_returned' },
      tx,
    );
  }

  private async lock(id: string, tx: DbClient) {
    if (!(await this.resale.lockListing(id, null, tx))) throw unavailable();
    const row = await this.resale.findListing(id, tx);
    if (!row) throw unavailable();
    return row;
  }
}
