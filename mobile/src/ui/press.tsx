/**
 * Vùng bấm của bộ giao diện: mờ đi khi đang giữ tay.
 *
 * KHÔNG dùng `style={({ pressed }) => ...}` của Pressable. NativeWind bọc mọi Pressable và sao chép `style` như
 * một đối tượng, nên trên máy thật một hàm thành `{}`: mất cả hàng ngang, nền, bo góc. Bản web đi đường khác nên
 * không lộ ra. ESLint chặn cách viết đó trong `mobile/`.
 */
import { useState } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

type Props = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  /** Độ mờ lúc đang bấm. */
  pressedOpacity?: number;
};

export function Press({ style, pressedOpacity = 0.7, onPressIn, onPressOut, ...props }: Props) {
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      {...props}
      onPressIn={(event) => {
        setPressed(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        onPressOut?.(event);
      }}
      style={[style, pressed && { opacity: pressedOpacity }]}
    />
  );
}
