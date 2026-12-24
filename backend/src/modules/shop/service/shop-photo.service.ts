/** Layer service: làm sạch ảnh và chỉ đọc ảnh đã gắn vào gian hàng hoặc sản phẩm. */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { sanitizeJpeg, StorageService } from '../../../infra/storage';

export const SHOP_PHOTO_BYTES = 10 * 1024 * 1024;
const invalid = () =>
  new AppException('SHOP_PHOTO_INVALID', 'Ảnh không hợp lệ hoặc chưa được tải lên', 400);

export function shopPhotoPath(shopId: string, key: string | null) {
  return key ? `/shops/media/${shopId}/${key.split('/').at(-1)?.slice(0, -4)}` : null;
}

@Injectable()
export class ShopPhotoService {
  constructor(
    private readonly storage: StorageService,
    private readonly db: PrismaService,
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
    const shop = await this.db.shop.findUnique({ where: { id: shopId } });
    if (!shop) throw AppException.notFound('Không tìm thấy ảnh');
    const key = `shops/${shop.ownerId}/${photoId}.jpg`;
    if (shop.ownerId !== viewerId) {
      const publicUse = await this.db.shop.findFirst({
        where: {
          id: shopId,
          status: 'ACTIVE',
          OR: [
            { logoKey: key },
            { coverKey: key },
            { products: { some: { status: 'ACTIVE', photoKeys: { has: key } } } },
          ],
        },
        select: { id: true },
      });
      if (!publicUse) throw AppException.notFound('Không tìm thấy ảnh');
    }
    return this.storage.read(key);
  }
}
