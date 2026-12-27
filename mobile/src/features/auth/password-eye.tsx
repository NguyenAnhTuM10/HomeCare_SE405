/** Nút con mắt ở cuối ô mật khẩu, dùng chung cho Đăng nhập và Đăng ký. */
import { Eye, EyeOff } from 'lucide-react-native';

import { IconButton } from '@/ui';

export function PasswordEye({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <IconButton
      icon={shown ? EyeOff : Eye}
      label={shown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
      onPress={onToggle}
    />
  );
}
