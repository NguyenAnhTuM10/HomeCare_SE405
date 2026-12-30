// [GoF: Observer] Đơn đổi trạng thái chỉ ghi sự kiện vào outbox; ai cần biết thì tự nghe (tin socket ở đây, thông báo ở
// NotificationsListener), nên thêm người nghe mới không phải sửa luồng tiền.
// Worker: chuyển sự kiện đơn đổi trạng thái thành tin socket cho từng bên. Mất tin thì app tự tải lại khi mở màn.
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ServerEvent } from '@homecare/shared';
import { z } from 'zod';
import { refOf } from '../../../common/market/item-ref';
import { RealtimeEmitter } from '../../realtime';
import { MarketInterestService } from '../ports';
import { OrderPaymentRepository } from '../repository/order-payment.repository';

const orderUpdated = z.object({ userId: z.uuid(), sellerOrderId: z.uuid() });
const orderPaid = z.object({ orderId: z.uuid(), late: z.number() });

@Injectable()
export class OrderEventsListener {
  constructor(
    private readonly realtime: RealtimeEmitter,
    private readonly payments: OrderPaymentRepository,
    private readonly interest: MarketInterestService,
  ) {}

  @OnEvent(ServerEvent.ORDER_UPDATED, { suppressErrors: false })
  async onUpdated(event: unknown) {
    const { userId, sellerOrderId } = orderUpdated.parse(event);
    await this.realtime.emitToUser(userId, ServerEvent.ORDER_UPDATED, { sellerOrderId });
  }

  // Mua xong là tín hiệu mạnh nhất cho phần gợi ý (market.md mục 8). Tiền về trễ thì đơn đã hủy nên không tính.
  @OnEvent('orders.paid', { suppressErrors: false })
  async onPaid(event: unknown) {
    const { orderId, late } = orderPaid.parse(event);
    if (late) return;
    const { buyerId, items } = await this.payments.boughtItems(orderId);
    await this.interest.record(
      buyerId,
      'PURCHASE',
      items.flatMap((item) => refOf(item) ?? []),
    );
  }
}
