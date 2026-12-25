/** Service ảnh gian hàng: làm sạch ảnh và chỉ đọc ảnh đã gắn vào gian hàng hoặc sản phẩm. */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import { sanitizeJpeg, StorageService } from '../../../infra/storage';
import { ShopRepository } from '../repository/shop.repository';

export const SHOP_PHOTO_BYTES = 10 * 1024 * 1024;
const invalid = () =>
  new AppException('SHOP_PHOTO_INVALID', 'Ảnh không hợp lệ hoặc chưa được tải lên', 400);

@Injectable()
export class ShopPhotoService {
  constructor(
    private readonly storage: StorageService,
    private readonly shops: ShopRepository,
  ) {}

  async upload(ownerId: string, bytes?: Buffer) {
    const jpeg = await sanitizeJpeg(bytes, SHOP_PHOTO_BYTES);
    if (!jpeg) throw invalid();
    const photoKey = `shops/${ownerId}/${randomUUID()}.jpg`;
    await this.storage.putOnce(photoKey, 'image/jpeg', jpeg);
    return { photoKey };
  }

  async assertUploaded(ownerId: string, keys: string[]) {
    const pattern = new RegExp(`^shops/${ownerId}/[0-9a-f-]{36}\\.jpg$`);
    if (!keys.every((key) => pattern.test(key))) throw invalid();
    const files = await Promise.all(keys.map((key) => this.storage.head(key)));
    if (
      files.some(
        (file) =>
          !file ||
          file.size <= 0 ||
          file.size > SHOP_PHOTO_BYTES ||
          file.contentType !== 'image/jpeg',
      )
    )
      throw invalid();
  }

  async read(shopId: string, photoId: string, viewerId: string) {
    const missing = () => AppException.notFound('Không tìm thấy ảnh');
    const shop = await this.shops.findOwner(shopId);
    if (!shop) throw missing();
    const key = `shops/${shop.ownerId}/${photoId}.jpg`;
    // Chủ shop xem được cả ảnh chưa dùng; người khác chỉ xem ảnh đang hiện công khai.
    if (shop.ownerId !== viewerId && !(await this.shops.usesPhoto(shopId, key))) throw missing();
    return this.storage.read(key);
  }
}
