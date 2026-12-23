/**
 * Layer listener, chỉ ở worker: báo hai bên khi đề nghị giá đổi trạng thái (spec §10).
 * Outbox giao ít nhất một lần nên đọc lại trạng thái hiện tại rồi mới phát; giao lặp chỉ phát lại cùng dữ liệu.
 * Spring: gần với @TransactionalEventListener(AFTER_COMMIT). Đường đi: outbox → đây → ResaleChatPublisher.
 */
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { z } from 'zod';
import { toOffer } from '../mapper/resale-chat.mapper';
import { ResaleChatRepository } from '../repository/resale-chat.repository';
import { ResaleChatPublisher } from '../service/resale-chat.publisher';

const answered = z.object({ offerId: z.uuid() });
const closed = z.object({ offerIds: z.array(z.uuid()) });

@Injectable()
export class OfferEventsListener {
  constructor(
    private readonly chats: ResaleChatRepository,
    private readonly publisher: ResaleChatPublisher,
  ) {}

  @OnEvent('resale.offer_answered', { suppressErrors: false })
  async onAnswered(payload: unknown): Promise<void> {
    await this.publish([answered.parse(payload).offerId]);
  }

  @OnEvent('resale.offers_closed', { suppressErrors: false })
  async onClosed(payload: unknown): Promise<void> {
    await this.publish(closed.parse(payload).offerIds);
  }

  private async publish(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const offers = await this.chats.findOffersWithPeople(ids);
    // §10: findMany không bảo đảm thứ tự, nên phát theo danh sách gốc của outbox.
    const byId = new Map(offers.map((offer) => [offer.id.toLowerCase(), offer]));
    for (const id of ids) {
      const offer = byId.get(id.toLowerCase());
      if (offer)
        await this.publisher.offerUpdated(offer.thread, {
          threadId: offer.threadId,
          offer: toOffer(offer),
        });
    }
  }
}
