/** Câu lỗi nằm ngay dưới ô sai của form đăng đồ cũ. */
import { Text } from 'react-native';

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <Text accessibilityRole="alert" className="text-sm text-rose-700">
      {message}
    </Text>
  );
}
