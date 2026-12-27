/**
 * Khung chung của màn Đăng nhập và Đăng ký (kiểu Sương sớm): cảnh buổi sớm, thẻ trắng có hai tab, nút chính cố định
 * ở chân. Hai màn dùng chung khung nên bấm qua lại giữa hai tab thì tab và nút đứng yên một chỗ.
 * Chỉ lo giao diện; phiên đăng nhập và kiểm dữ liệu nằm ở từng màn.
 */
import { router } from 'expo-router';
import { CircleAlert } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Card,
  Icon,
  MaxContentWidth,
  MorningScene,
  Press,
  Radius,
  softShadow,
  Spacing,
  T,
  useTheme,
} from '@/ui';

/** Thẻ trắng nằm đè lên mép dưới của cảnh. */
const OVERLAP = 28;
/** Phần còn trống trên bàn phím thấp hơn mức này thì cảnh phải nhường chỗ cho ô nhập. */
const SHORT_HEIGHT = 480;

/**
 * Bàn phím và việc cuộn tới ô đang gõ. Khi bàn phím mở thì cảnh, tab và tiêu đề tạm ẩn (`compact`), nếu không máy
 * nhỏ chỉ còn đủ chỗ cho một ô.
 */
export function useAuthFrame() {
  const { height } = useWindowDimensions();
  const [keyboard, setKeyboard] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const content = useRef<ViewInstance>(null);
  const view = useRef({ top: 0, height: 0 });
  const typing = useRef<TextInputInstance | null>(null);
  const compact = keyboard || height < SHORT_HEIGHT;

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  /** Đưa một ô vào phần nhìn thấy; ô đã thấy đủ thì không cuộn, để màn khỏi giật mỗi lần đổi ô. */
  const reveal = useCallback((input: TextInputInstance | null) => {
    if (!input || !content.current) return;
    input.measureLayout(content.current, (_x, y, _w, h) => {
      const label = 40;
      const above = y - label < view.current.top;
      const below = y + h + Spacing.four > view.current.top + view.current.height;
      if (above || below) {
        scroll.current?.scrollTo({ y: Math.max(0, y - label - Spacing.three), animated: true });
      }
    });
  }, []);

  const onFieldFocus = useCallback(
    (input: TextInputInstance | null) => {
      typing.current = input;
      reveal(input);
    },
    [reveal],
  );

  // Bàn phím vừa mở làm bố cục đổi, vị trí ô đo lúc chạm không còn đúng: chờ xếp xong rồi đo lại.
  useEffect(() => {
    if (!keyboard) return;
    const timer = setTimeout(() => reveal(typing.current), 80);
    return () => clearTimeout(timer);
  }, [keyboard, reveal]);

  return { compact, scroll, content, view, reveal, onFieldFocus };
}

type AuthTab = 'login' | 'register';

export function AuthFrame({
  frame,
  tab,
  title,
  line,
  error,
  action,
  extraAction,
  after,
  children,
}: {
  frame: ReturnType<typeof useAuthFrame>;
  tab: AuthTab;
  title: string;
  line: string;
  /** Lỗi chung của lần gửi, hiện ngay trên nút chính. */
  error?: string;
  /** Nút chính, luôn nhìn thấy. */
  action: ReactNode;
  /** Nút phụ dưới nút chính; ẩn khi đang gõ để chừa chỗ cho ô nhập. */
  extraAction?: ReactNode;
  /** Phần nằm dưới thẻ. */
  after?: ReactNode;
  children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { compact, scroll, content, view } = frame;
  const room = window.height - insets.top - insets.bottom;
  // Máy càng thấp cảnh càng thấp, để hai ô đăng nhập và dòng ghi nhớ vẫn nằm gọn trong màn.
  const sceneHeight = Math.max(112, Math.min(236, room - 580)) + insets.top;

  return (
    <View style={[styles.fill, { backgroundColor: theme.background }]}>
      {/* Android (edge-to-edge) cũng cần `behavior`, nếu không nút ở chân nằm dưới bàn phím. */}
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        <ScrollView
          ref={scroll}
          style={styles.fill}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={32}
          onScroll={(e) => {
            view.current.top = e.nativeEvent.contentOffset.y;
          }}
          onLayout={(e) => {
            view.current.height = e.nativeEvent.layout.height;
          }}
        >
          <View ref={content} collapsable={false}>
            {compact ? (
              <View style={{ height: insets.top + Spacing.three }} />
            ) : (
              <MorningScene
                height={sceneHeight}
                overlap={OVERLAP}
                mood={error ? 'think' : 'idle'}
              />
            )}
            <View style={[styles.body, !compact && { marginTop: -OVERLAP }]}>
              <Card style={styles.card}>
                {compact ? null : (
                  <>
                    <Tabs active={tab} />
                    <View>
                      <T kind="title" accessibilityRole="header">
                        {title}
                      </T>
                      {room >= 700 ? (
                        <T kind="small" color="textSecondary">
                          {line}
                        </T>
                      ) : null}
                    </View>
                  </>
                )}
                {children}
              </Card>
              {after}
            </View>
          </View>
        </ScrollView>
        <View
          style={[
            styles.footer,
            {
              borderTopColor: theme.border,
              backgroundColor: theme.background,
              // Bàn phím đã che thanh điều hướng của máy, chừa thêm lề nữa là thừa.
              paddingBottom: Spacing.three + (compact ? 0 : insets.bottom),
            },
          ]}
        >
          <View style={styles.footerInner}>
            {error ? (
              <View
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[styles.error, { backgroundColor: theme.warningSoft }]}
              >
                <Icon icon={CircleAlert} size="sm" color="warning" />
                <T kind="small" color="warning" style={styles.fill}>
                  {error}
                </T>
              </View>
            ) : null}
            {action}
            {compact ? null : extraAction}
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

/**
 * Đăng ký chồng lên Đăng nhập để Back từ Đăng ký về Đăng nhập chứ không thoát app. Chiều về thì quay lại đúng màn
 * Đăng nhập đang nằm dưới, nên bấm qua lại nhiều lần không chồng thêm màn nào.
 */
function openAuthTab(tab: AuthTab) {
  if (tab === 'register') router.push('/register');
  else router.dismissTo('/login');
}

function Tabs({ active }: { active: AuthTab }) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.tabs, { backgroundColor: theme.backgroundElement }]}
    >
      {(
        [
          ['login', 'Đăng nhập'],
          ['register', 'Đăng ký'],
        ] as const
      ).map(([tab, label]) => {
        const selected = tab === active;
        return (
          <Press
            key={tab}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => {
              if (!selected) openAuthTab(tab);
            }}
            style={[
              styles.tab,
              selected && { backgroundColor: theme.card, boxShadow: softShadow(theme.shadow) },
            ]}
          >
            <T kind="bodyBold" color={selected ? 'primary' : 'textSecondary'}>
              {label}
            </T>
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scroll: { flexGrow: 1, paddingBottom: Spacing.three },
  body: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.three,
    gap: Spacing.two,
  },
  card: { gap: Spacing.two + Spacing.one },
  tabs: { flexDirection: 'row', padding: Spacing.one, borderRadius: Radius.pill },
  tab: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.pill,
  },
  footer: { borderTopWidth: 1, alignItems: 'center', paddingTop: Spacing.three },
  footerInner: {
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingHorizontal: Spacing.three,
    gap: Spacing.two,
  },
  error: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two + Spacing.one,
    borderRadius: Radius.md,
  },
});
