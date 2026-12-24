// Mapper nhỏ dùng chung cho giao hàng và trả hàng; đơn con đầy đủ dựng ở order-view.
import type { ReturnView, ShipmentEventView } from '@homecare/shared';
import type { ReturnRequest, ShipmentEvent } from '../../../generated/prisma/client';

export function eventView({ stage, createdAt, note }: ShipmentEvent): ShipmentEventView {
  return { stage, createdAt: createdAt.toISOString(), note };
}
export function returnView(request: ReturnRequest): ReturnView {
  const { id, status, reason, note, photoKeys, respondBy, decisionNote } = request;
  return { id, status, reason, note, photoKeys, respondBy: respondBy.toISOString(), decisionNote };
}
