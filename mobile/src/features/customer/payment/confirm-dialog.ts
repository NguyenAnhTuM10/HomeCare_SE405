import { Alert, Platform } from 'react-native';

/**
 * Hộp xác nhận dùng được cả trên app lẫn Expo web (HC-105). `Alert.alert` không có nút trên web
 * nên phải dùng `window.confirm`; cùng cách với confirmAction ở màn Lịch của tôi. Màn thanh toán
 * gọi khi khách bấm "Tôi chưa trả tiền".
 */
export function confirmDialog(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void,
  onDismiss?: () => void,
) {
  if (Platform.OS === 'web') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    else onDismiss?.();
    return;
  }
  Alert.alert(
    title,
    message,
    [
      { text: 'Quay lại', style: 'cancel', onPress: onDismiss },
      { text: confirmLabel, onPress: onConfirm },
    ],
    { cancelable: true, onDismiss },
  );
}
