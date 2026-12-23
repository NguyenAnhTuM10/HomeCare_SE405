/**
 * Phát sự kiện chat đồ cũ tới đúng hai người trong cuộc (spec §6.8, §10). Dùng được ở cả API và worker.
 * Dữ liệu đã commit nên phát lỗi chỉ ghi log, app tải lại bằng REST. Log không được chứa nội dung tin.
 * Spring: gần với SimpMessagingTemplate. Đường đi: service (sau commit) hoặc OfferEventsListener → đây → socket của
 * hai người.
 */
import { Injectable, Logger } from '@nestjs/common';
import { ServerEvent, type ResaleMessage, type ResaleOfferUpdated } from '@homecare/shared';
import { RealtimeEmitter } from '../../realtime';

type People = { buyerId: string; sellerId: string };

@Injectable()
export class ResaleChatPublisher {
  private readonly logger = new Logger(ResaleChatPublisher.name);

  constructor(private readonly realtime: RealtimeEmitter) {}

  messageCreated(people: People, message: ResaleMessage): Promise<void> {
    return this.emit(people, ServerEvent.RESALE_MESSAGE_CREATED, message);
  }

  offerUpdated(people: People, payload: ResaleOfferUpdated): Promise<void> {
    return this.emit(people, ServerEvent.RESALE_OFFER_UPDATED, payload);
  }

  // Cả hai phía đều nhận, vì người gửi có thể đang mở thêm thiết bị khác.
  private async emit({ buyerId, sellerId }: People, event: ServerEvent, payload: object) {
    const results = await Promise.allSettled(
      [buyerId, sellerId].map((id) => this.realtime.emitToUser(id, event, payload)),
    );
    if (results.some(({ status }) => status === 'rejected'))
      this.logger.warn(`Không phát được ${event}`);
  }
}
