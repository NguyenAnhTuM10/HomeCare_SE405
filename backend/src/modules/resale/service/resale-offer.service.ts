/**
 * Layer service: trả giá và trả lời (spec §6.9). Đồng ý giá chỉ là lời hẹn, không giữ máy và không vào `payments`.
 *
 * Mọi lần đổi trạng thái đề nghị đi một đường: đổi trong DB và ghi outbox cùng giao dịch, worker phát socket và
 * thông báo sau (`listener/offer-events.listener.ts`). Nhờ vậy nơi nào đóng đề nghị cũng không phải nhớ báo cho ai.
 * Spring: @Service. Đường đi: ResaleChatController → đây → domain/offer.policy → ResaleChatRepository → mapper.
 */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { CreateResaleOfferInput, ResaleMessage, ResaleOffer } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type DbClient } from '../../../common/prisma/prisma.service';
import {
  assertAnswerable,
  assertOfferAmount,
  assertOfferQuota,
  OFFER_WINDOW_MS,
} from '../domain/offer.policy';
import { toMessage, toOffer } from '../mapper/resale-chat.mapper';
import { ResaleChatRepository } from '../repository/resale-chat.repository';
import { ResaleModerationRepository } from '../repository/resale-moderation.repository';
import { ResaleRepository } from '../repository/resale.repository';
import { ResaleAccessService } from './resale-access.service';
import { ResaleChatPublisher } from './resale-chat.publisher';

@Injectable()
export class ResaleOfferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly resale: ResaleRepository,
    private readonly chats: ResaleChatRepository,
    private readonly outbox: OutboxService,
    private readonly publisher: ResaleChatPublisher,
    private readonly access: ResaleAccessService,
    private readonly moderation: ResaleModerationRepository,
  ) {}

  /**
   * Thứ tự: khóa tin → tin còn hiện, không phải của mình → khung giá → số lần → mở cuộc trò chuyện → đóng đề nghị
   * cũ → tạo đề nghị và thẻ trong chat → outbox `resale.offer_created`. Phát tin mới sau commit.
   */
  async create(
    buyerId: string,
    listingId: string,
    input: CreateResaleOfferInput,
  ): Promise<ResaleMessage> {
    const { thread, message } = await this.prisma.$transaction(async (tx) => {
      await this.access.assertAllowed(buyerId, tx);
      if (!(await this.resale.lockListing(listingId, null, tx)))
        throw AppException.notFound('Không tìm thấy tin đăng');
      const now = new Date();
      const listing = await this.resale.findMarketListing(listingId, now, tx);
      if (!listing || listing.askingPrice === null)
        throw AppException.notFound('Không tìm thấy tin đăng');
      if (listing.sellerId === buyerId)
        throw AppException.conflict('RESALE_OWN_LISTING', 'Không thể trả giá tin của chính bạn');
      assertOfferAmount(input.amount, listing.askingPrice);
      assertOfferQuota(
        await this.chats.countRecentOffers(
          listingId,
          buyerId,
          new Date(now.getTime() - OFFER_WINDOW_MS),
          tx,
        ),
      );

      // §6.9: đóng đề nghị cũ trước khi tạo thẻ để giữ duy nhất một đề nghị còn hiệu lực.
      const thread = await this.chats.openThread(
        { listingId, buyerId, sellerId: listing.sellerId },
        tx,
      );
      await this.recordClosed(
        listingId,
        await this.chats.closeOffers({ listingId, buyerId }, tx),
        tx,
      );
      const offer = await this.chats.createOffer(
        {
          threadId: thread.id,
          listingId,
          buyerId,
          amount: input.amount,
          listingPrice: listing.askingPrice,
          message: input.message ?? null,
        },
        tx,
      );
      const { row } = await this.chats.addMessage(
        {
          threadId: thread.id,
          senderId: buyerId,
          clientMessageId: randomUUID(),
          body: input.message ?? '',
          offerId: offer.id,
        },
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'resale.offer_created',
        aggregateType: 'resale_offer',
        aggregateId: offer.id,
        payload: {
          offerId: offer.id,
          threadId: thread.id,
          listingId,
          sellerId: listing.sellerId,
          amount: offer.amount,
        },
      });
      return { thread, message: toMessage(row, thread) };
    });
    await this.publisher.messageCreated(thread, message);
    return message;
  }

  // Khóa tin trước rồi mới đọc lại đề nghị, để đổi giá hoặc ẩn tin không chen vào giữa. Người khác: 404.
  async answer(sellerId: string, offerId: string, accepted: boolean): Promise<ResaleOffer> {
    return this.prisma.$transaction(async (tx) => {
      // §6.7: lần đọc đầu chỉ tìm mã tin của đúng người bán; mọi quyết định ở dưới khóa.
      const reference = await this.chats.findOfferForSeller(offerId, sellerId, tx);
      await this.access.lockUsers(reference ? [sellerId, reference.buyerId] : [sellerId], tx);
      await this.access.assertAllowed(sellerId, tx);
      if (!reference || !(await this.resale.lockListing(reference.listingId, sellerId, tx)))
        throw AppException.notFound('Không tìm thấy đề nghị trả giá');
      const offer = await this.chats.findOfferForSeller(offerId, sellerId, tx);
      if (!offer) throw AppException.notFound('Không tìm thấy đề nghị trả giá');
      const now = new Date();
      const listing = await this.resale.findMarketListing(offer.listingId, now, tx);
      const buyerBlocked = Boolean(await this.moderation.activeBlock(offer.buyerId, tx));
      assertAnswerable(offer, {
        visible: Boolean(listing) && !buyerBlocked,
        askingPrice: listing?.askingPrice ?? null,
      });
      const updated = await this.chats.answerOffer(
        offerId,
        accepted ? 'ACCEPTED' : 'DECLINED',
        now,
        tx,
      );
      await this.outbox.enqueue(tx, {
        type: 'resale.offer_answered',
        aggregateType: 'resale_offer',
        aggregateId: offerId,
        payload: {
          offerId,
          threadId: offer.threadId,
          listingId: offer.listingId,
          buyerId: offer.buyerId,
          accepted,
        },
      });
      return toOffer(updated);
    });
  }

  /**
   * Đóng mọi đề nghị còn sống của một tin trong giao dịch của nơi gọi: đổi giá, ẩn tin, hết hạn, khiếu nại, vô hiệu
   * phiếu. Nơi gọi đã khóa tin. Ghi một sự kiện outbox `resale.offers_closed` với các id đã đóng.
   */
  async closeForListing(listingId: string, tx: DbClient): Promise<void> {
    await this.recordClosed(listingId, await this.chats.closeOffers({ listingId }, tx), tx);
  }
  // §6.6: khóa người mua chỉ đóng đề nghị của người đó trên tin của người khác.
  async closeForBuyer(listingId: string, buyerId: string, tx: DbClient): Promise<void> {
    await this.recordClosed(
      listingId,
      await this.chats.closeOffers({ listingId, buyerId }, tx),
      tx,
    );
  }

  // §10: worker đọc lại đề nghị đã đóng rồi phát cho đúng hai bên sau commit.
  private async recordClosed(listingId: string, offerIds: string[], tx: DbClient): Promise<void> {
    if (!offerIds.length) return;
    await this.outbox.enqueue(tx, {
      type: 'resale.offers_closed',
      aggregateType: 'resale_listing',
      aggregateId: listingId,
      payload: { listingId, offerIds },
    });
  }
}
