import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { BackHandler, Platform } from 'react-native';

/**
 * Phím quay lại của Android khi màn đang mở. Trong Tabs, hành vi mặc định là về tab đầu, nên màn mở từ
 * nơi khác phải tự chỉ đường về. Chỉ Android có phím này; gọi BackHandler trên web sẽ hiện lỗi đỏ.
 * `onBack` phải giữ nguyên giữa các lần vẽ (useCallback hoặc hàm ngoài component).
 */
export function useHardwareBack(onBack: () => void) {
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        onBack();
        return true;
      });
      return () => subscription.remove();
    }, [onBack]),
  );
}
