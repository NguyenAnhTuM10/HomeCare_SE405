/**
 * Một trang của màn lướt video: video phủ kín, cột nút phải, tên và nội dung ở dưới trên nền trắng mờ,
 * món gắn kèm, dòng hoa hồng, thanh tiến độ. Chạm một lần để dừng, chạm đúp để thả tim.
 */
import type { CommunityLike, CommunityPost } from '@homecare/shared';
import { router } from 'expo-router';
import { Heart, MessageCircle, Play, Plus, Share2, Volume2, VolumeX } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { AuthImage } from '@/components/AuthImage';
import { Confetti, Icon, Radius, Spacing, T, useTheme } from '@/ui';
import { Avatar } from '@/features/social/avatar';
import { mediaSource } from '@/lib/media';
import { openItem } from '@/features/social/open-item';
import { compactCount, isFollowing } from '@/features/social/social-logic';
import { useFollow } from '@/features/social/use-follow';
import { communityHref, useCommunityBase } from './base';
import { viewCommunityPost } from './community-api';
import { postReasonText } from './feed-logic';
import { ItemChip, OwnItemTag } from './item-chip';
import { setVideoMuted, useVideoMuted } from './mute';
import { useLike } from './use-like';
import { addWatched, isDoubleTap, VIEW_AFTER_MS, type Watched } from './video-logic';
import { VideoPlayer } from './video-player';

const viewed = new Set<string>();

