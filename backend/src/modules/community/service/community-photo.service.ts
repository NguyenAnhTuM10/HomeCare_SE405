/**
 * Layer service Cộng đồng (spec §2–3): làm sạch ảnh và xác minh khóa trước khi đăng bài.
 * Chỉ service Cộng đồng gọi kho để đọc khóa đã được kiểm quyền qua bài viết.
 */
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/http/app.exception';
import { sanitizeJpeg, StorageService } from '../../../infra/storage';
import { communityPhotoId, ownsCommunityPhoto } from '../domain/community-policy';

export const COMMUNITY_MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export const invalidCommunityPhoto = () =>
  new AppException('COMMUNITY_PHOTO_INVALID', 'Ảnh không hợp lệ hoặc chưa được tải lên', 400);

@Injectable()
export class CommunityPhotoService {
  constructor(private readonly storage: StorageService) {}

  async upload(userId: string, bytes?: Buffer) {
    const jpeg = await sanitizeJpeg(bytes, COMMUNITY_MAX_PHOTO_BYTES);
    if (!jpeg) throw invalidCommunityPhoto();
    const photoKey = `community/${userId}/${randomUUID()}.jpg`;
    await this.storage.putOnce(photoKey, 'image/jpeg', jpeg);
    return { photoKey };
  }

  async assertUploaded(userId: string, keys: readonly string[]) {
    // Kiểm tra quyền sở hữu tất cả khóa trước khi hỏi kho để không dò được ảnh của người khác.
    if (!keys.every((key) => ownsCommunityPhoto(userId, key))) throw invalidCommunityPhoto();
    const objects = await Promise.all(keys.map((key) => this.storage.head(key)));
    if (
      objects.some(
        (object) =>
          !object ||
          object.size <= 0 ||
          object.size > COMMUNITY_MAX_PHOTO_BYTES ||
          object.contentType !== 'image/jpeg',
      )
    )
      throw invalidCommunityPhoto();
  }

  read(keys: readonly string[], photoId: string) {
    const key = keys.find((candidate) => communityPhotoId(candidate) === photoId.toLowerCase());
    if (!key) throw AppException.notFound('Không tìm thấy ảnh');
    return this.storage.read(key);
  }
}
