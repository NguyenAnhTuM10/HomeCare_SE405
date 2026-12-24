/** Service đọc đơn theo chủ và hủy đơn. Giỏ ở CartService, đặt hàng ở OrderCheckoutService, giao nhận ở ShippingService. */
import { Injectable } from '@nestjs/common';
import type { PurchaseOrder, SellerOrderView } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { StorageService } from '../../../infra/storage';
import { purchaseView, sellerOrderView } from '../mapper/order.mapper';
import { OrderRepository, type Viewer } from '../repository/order.repository';
import { OrderPaymentService } from './order-payment.service';

@Injectable()
export class OrderService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly payments: OrderPaymentService,
    private readonly storage: StorageService,
  ) {}

  async purchases(buyerId: string): Promise<PurchaseOrder[]> {
    return (await this.orders.listPurchases(buyerId)).map(purchaseView);
  }

  async purchase(buyerId: string, id: string): Promise<PurchaseOrder> {
    const row = await this.orders.findPurchase(id, buyerId);
    if (!row) throw AppException.notFound();
    return purchaseView(row);
  }

  async sales(sellerId: string): Promise<SellerOrderView[]> {
    const rows = await this.orders.listSales(sellerId);
    return rows.map((row) => sellerOrderView(row, 'SELLER'));
  }

  async sale(sellerId: string, id: string): Promise<SellerOrderView> {
    const row = await this.orders.findSale(id, sellerId);
    if (!row) throw AppException.notFound();
    return sellerOrderView(row, 'SELLER');
  }

  /** Ảnh chụp lúc đặt: người mua, người bán của đơn con và admin đọc được, người khác 404. */
  async itemPhoto(viewer: Viewer, itemId: string): Promise<Buffer> {
    const key = await this.orders.findItemPhotoKey(itemId, viewer);
    if (!key) throw AppException.notFound('Không tìm thấy ảnh');
    return this.storage.read(key);
  }

  async cancel(buyerId: string, id: string) {
    const bought = await this.orders.findBought(id, buyerId);
    if (!bought) throw AppException.notFound();
    await this.payments.cancel(bought.orderId, id, buyerId);
  }
}
