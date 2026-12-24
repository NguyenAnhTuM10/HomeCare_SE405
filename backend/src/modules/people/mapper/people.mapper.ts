/** Dựng danh thiếp công khai của một người: chỉ có publicId, không bao giờ có id tài khoản. */
import type { PublicPerson } from '@homecare/shared';
import type { SocialProfile } from '../../../generated/prisma/client';
import { publicName } from '../domain/people-policy';

export function socialImagePath(publicId: string, kind: 'avatar' | 'cover', key: string | null) {
  if (!key) return null;
  // `v` đổi theo ảnh để máy người xem nhớ ảnh lâu mà vẫn thấy ngay ảnh mới.
  const version = key.split('/').at(-1)!.slice(0, 8);
  return `/social/media/${publicId}/${kind}?v=${version}`;
}

export function personDto(
  row: SocialProfile,
  accountName: string | undefined,
  isTechnician: boolean,
): PublicPerson {
  return {
    publicId: row.publicId,
    // Tên tự đặt hiện nguyên; chưa đặt thì rút gọn từ tên tài khoản, riêng thợ hiện đủ tên.
    name: row.displayName
      ? publicName(row.displayName, true)
      : publicName(accountName, isTechnician),
    avatarPath: socialImagePath(row.publicId, 'avatar', row.avatarKey),
    isTechnician,
  };
}
