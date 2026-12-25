// Bộ giao diện Sương sớm: chữ, icon, khung màn, sheet, thẻ, nút, chip, nhãn, thanh tiến độ.
import { X, type LucideIcon } from 'lucide-react-native';
import { useEffect, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  type ScrollViewProps,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextProps,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  SlideInDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Fonts,
  IconSize,
  MaxContentWidth,
  Radius,
  softShadow,
  Spacing,
  type ThemeColor,
  useTheme,
} from './theme';
import { PrimarySurface } from './primary-surface';
import { feel, PRESS_SCALE, Springs } from './motion';
import { sound } from './sound';

type TextKind = 'title' | 'heading' | 'body' | 'bodyBold' | 'small' | 'caption';

export function T({
  kind = 'body',
  color = 'text',
  style,
  ...rest
}: TextProps & { kind?: TextKind; color?: ThemeColor }) {
  const theme = useTheme();
  return <Text style={[{ color: theme[color] }, text[kind], style]} {...rest} />;
}

// Custom fonts carry their own weight: no fontWeight here (Android would fall back to the system font).
// Line heights are generous so stacked Vietnamese diacritics (Ấ, Ể, Ỗ) are never clipped.
const text = StyleSheet.create({
  title: { fontFamily: Fonts.heading, fontSize: 28, lineHeight: 38 },
  heading: { fontFamily: Fonts.headingSemi, fontSize: 20, lineHeight: 30 },
  body: { fontFamily: Fonts.body, fontSize: 16, lineHeight: 24 },
  bodyBold: { fontFamily: Fonts.bodyBold, fontSize: 16, lineHeight: 24 },
  small: { fontFamily: Fonts.body, fontSize: 14, lineHeight: 20 },
  caption: {
    fontFamily: Fonts.label,
    fontSize: 12,
    lineHeight: 18,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
});

export type IconName = LucideIcon;

/**
 * Một bộ icon duy nhất (lucide), truyền thẳng component: <Icon icon={ShoppingCart} />.
 * Không có `label` thì là trang trí và ẩn với trình đọc màn hình; `color` là token hoặc màu lấy từ theme.
 */
export function Icon({
  icon: Glyph,
  size = 'md',
  color = 'text',
  label,
  fill,
}: {
  icon: LucideIcon;
  size?: keyof typeof IconSize;
  color?: ThemeColor | (string & {});
  label?: string;
  fill?: ThemeColor;
}) {
  const theme = useTheme();
  const tint = color in theme ? theme[color as ThemeColor] : color;
  return (
    <View
      accessible={Boolean(label)}
      accessibilityLabel={label}
      importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}
      aria-hidden={!label}
    >
      <Glyph size={IconSize[size]} color={tint} fill={fill ? theme[fill] : 'none'} />
    </View>
  );
}

