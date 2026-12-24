// [GoF: Observer] Đơn đổi trạng thái chỉ ghi sự kiện vào outbox; ai cần biết thì tự nghe (tin socket ở đây, thông báo ở
// NotificationsListener), nên thêm người nghe mới không phải sửa luồng tiền.
// Worker: chuyển sự kiện đơn đổi trạng thái thành tin socket cho từng bên. Mất tin thì app tự tải lại khi mở màn.
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ServerEvent } from '@homecare/shared';
import { z } from 'zod';
import { RealtimeEmitter } from '../../realtime';

const orderUpdated = z.object({ userId: z.uuid(), sellerOrderId: z.uuid() });

@Injectable()
export class OrderEventsListener {
  constructor(private readonly realtime: RealtimeEmitter) {}

  @OnEvent(ServerEvent.ORDER_UPDATED, { suppressErrors: false })
  async onUpdated(event: unknown) {
    const { userId, sellerOrderId } = orderUpdated.parse(event);
    await this.realtime.emitToUser(userId, ServerEvent.ORDER_UPDATED, { sellerOrderId });
  }
}
