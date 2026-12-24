// Service trả hàng: chứng cứ, phản hồi của người bán và quyết định của admin.
import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  OpenReturn,
  ResolveReturn,
  ReturnReply,
  ReturnStatus,
  ReturnView,
} from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { sanitizeJpeg, StorageService } from '../../../infra/storage';
import { assertReturnTransition } from '../domain/return.state';
import {
  FulfilmentService,
  HOUR,
  type OrderContext,
  requireBuyer,
  requireSeller,
} from './fulfilment.service';
import { returnView } from './fulfilment-view';
import { itemTitles } from './order-view';
import { OrderMoneyService } from './order-money.service';

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const invalidPhoto = () =>
  new AppException('VALIDATION_FAILED', 'Ảnh trả hàng không hợp lệ hoặc chưa tải lên', 400);
const invalid = () =>
  AppException.conflict('RETURN_INVALID_TRANSITION', 'Không thể xử lý yêu cầu trả hàng ở bước này');
const filename = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$/;

// Khóa ảnh gửi cho hai bên không được chứa mã tài khoản.
function prefix(userId: string) {
  return 'orders/returns/' + createHash('sha256').update(userId).digest('hex') + '/';
}

@Injectable()
export class ReturnService {
  constructor(
    private readonly flow: FulfilmentService,
    private readonly money: OrderMoneyService,
    private readonly storage: StorageService,
  ) {}

  async upload(userId: string, bytes?: Buffer) {
    const jpeg = await sanitizeJpeg(bytes, MAX_PHOTO_BYTES);
    if (!jpeg) throw invalidPhoto();
    const photoKey = prefix(userId) + randomUUID() + '.jpg';
    await this.storage.putOnce(photoKey, 'image/jpeg', jpeg);
    return { photoKey };
  }

  async photo(user: { id: string; role: string }, id: string, photoId: string) {
    const order = await this.flow.db.sellerOrder.findFirst({
      where: {
        id,
        ...(user.role === 'ADMIN'
          ? {}
          : { OR: [{ sellerId: user.id }, { order: { buyerId: user.id } }] }),
      },
      select: { returnRequest: { select: { photoKeys: true } } },
    });
    const key = order?.returnRequest?.photoKeys.find((k) =>
      k.endsWith('/' + photoId.toLowerCase() + '.jpg'),
    );
    if (!key) throw AppException.notFound();
    return this.storage.read(key);
  }

  private async checkPhotos(buyerId: string, keys: string[]) {
    const folder = prefix(buyerId);
    if (
      !keys.length ||
      keys.some((k) => !k.startsWith(folder) || !filename.test(k.slice(folder.length)))
    )
      throw invalidPhoto();
    const photos = await Promise.all(keys.map((k) => this.storage.head(k)));
    if (
      photos.some(
        (p) => !p || p.contentType !== 'image/jpeg' || p.size <= 0 || p.size > MAX_PHOTO_BYTES,
      )
    )
      throw invalidPhoto();
  }

  async open(userId: string, id: string, input: OpenReturn): Promise<ReturnView> {
    // Không giữ khóa khi gọi kho ảnh. Kiểm lại quyền, hạn và trạng thái sau khi lấy khóa.
    const owned = await this.flow.db.sellerOrder.findFirst({
      where: { id, order: { buyerId: userId } },
      select: { id: true },
    });
    if (!owned) throw AppException.notFound();
    await this.checkPhotos(userId, input.photoKeys);
    return this.flow.locked(id, async (ctx) => {
      const { row, tx, now } = ctx;
      requireBuyer(row, userId);
      if (row.returnRequest)
        throw AppException.conflict('RETURN_ALREADY_OPEN', 'Đơn đã có yêu cầu trả hàng');
      if (row.status !== 'DELIVERED' || !row.reportUntil || now >= row.reportUntil)
        throw AppException.conflict('RETURN_WINDOW_CLOSED', 'Đơn ngoài thời hạn báo lỗi');
      await this.money.holdForReturn(id, tx);
      // Hỏng khi giao thì hãng và sàn đền cho người bán. Để người bán tự gật là mở cửa cho hai tài khoản
      // thông đồng rút tiền, nên lý do này lên thẳng admin.
      const status = input.reason === 'DAMAGED_IN_TRANSIT' ? 'REVIEWING' : 'OPEN';
      const request = await tx.returnRequest.create({
        data: {
          ...input,
          sellerOrderId: id,
          status,
          createdAt: now,
          respondBy: new Date(+now + 48 * HOUR),
        },
      });
      await this.flow.record(ctx, userId, 'RETURN_OPEN', row.status, status);
      await this.flow.notify(tx, row.sellerId, 'order.return_opened', id, {
        sellerOrderId: id,
        title: itemTitles(row.orderItems),
      });
      return returnView(request);
    });
  }

