/**
 * Mở cổng thanh toán và chờ tới khi khách xong việc ở đó. Kết quả thật luôn đọc lại từ server, không tin URL quay về.
 *
 * Điện thoại: trang kết quả của server mở liên kết `homecare://`, cửa sổ cổng tự đóng.
 * Bản web (chạy thử trên máy tính): trình duyệt không mở được liên kết đó nên khách bị kẹt ở trang "Đã thanh toán".
 * Vì vậy app hỏi server mỗi 1,5 giây, có kết quả thì tự đóng cửa sổ cổng.
 */
import { dismissAuthSession, openAuthSessionAsync } from 'expo-web-browser';
import { Platform } from 'react-native';

const CHECK_EVERY_MS = 1500;

export async function openPayment(
  url: string,
  returnUrl: string,
  /** true khi server đã có kết quả của lượt trả này: thành công, thất bại hay đã hủy. */
  isSettled: () => Promise<boolean>,
): Promise<void> {
  const closed = openAuthSessionAsync(url, returnUrl);
  if (Platform.OS !== 'web') {
    await closed;
    return;
  }
  let waiting = true;
  const settled = async () => {
    while (waiting) {
      await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
      // Mất mạng một nhịp thì hỏi lại ở nhịp sau.
      if (waiting && (await isSettled().catch(() => false))) return;
    }
  };
  try {
    await Promise.race([closed, settled()]);
  } finally {
    waiting = false;
    dismissAuthSession();
  }
}
