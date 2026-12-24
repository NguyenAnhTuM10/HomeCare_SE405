// Bộ giao diện Sương sớm: ô nhập có nhãn và câu báo lỗi ngay dưới ô.
import { TextInput, StyleSheet, View, type TextInputProps } from 'react-native';

import { Fonts, Radius, Spacing, useTheme } from './theme';
import { T } from './ui';

export function Field({
  label,
  error,
  style,
  ...props
}: TextInputProps & { label?: string; error?: string }) {
  const theme = useTheme();
  return (
    <View style={styles.wrap}>
      {label ? <T kind="bodyBold">{label}</T> : null}
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.textSecondary}
        {...props}
        style={[
          styles.input,
          props.multiline && styles.multiline,
          {
            color: theme.text,
            backgroundColor: theme.card,
            borderColor: error ? theme.warning : theme.border,
          },
          style,
        ]}
      />
      {error ? (
        <T kind="small" color="warning" accessibilityLiveRegion="polite">
          {error}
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
});
