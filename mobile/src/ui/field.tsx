// Bộ giao diện Sương sớm: ô nhập có nhãn, icon đầu ô, nút cuối ô và câu báo lỗi ngay dưới ô.
import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode, Ref } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';

import { Fonts, Radius, Spacing, useTheme } from './theme';
import { Icon, T } from './ui';

export function Field({
  label,
  error,
  hint,
  icon,
  trailing,
  style,
  ...props
}: TextInputProps & {
  label?: string;
  error?: string;
  /** Câu dặn dưới ô; nhường chỗ cho câu lỗi khi có lỗi. */
  hint?: string;
  icon?: LucideIcon;
  /** Nút 48px ở cuối ô, thường là <IconButton /> hiện hoặc ẩn mật khẩu. */
  trailing?: ReactNode;
  ref?: Ref<TextInputInstance>;
}) {
  const theme = useTheme();
  return (
    <View style={styles.wrap}>
      {label ? <T kind="bodyBold">{label}</T> : null}
      <View>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={theme.textSecondary}
          {...props}
          style={[
            styles.input,
            props.multiline && styles.multiline,
            icon && styles.withIcon,
            Boolean(trailing) && styles.withTrailing,
            {
              color: theme.text,
              backgroundColor: theme.card,
              borderColor: error ? theme.warning : theme.border,
            },
            style,
          ]}
        />
        {icon ? (
          <View pointerEvents="none" style={styles.icon}>
            <Icon icon={icon} size="sm" color="textSecondary" />
          </View>
        ) : null}
        {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
      </View>
      {error ? (
        <T kind="small" color="warning" accessibilityLiveRegion="polite">
          {error}
        </T>
      ) : hint ? (
        <T kind="small" color="textSecondary">
          {hint}
        </T>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.one },
  input: {
    minHeight: 52,
    borderWidth: 1.5,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontFamily: Fonts.body,
    fontSize: 16,
  },
  multiline: { minHeight: 104, textAlignVertical: 'top' },
  withIcon: { paddingLeft: 46 },
  withTrailing: { paddingRight: 52 },
  icon: { position: 'absolute', left: Spacing.three, top: 0, height: 52, justifyContent: 'center' },
  trailing: { position: 'absolute', right: 2, top: 2 },
});
