/**
 * Ảnh cần token đăng nhập (ảnh máy, báo giá, khiếu nại, bài cộng đồng). App Android và iOS gửi được header
 * kèm ảnh nên dùng `Image` như thường. Trình duyệt thì không: thẻ <img> bỏ qua header và server trả 401, nên
 * trên web phải tải ảnh bằng fetch có token rồi đưa vào `Image` dưới dạng Blob URL.
 */
import { useEffect, useState } from 'react';
import { Image, Platform, type ImageProps } from 'react-native';

type Source = { uri: string; headers?: Record<string, string> };
type Props = Omit<ImageProps, 'source'> & { source?: Source };

export function AuthImage({ source, ...props }: Props) {
  // Ảnh trên máy (không có header) thì trình duyệt tự hiện được.
  return Platform.OS === 'web' && source?.headers ? (
    <WebImage key={source.uri} source={source} {...props} />
  ) : (
    <Image source={source} {...props} />
  );
}

function WebImage({ source, ...props }: Props & { source: Source }) {
  const [uri, setUri] = useState<string>();
  const { uri: url } = source;
  const token = source.headers?.Authorization;

  useEffect(() => {
    let active = true;
    let blobUrl: string | undefined;
    void fetch(url, { headers: token ? { Authorization: token } : undefined })
      .then((response) => (response.ok ? response.blob() : undefined))
      .then((blob) => {
        if (!blob || !active) return;
        blobUrl = URL.createObjectURL(blob);
        setUri(blobUrl);
      })
      // Lỗi mạng thì để khung nền trống như ảnh chưa tải xong.
      .catch(() => undefined);
    return () => {
      active = false;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [url, token]);

  return <Image source={uri ? { uri } : undefined} {...props} />;
}
