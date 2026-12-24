// Bộ giao diện Sương sớm: thanh đầu màn, nút icon tròn (chạm 48px) và nút quay lại.
import { useRouter, type Href } from 'expo-router';
import { ChevronLeft, type LucideIcon } from 'lucide-react-native';
import { useCallback, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useHardwareBack } from '@/lib/use-hardware-back';
import { feel } from './motion';
import { sound } from './sound';
import { MaxContentWidth, Spacing, useTheme, type ThemeColor } from './theme';
import { Icon, T } from './ui';

/** Nút chỉ có icon; `label` bắt buộc cho trình đọc màn hình, `badge` là số ở góc (giỏ, tin nhắn). */
export function IconButton({
  icon,
  label,
  onPress,
  badge,
  color = 'textSecondary',
  fill,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  badge?: number;
  color?: ThemeColor;
  fill?: ThemeColor;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
      onPress={() => {
        feel('tap');
        sound('tap');
        onPress();
      }}
      style={({ pressed }) => [styles.icon, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Icon icon={icon} color={color} fill={fill} />
      {badge ? (
        <View style={[styles.badge, { backgroundColor: theme.primary }]}>
          <T kind="caption" color="onPrimary">
            {badge > 99 ? '99+' : badge}
          </T>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * Quay lại: về màn trước, không có (mở từ liên kết) thì về `fallback`. Nút Back Android làm y hệt.
 */
export function useGoBack(fallback: Href) {
  const router = useRouter();
  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  }, [router, fallback]);
  useHardwareBack(goBack);
  return goBack;
}

/** Đầu màn: nút quay lại (nếu có `onBack`), tiêu đề, phần bên phải. Không có `onBack` là màn gốc của tab. */
export function ScreenHeader({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack?: () => void;
  right?: ReactNode;
}) {
  return (
    <View style={[styles.header, !onBack && styles.root]}>
      {onBack ? <IconButton icon={ChevronLeft} label="Quay lại" onPress={onBack} /> : null}
      <T
        kind={onBack ? 'heading' : 'title'}
        accessibilityRole="header"
        numberOfLines={1}
        style={styles.title}
      >
        {title}
      </T>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingHorizontal: Spacing.one,
    gap: Spacing.one,
  },
  root: { paddingLeft: Spacing.three },
  title: { flex: 1 },
  icon: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: 2,
    right: 0,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
