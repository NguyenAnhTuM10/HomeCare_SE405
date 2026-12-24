/**
 * Ghép đường dẫn ảnh, video do server trả (`photoPath`, `avatarPath`, `video.path`) với địa chỉ API.
 * Server có thể trả đường dẫn đã gồm `/api/v1` hoặc chỉ gồm tiền tố module; nhận cả hai.
 */
import { API_BASE_URL, getAccessToken } from '@/lib/api-client';
import { joinMediaUrl } from './media-url';

export function mediaSource(path: string | null | undefined) {
  if (!path) return undefined;
  const token = getAccessToken();
  return {
    uri: joinMediaUrl(API_BASE_URL, path),
    headers: token ? { Authorization: 'Bearer ' + token } : undefined,
  };
}