export function Screen({
  children,
  scroll = true,
  header,
  footer,
  scrollProps,
}: {
  children: ReactNode;
  /** false khi màn tự cuộn (FlatList, bản đồ). */
  scroll?: boolean;
  /** Thanh đầu màn cố định, thường là <ScreenHeader />. */
  header?: ReactNode;
  footer?: ReactNode;
  scrollProps?: Omit<ScrollViewProps, 'children' | 'contentContainerStyle'>;
}) {
  const theme = useTheme();
  const body = <View style={[styles.content, !scroll && styles.bodyFill]}>{children}</View>;
  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.background }]}
      edges={['top', 'left', 'right', 'bottom']}
    >
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {header}
        {scroll ? (
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            {...scrollProps}
          >
            {body}
          </ScrollView>
        ) : (
          body
        )}
        {footer ? (
          <View
            style={[
              styles.footer,
              { borderTopColor: theme.border, backgroundColor: theme.background },
            ]}
          >
            <View style={styles.footerInner}>{footer}</View>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/**
 * Bottom sheet for optional help, details and settings: it slides over the screen
 * instead of pushing the task down. Tap the dimmed area, the close button or Back to dismiss.
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={open}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.sheetRoot}>
        <Animated.View
          entering={FadeIn.duration(180)}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Đóng"
            style={StyleSheet.absoluteFill}
            onPress={onClose}
          />
        </Animated.View>
        <Animated.View
          // Timed ease-out, not a spring: a spring overshoots on iPhone, so the sheet bobbed and showed a gap under it.
          entering={SlideInDown.duration(260).easing(Easing.out(Easing.cubic))}
          accessibilityViewIsModal
          style={[
            styles.sheet,
            {
              backgroundColor: theme.background,
              paddingBottom: Math.max(insets.bottom, Spacing.three),
            },
          ]}
        >
          <View style={[styles.grabber, { backgroundColor: theme.backgroundSelected }]} />
          <Row style={styles.sheetHead}>
            <T kind="heading" style={styles.flex}>
              {title}
            </T>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng"
              onPress={onClose}
              hitSlop={12}
              style={styles.close}
            >
              <Icon icon={X} color="textSecondary" />
            </Pressable>
          </Row>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetBody}>
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

type CardTone = 'card' | 'primarySoft' | 'successSoft' | 'warningSoft' | 'backgroundElement';

/** Soft card: rounded, hairline border, one tinted shadow for depth (white cards only). */
export function Card({
  children,
  tone = 'card',
  style,
}: {
  children: ReactNode;
  tone?: CardTone;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const raised = tone === 'card';
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme[tone],
          borderColor: raised ? theme.border : 'transparent',
          boxShadow: raised ? softShadow(theme.shadow) : undefined,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** The one thing this screen is about (a question, an amount, today's task), tinted with the theme. Text inside uses `questionText`. */
export function FocusCard({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const tinted = theme.questionBg !== 'transparent';
  return (
    <View
      style={[
        styles.questionCard,
        tinted && styles.questionTinted,
        { backgroundColor: theme.questionBg },
      ]}
    >
      {children}
    </View>
  );
}

/** Scale-on-press for any pressable: springs down while held, bounces back on release. */
export function usePressScale(enabled = true) {
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return {
    style,
    // .set() instead of assigning .value: works with the React Compiler.
    onPressIn: () => {
      if (enabled) scale.set(withSpring(PRESS_SCALE, Springs.press));
    },
    onPressOut: () => {
      scale.set(withSpring(1, Springs.pop));
    },
  };
}

type ButtonVariant = 'primary' | 'success' | 'secondary' | 'ghost' | 'danger';

/** Pill button with soft shadow; shrinks on press with a little bounce and a light haptic tap. One `primary` per screen. */
export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled = false,
  loading = false,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
}) {
  const theme = useTheme();
  const inactive = disabled || loading;
  const press = usePressScale(!inactive);
  const look = {
    primary: {
      bg: 'transparent',
      border: 'transparent',
      color: 'onGradient' as ThemeColor,
      shadow: true,
    },
    success: {
      bg: theme.successBright,
      border: theme.successBright,
      color: 'onSuccess' as ThemeColor,
      shadow: true,
    },
    secondary: {
      bg: theme.card,
      border: theme.border,
      color: 'primary' as ThemeColor,
      shadow: true,
    },
    ghost: {
      bg: 'transparent',
      border: 'transparent',
      color: 'primary' as ThemeColor,
      shadow: false,
    },
    // Delete, reset: calm outline, never the sparkling main button (that one invites a tap).
    danger: {
      bg: theme.card,
      border: theme.warning,
      color: 'warning' as ThemeColor,
      shadow: false,
    },
  }[variant];

  return (
    <Animated.View style={press.style}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: inactive, busy: loading }}
        disabled={inactive}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onPress={() => {
          feel('tap');
          sound('tap');
          onPress();
        }}
        style={[
          variant === 'ghost' ? styles.ghost : styles.button,
          {
            backgroundColor: inactive && variant !== 'ghost' ? theme.backgroundSelected : look.bg,
            borderColor: inactive && variant !== 'ghost' ? theme.border : look.border,
            boxShadow: look.shadow && !inactive ? softShadow(theme.shadow) : undefined,
            // Disabled keeps full opacity: faded text would fall under 4.5:1.
            overflow: variant === 'primary' ? 'hidden' : undefined,
          },
        ]}
      >
        {variant === 'primary' && !inactive ? <PrimarySurface sweep /> : null}
        {loading ? (
          <ActivityIndicator color={theme[look.color]} />
        ) : (
          <Row style={styles.center}>
            {icon ? (
              <Icon icon={icon} size="sm" color={inactive ? 'textSecondary' : look.color} />
            ) : null}
            <T kind="bodyBold" color={inactive ? 'textSecondary' : look.color}>
              {label}
            </T>
          </Row>
        )}
      </Pressable>
    </Animated.View>
  );
}

/** A pill to pick one of several short options. */
export function Chip({
  label,
  active,
  onPress,
  style,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      aria-checked={active}
      accessibilityState={{ selected: active, checked: active }}
      onPress={() => {
        feel('select');
        onPress();
      }}
      style={[
        styles.chip,
        style,
        {
          backgroundColor: active ? theme.primarySoft : theme.card,
          borderColor: active ? theme.primary : theme.border,
        },
      ]}
    >
      <T kind="bodyBold" color={active ? 'primary' : 'text'}>
        {label}
      </T>
    </Pressable>
  );
}

export function Tag({
  label,
  tone = 'primary',
}: {
  label: string;
  tone?: 'primary' | 'success' | 'warning' | 'neutral';
}) {
  const theme = useTheme();
  const bg =
    tone === 'neutral'
      ? theme.backgroundElement
      : tone === 'primary'
        ? theme.tagBg
        : theme[`${tone}Soft`];
  const fg: ThemeColor =
    tone === 'neutral' ? 'textSecondary' : tone === 'primary' ? 'tagText' : tone;
  return (
    // The primary tag is white in most themes: its hairline keeps it visible on a white card.
    <View
      style={[
        styles.tag,
        { backgroundColor: bg, borderColor: tone === 'primary' ? theme.pillBorder : 'transparent' },
      ]}
    >
      <T kind="caption" color={fg}>
        {label}
      </T>
    </View>
  );
}

/** Rounded progress bar whose fill springs to its new value, with a soft highlight on top. */
export function ProgressBar({
  value,
  tone = 'primary',
}: {
  value: number;
  tone?: 'primary' | 'success';
}) {
  const theme = useTheme();
  const pct = Math.max(0, Math.min(1, value)) * 100;
  const width = useSharedValue(pct);
  useEffect(() => {
    width.value = withSpring(pct, Springs.progress);
  }, [pct, width]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${width.value}%` }));

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
      style={[styles.track, { backgroundColor: theme.backgroundSelected }]}
    >
      <Animated.View
        style={[
          styles.fill,
          fillStyle,
          { backgroundColor: tone === 'success' ? theme.successBright : theme.accent },
        ]}
      >
        <View style={styles.shine} />
      </Animated.View>
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flexGrow: 1, alignItems: 'center' },
  bodyFill: { flex: 1, minHeight: 0 },
  content: {
    width: '100%',
    maxWidth: MaxContentWidth,
    padding: Spacing.three,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
    alignSelf: 'center',
  },
  footer: { borderTopWidth: 1, alignItems: 'center' },
  footerInner: {
    width: '100%',
    maxWidth: MaxContentWidth,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  questionCard: { gap: Spacing.two },
  questionTinted: { borderRadius: Radius.lg, padding: Spacing.three },
  card: { borderRadius: Radius.lg, borderWidth: 1, padding: Spacing.three, gap: Spacing.two },
  button: {
    minHeight: 52,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghost: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.pill,
  },
  center: { justifyContent: 'center' },
  tag: {
    alignSelf: 'flex-start',
    paddingHorizontal: Spacing.two + 2,
    paddingVertical: Spacing.half,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  track: { height: 14, borderRadius: Radius.pill, overflow: 'hidden', flexGrow: 1 },
  fill: {
    height: '100%',
    borderRadius: Radius.pill,
    paddingHorizontal: 6,
    paddingTop: 3,
    minWidth: 14,
  },
  shine: { height: 3, borderRadius: Radius.pill, backgroundColor: 'rgba(255,255,255,0.45)' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  chip: {
    borderWidth: 1.5,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
    minHeight: 48,
    justifyContent: 'center',
  },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    width: '100%',
    maxWidth: MaxContentWidth,
    maxHeight: '82%',
    alignSelf: 'center',
    borderTopLeftRadius: Radius.lg,
    borderTopRightRadius: Radius.lg,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
  },
  grabber: {
    width: 40,
    height: 5,
    borderRadius: 3,
    alignSelf: 'center',
    marginBottom: Spacing.two,
  },
  sheetHead: { paddingBottom: Spacing.two },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  sheetBody: { gap: Spacing.three, paddingBottom: Spacing.two },
});
