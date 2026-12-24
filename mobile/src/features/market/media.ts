// Ghép đường dẫn ảnh do server trả (photoPath, logoPath...) với địa chỉ API, kèm token cho AuthImage.
import { API_BASE_URL, getAccessToken } from '@/lib/api-client';

export function mediaSource(path: string | null | undefined) {
  if (!path) return undefined;
  const root = API_BASE_URL.replace(/\/+$/, '');
  // Server có thể trả đường dẫn đã gồm /api/v1 hoặc chỉ gồm tiền tố module.
  const uri = path.startsWith('/api/') ? root.replace(/\/api\/v\d+$/, '') + path : root + path;
  const token = getAccessToken();
  return { uri, headers: token ? { Authorization: 'Bearer ' + token } : undefined };
}