  reply(userId: string, id: string, input: ReturnReply) {
    return this.flow.locked(id, async (ctx) => {
      requireSeller(ctx.row, userId);
      const request = ctx.row.returnRequest;
      if (!request) throw AppException.notFound();
      if (input.action === 'RECEIVED') return this.receive(ctx, userId, input.note);
      if (request.status !== 'OPEN' || request.respondBy <= ctx.now) throw invalid();
      if (input.action === 'ACCEPT') return this.startReturn(ctx, userId, input.note);
      return this.change(ctx, userId, 'REVIEWING', 'RETURN_DISPUTE', input.note);
    });
  }

  resolve(adminId: string, id: string, input: ResolveReturn) {
    return this.flow.locked(id, async (ctx) => {
      const request = ctx.row.returnRequest;
      if (!request) throw AppException.notFound();
      if (input.action === 'CONFIRM_RECEIPT') return this.receive(ctx, adminId, input.note);
      if (request.status !== 'REVIEWING') throw invalid();
      if (input.action === 'REJECT') {
        const result = await this.change(ctx, adminId, 'REJECTED', 'RETURN_REJECT', input.note);
        await this.money.resume(id, ctx.tx);
        return result;
      }
      // Admin không thể đồng ý thay người bán khi người mua đổi ý.
      if (request.reason === 'CHANGE_OF_MIND') throw invalid();
      return this.startReturn(ctx, adminId, input.note);
    });
  }

  expireResponse(id: string) {
    return this.flow.locked(id, (ctx) => this.escalateDue(ctx));
  }

  async escalateDue(ctx: OrderContext) {
    const request = ctx.row.returnRequest;
    if (request?.status !== 'OPEN' || request.respondBy > ctx.now) return false;
    await this.change(ctx, null, 'REVIEWING', 'RETURN_TIMEOUT', 'Quá hạn phản hồi 48 giờ');
    return true;
  }

  private async startReturn(ctx: OrderContext, actorId: string, note: string) {
    const view = await this.change(ctx, actorId, 'RETURNING', 'RETURN_ACCEPT', note);
    await ctx.tx.shipmentEvent.create({
      data: { sellerOrderId: ctx.row.id, stage: 'RETURNING', createdAt: ctx.now },
    });
    return view;
  }

  private async receive(ctx: OrderContext, actorId: string, note: string) {
    const { row, tx } = ctx;
    const request = row.returnRequest;
    if (request?.status !== 'RETURNING') throw invalid();
    // Kể cả hỏng khi giao, cần cả chặng hãng giao về và xác nhận nhận hàng.
    const arrived = await tx.shipmentEvent.findUnique({
      where: { sellerOrderId_stage: { sellerOrderId: row.id, stage: 'RETURNED' } },
    });
    if (!arrived) throw invalid();
    const result = await this.change(ctx, actorId, 'REFUNDING', 'RETURN_RECEIVED', note);
    await this.money.refund(
      row.id,
      { reason: request.reason, restock: request.reason === 'CHANGE_OF_MIND' },
      tx,
    );
    return result;
  }

  private async change(
    ctx: OrderContext,
    actorId: string | null,
    status: ReturnStatus,
    action: string,
    decisionNote: string,
  ) {
    const { row, tx } = ctx;
    if (!row.returnRequest || row.status !== 'DELIVERED') throw invalid();
    assertReturnTransition(row.returnRequest.status, status);
    const request = await tx.returnRequest.update({
      where: { sellerOrderId: row.id },
      data: { status, decisionNote },
    });
    await this.flow.record(ctx, actorId, action, row.status, status);
    return returnView(request);
  }
}
