/**
 * Báo tiến độ đăng video. `PostQueueLine` là vạch mảnh trên cùng, hiện ở mọi màn và không che nút nào;
 * `PostQueueToast` báo khi xong hoặc hỏng dù đang ở màn khác; `PostQueueCards` là thẻ chi tiết ở tab Cộng đồng.
 */
import { CircleCheck, CloudUpload, RefreshCw, TriangleAlert, X } from 'lucide-react-native';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { openTab } from '@/lib/navigation';
import { Button, Card, Icon, IconButton, ProgressBar, Radius, Spacing, T, useTheme } from '@/ui';
import type { QueuedPost } from './post-queue';
import { postQueue, usePostQueue } from './post-queue-app';

const HIDE_MS = 8000;
/** Chừa chỗ cho thanh dưới để thông báo không đè lên các tab. */
const TAB_BAR = 76;

const isRunning = ({ status }: QueuedPost) =>
  status === 'UPLOADING' || status === 'PROCESSING' || status === 'WAITING';

function lineOf({ status, progress, error, held }: QueuedPost): string {
  if (status === 'UPLOADING') return `Đang tải video lên ${Math.round(progress * 100)}%`;
  if (status === 'PROCESSING') return 'Đã đăng, video đang được xử lý';
  if (status === 'DONE')
    return (
      error ??
      (held
        ? 'Đã gửi video. HomeCare duyệt xong thì mọi người sẽ thấy'
        : 'Video của bạn đã lên Cộng đồng')
    );
  if (status === 'FAILED') return error ?? 'Chưa đăng được video';
  return error ? 'Chờ có mạng rồi đăng tiếp' : 'Đang chờ tới lượt đăng';
}

export function PostQueueLine() {
  const theme = useTheme();
  const { top } = useSafeAreaInsets();
  const post = usePostQueue().find(({ status }) => status === 'UPLOADING');
  if (!post) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityRole="progressbar"
      accessibilityLabel={lineOf(post)}
      style={[styles.line, { top, backgroundColor: theme.backgroundSelected }]}
    >
      <View
        style={{ width: `${post.progress * 100}%`, height: '100%', backgroundColor: theme.primary }}
      />
    </View>
  );
}

export function PostQueueToast() {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  const post = usePostQueue().find(({ status }) => status === 'DONE' || status === 'FAILED');
  const id = post?.id;
  const fades = post?.status === 'DONE';

  useEffect(() => {
    if (!id || !fades) return;
    const timer = setTimeout(() => void postQueue.remove(id), HIDE_MS);
    return () => clearTimeout(timer);
  }, [id, fades]);

  if (!post) return null;
  const good = post.status === 'DONE' && !post.error;
  return (
    <View
      pointerEvents="box-none"
      style={[styles.toastPlace, { bottom: bottom + TAB_BAR }]}
      accessibilityLiveRegion="polite"
    >
      <View style={[styles.toast, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Icon icon={good ? CircleCheck : TriangleAlert} color={good ? 'success' : 'warning'} />
        <T kind="small" style={styles.flex}>
          {lineOf(post)}
        </T>
        {post.status === 'FAILED' ? (
          <IconButton
            icon={RefreshCw}
            label="Thử đăng lại"
            color="primary"
            onPress={() => void postQueue.retry(post.id)}
          />
        ) : post.postId ? (
          <Button
            label="Xem"
            variant="ghost"
            onPress={() => {
              void postQueue.remove(post.id);
              openTab({ pathname: post.base, params: { video: post.postId } });
            }}
          />
        ) : null}
        <IconButton icon={X} label="Đóng" onPress={() => void postQueue.remove(post.id)} />
      </View>
    </View>
  );
}

export function PostQueueCards() {
  const posts = usePostQueue().filter(isRunning);
  if (!posts.length) return null;
  return (
    <View style={styles.cards}>
      {posts.map((post) => (
        <Card key={post.id}>
          <View style={styles.row}>
            <Icon icon={CloudUpload} color="primary" />
            <View style={styles.flex}>
              <T kind="bodyBold" numberOfLines={1}>
                {post.input.body}
              </T>
              <T kind="small" color="textSecondary">
                {lineOf(post)}
              </T>
            </View>
            {!post.postId && (
              <IconButton
                icon={X}
                label="Bỏ video này"
                onPress={() => void postQueue.remove(post.id)}
              />
            )}
          </View>
          {post.status === 'UPLOADING' && <ProgressBar value={post.progress} />}
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  line: { position: 'absolute', left: 0, right: 0, height: 3 },
  toastPlace: { position: 'absolute', left: Spacing.three, right: Spacing.three },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 56,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.one,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  cards: { gap: Spacing.two, paddingHorizontal: Spacing.three, paddingBottom: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
});