export function VideoPage({
  post,
  height,
  active,
  mounted,
  onLike,
  onComments,
  onShare,
}: {
  post: CommunityPost;
  height: number;
  /** Đang hiện và màn đang focus. */
  active: boolean;
  /** Nằm trong cửa sổ 3 trình phát. */
  mounted: boolean;
  onLike: (like: CommunityLike) => void;
  onComments: () => void;
  onShare: () => void;
}) {
  const theme = useTheme();
  const base = useCommunityBase();
  const reduced = useReducedMotion();
  const muted = useVideoMuted();
  const like = useLike(post, onLike);
  const follow = useFollow(post.author.publicId, post.author.name, post.relation);
  // null: theo mặc định (tự phát khi hiện, trừ khi máy bật Giảm chuyển động).
  const [choice, setChoice] = useState<boolean | null>(null);
  // Tiến độ đổi 4 lần mỗi giây: để ngoài state cho cả trang khỏi vẽ lại, máy yếu mới lướt mượt.
  const progress = useSharedValue(0);
  const fillStyle = useAnimatedStyle(() => ({ width: `${progress.get() * 100}%` }));
  const [burst, setBurst] = useState(0);
  const lastTap = useRef(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const heart = useSharedValue(0);
  const playing = active && (choice ?? !reduced);
  const video = post.video;
  const source = mediaSource(video?.path);

  // Rời video thì lần sau lại tự phát.
  if (!active && choice !== null) setChoice(null);

  useEffect(() => {
    if (!playing || post.isMine || viewed.has(post.id)) return;
    const timer = setTimeout(() => {
      viewed.add(post.id);
      void viewCommunityPost(post.id, VIEW_AFTER_MS / 1000).catch(() => viewed.delete(post.id));
    }, VIEW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [playing, post.id, post.isMine]);
  const watched = useRef<Watched>({ total: 0, at: null });
  // Rời video (lướt qua hoặc rời màn) thì báo một lần số giây đã xem. Chưa đủ 3 giây thì không tính là lượt xem.
  useEffect(() => {
    if (!active || post.isMine) return;
    watched.current = { total: 0, at: null };
    return () => {
      const { total } = watched.current;
      if (total >= VIEW_AFTER_MS / 1000)
        void viewCommunityPost(post.id, Math.min(600, total)).catch(() => undefined);
    };
  }, [active, post.id, post.isMine]);
  useEffect(() => () => clearTimeout(tapTimer.current), []);

  const heartStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, heart.get() * 2),
    transform: [{ scale: heart.get() * 1.4 }],
  }));

  function tap() {
    const now = Date.now();
    clearTimeout(tapTimer.current);
    if (isDoubleTap(lastTap.current, now)) {
      lastTap.current = 0;
      like.setLiked(true);
      setBurst((n) => n + 1);
      heart.set(
        withSequence(
          withTiming(0, { duration: 0 }),
          withSpring(1, { damping: 8, stiffness: 240 }),
          withDelay(300, withTiming(0, { duration: 200 })),
        ),
      );
      return;
    }
    lastTap.current = now;
    tapTimer.current = setTimeout(() => setChoice(!playing), 300);
  }

  const item = post.item;
  const reason = postReasonText(post.reason);
  return (
    <View style={[styles.page, { height, backgroundColor: theme.backgroundSelected }]}>
      {video?.posterPath && (
        <AuthImage source={mediaSource(video.posterPath)} style={StyleSheet.absoluteFill} />
      )}
      {mounted && source && (
        <VideoPlayer
          uri={source.uri}
          playing={playing}
          muted={muted}
          onProgress={(at, total) => {
            if (total <= 0) return;
            progress.set(at / total);
            watched.current = addWatched(watched.current, at, total);
          }}
        />
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Tạm dừng video' : 'Phát video'}
        accessibilityHint="Chạm hai lần để thả tim"
        style={StyleSheet.absoluteFill}
        onPress={tap}
      />
      <View style={styles.center} pointerEvents="none">
        {!playing && active && (
          <View style={[styles.play, { backgroundColor: theme.card }]}>
            <Icon icon={Play} size="lg" color="primary" />
          </View>
        )}
        <Animated.View style={[styles.heart, heartStyle]}>
          <Heart size={96} color={theme.warning} fill={theme.warning} />
        </Animated.View>
      </View>
      {burst > 0 && <Confetti key={burst} />}

      <View style={styles.bottom} pointerEvents="box-none">
        <View style={styles.side} pointerEvents="box-none">
          <View style={styles.authorBox}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Xem trang của ${post.author.name}`}
              onPress={() => router.push(communityHref(base, `u/${post.author.publicId}`))}
            >
              <Avatar name={post.author.name} path={post.author.avatarPath} size={52} />
            </Pressable>
            {!post.isMine && !isFollowing(follow.relation) && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Theo dõi ${post.author.name}`}
                onPress={follow.toggle}
                hitSlop={14}
                style={[styles.plus, { backgroundColor: theme.primary }]}
              >
                <Icon icon={Plus} size="sm" color="onPrimary" />
              </Pressable>
            )}
          </View>
          <Side
            label={like.liked ? 'Bỏ thích' : 'Thích'}
            text={compactCount(like.likeCount)}
            onPress={() => like.setLiked(!like.liked)}
          >
            <Icon
              icon={Heart}
              color={like.liked ? 'warning' : 'primary'}
              fill={like.liked ? 'warning' : undefined}
            />
          </Side>
          <Side label="Bình luận" text={compactCount(post.commentCount)} onPress={onComments}>
            <Icon icon={MessageCircle} color="primary" />
          </Side>
          <Side label="Chia sẻ" text="Gửi" onPress={onShare}>
            <Icon icon={Share2} color="primary" />
          </Side>
          <Side
            label={muted ? 'Bật tiếng' : 'Tắt tiếng'}
            text={muted ? 'Tắt' : 'Bật'}
            onPress={() => setVideoMuted(!muted)}
          >
            <Icon icon={muted ? VolumeX : Volume2} color="primary" />
          </Side>
        </View>
        <View style={[styles.info, { backgroundColor: theme.card + 'E6' }]}>
          {item?.isMine && <OwnItemTag />}
          {reason ? (
            <T kind="small" color="primary" numberOfLines={1}>
              {reason}
            </T>
          ) : null}
          <T kind="bodyBold" numberOfLines={1}>
            {post.author.name}
          </T>
          <T numberOfLines={2}>{post.title ?? post.body}</T>
          {item && (
            <ItemChip
              item={item}
              onPress={
                base === '/customer/community'
                  ? () => void openItem(item.ref, { type: 'POST', postId: post.id })
                  : undefined
              }
            />
          )}
          {/* Bài có hoa hồng phải ghi là quảng cáo; khách không cần biết thêm về giới thiệu. */}
          {post.affiliate && (
            <T kind="small" color="textSecondary">
              Quảng cáo
            </T>
          )}
        </View>
      </View>
      <View style={[styles.track, { backgroundColor: theme.card }]} aria-hidden>
        <Animated.View style={[styles.fill, fillStyle, { backgroundColor: theme.primary }]} />
      </View>
      {follow.banner}
    </View>
  );
}

function Side({
  label,
  text,
  onPress,
  children,
}: {
  label: string;
  text: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${text}`}
      onPress={onPress}
      style={styles.sideButton}
    >
      <View style={[styles.round, { backgroundColor: theme.card }]}>{children}</View>
      <View style={[styles.count, { backgroundColor: theme.card }]}>
        <T kind="small">{text}</T>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { width: '100%', overflow: 'hidden' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  play: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  heart: { position: 'absolute' },
  bottom: {
    position: 'absolute',
    left: Spacing.two,
    right: Spacing.two,
    bottom: Spacing.three,
    gap: Spacing.two,
  },
  side: { alignSelf: 'flex-end', alignItems: 'center', gap: Spacing.two },
  authorBox: { alignItems: 'center', marginBottom: Spacing.two },
  plus: {
    position: 'absolute',
    bottom: -10,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sideButton: { alignItems: 'center', minWidth: 48, minHeight: 48 },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: { borderRadius: Radius.pill, paddingHorizontal: 6, marginTop: 2 },
  info: { borderRadius: Radius.lg, padding: Spacing.three, gap: Spacing.one },
  track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4 },
  fill: { height: '100%' },
});
