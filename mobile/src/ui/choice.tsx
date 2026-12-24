// Bộ giao diện Sương sớm: dòng chọn, chip chọn, ô chọn lớn, dòng cài đặt.
import { Check, ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing, useTheme } from './theme';

import { feel } from './motion';
import { Icon, T, type IconName } from './ui';

/** A selectable row (radio-style) with a title and optional helper text. */
export function ChoiceRow({
  title,
  hint,
  selected,
  onPress,
}: {
  title: string;
  hint?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.row,
        {
          backgroundColor: selected ? theme.primarySoft : theme.card,
          borderColor: selected ? theme.primary : theme.border,
        },
      ]}
    >
      <View style={styles.text}>
        <T kind="bodyBold" color={selected ? 'primary' : 'text'}>
          {title}
        </T>
        {hint ? (
          <T kind="small" color="textSecondary">
            {hint}
          </T>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Compact pills laid out in a wrapping row, one selected at a time. */
export function ChoiceChips<V extends string | number>({
  options,
  value,
  onChange,
  format = String,
}: {
  options: readonly V[];
  value: V;
  onChange: (value: V) => void;
  format?: (value: V) => string;
}) {
  const theme = useTheme();
  return (
    <View accessibilityRole="radiogroup" style={styles.chips}>
      {options.map((option) => {
        const selected = option === value;
        return (
          <Pressable
            key={String(option)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option)}
            style={[
              styles.chip,
              {
                backgroundColor: selected ? theme.primary : theme.card,
                borderColor: selected ? theme.primary : theme.border,
              },
            ]}
          >
            <T kind="bodyBold" color={selected ? 'onPrimary' : 'text'}>
              {format(option)}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One of two or three ways to go on: icon in a tinted circle, title, one line of what happens, chevron. */
export function BigChoice({
  icon,
  title,
  line,
  onPress,
}: {
  icon: IconName;
  title: string;
  line: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${line}`}
      onPress={() => {
        feel('select');
        onPress();
      }}
      style={({ pressed }) => [
        styles.big,
        { backgroundColor: theme.card, borderColor: theme.border, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View style={[styles.bigIcon, { backgroundColor: theme.primarySoft }]}>
        <Icon icon={icon} color="primary" />
      </View>
      <View style={styles.flex}>
        <T kind="heading">{title}</T>
        <T kind="small" color="textSecondary">
          {line}
        </T>
      </View>
      <Icon icon={ChevronRight} color="textSecondary" />
    </Pressable>
  );
}

/** A full-width idea to tap. `checked` = already used (mint), `subtle` = a helper such as "Đổi gợi ý". */
export function IdeaChip({
  label,
  checked = false,
  subtle = false,
  icon,
  onPress,
}: {
  label: string;
  checked?: boolean;
  subtle?: boolean;
  icon?: IconName;
  onPress: () => void;
}) {
  const theme = useTheme();
  const bg = checked ? theme.successSoft : subtle ? theme.backgroundElement : theme.card;
  const border = checked ? theme.success : theme.border;
  const textColor = checked ? 'success' : subtle ? 'primary' : 'text';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={checked ? `${label}, đã chọn` : label}
      onPress={() => {
        feel('select');
        onPress();
      }}
      style={({ pressed }) => [
        styles.idea,
        { backgroundColor: bg, borderColor: border, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <T kind="bodyBold" color={textColor} style={styles.flex}>
        {label}
      </T>
      {checked ? (
        <Icon icon={Check} size="sm" color="success" />
      ) : icon ? (
        <Icon icon={icon} size="sm" color="primary" />
      ) : (
        <Icon icon={ChevronRight} size="sm" color="textSecondary" />
      )}
    </Pressable>
  );
}

/** A setting: icon, label, current value, chevron. Opens its own sheet, so the list never grows. */
export function SettingRow({
  icon,
  label,
  value,
  danger = false,
  last = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  value?: string;
  danger?: boolean;
  last?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}: ${value}` : label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.setting,
        {
          borderBottomColor: theme.border,
          borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <Icon icon={icon} size="sm" color={danger ? 'warning' : 'primary'} />
      <T color={danger ? 'warning' : 'text'} style={styles.flex}>
        {label}
      </T>
      {value ? (
        <T kind="small" color="textSecondary">
          {value}
        </T>
      ) : null}
      <Icon icon={ChevronRight} size="sm" color="textSecondary" />
    </Pressable>
  );
}

/** Một dòng dẫn sang màn khác trong thẻ: icon, tên, một câu nói đang có gì ở đó, và số việc đang chờ. */
export function LinkRow({
  icon,
  title,
  line,
  count = 0,
  last = false,
  onPress,
}: {
  icon: IconName;
  title: string;
  line?: string | null;
  count?: number;
  last?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, line, count ? `${count} việc đang chờ` : null]
        .filter(Boolean)
        .join('. ')}
      onPress={() => {
        feel('select');
        onPress();
      }}
      style={({ pressed }) => [
        styles.link,
        {
          borderBottomColor: theme.border,
          borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <View style={[styles.linkIcon, { backgroundColor: theme.primarySoft }]}>
        <Icon icon={icon} size="sm" color="primary" />
      </View>
      <View style={styles.flex}>
        <T kind="bodyBold">{title}</T>
        {line ? (
          <T kind="small" color="textSecondary" numberOfLines={2}>
            {line}
          </T>
        ) : null}
      </View>
      {count ? (
        <View style={[styles.count, { backgroundColor: theme.primary }]}>
          <T kind="caption" color="onPrimary">
            {count > 99 ? '99+' : count}
          </T>
        </View>
      ) : null}
      <Icon icon={ChevronRight} size="sm" color="textSecondary" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { borderWidth: 1.5, borderRadius: Radius.md, padding: Spacing.three },
  text: { gap: Spacing.half },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: {
    minWidth: 56,
    minHeight: 48,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1 },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    minHeight: 64,
    paddingVertical: Spacing.two,
  },
  linkIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    minWidth: 26,
    height: 26,
    borderRadius: 13,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  big: {
    minHeight: 72,
    borderWidth: 1.5,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 4,
  },
  bigIcon: {
    width: 44,
    height: 44,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  idea: {
    minHeight: 48,
    borderWidth: 1.5,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  setting: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 52 },
});
