/**
 * Điều hướng nội bộ của màn người bán (spec mục 11).
 * Giữ đường quay lại giữa danh sách, tạo hồ sơ và chi tiết trong một ngăn xếp.
 */
import { Stack } from 'expo-router';

export default function ResaleLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
