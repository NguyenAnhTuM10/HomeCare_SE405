/**
 * Tab Cộng đồng của cả hai vai trò: hai chế độ Video (mặc định) và Bài viết, cùng bộ lọc
 * "Dành cho bạn / Đang theo dõi". Đầu màn gom một hàng để chừa chỗ cho video.
 */
import { HOME_CATEGORY_LABELS, type HomeCategory } from '@homecare/shared';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, MessageCircle, Plus, UserRound } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Button,
  Chip,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingState,
  Radius,
  Spacing,
  T,
  useGoBack,
  useTheme,
} from '@/ui';
import { Avatar } from '@/features/social/avatar';
import { getMe, listPeople } from '@/features/social/social-api';
import { ApiError } from '@/lib/api-client';
import { useInterestVersion } from '@/lib/interest';
import { useLoad } from '@/lib/query';
import { useDirectThreads } from '@/features/social/use-threads';
import { communityHref, type CommunityBase } from './base';
import { dismissCommunityPost, getCommunityPost, listCommunity } from './community-api';
import type { Feed } from './feed-logic';
import { CommunityPostCard } from './post-card';
import { PostQueueCards } from './post-queue-notice';
import { useCommunityPage } from './use-community-page';
import { VideoFeed } from './video-feed';

type Mode = 'VIDEO' | 'POSTS';
/** Đang đọc dở thì giữ nguyên thứ tự; lâu hơn mới xếp lại. */
const KEEP_MS = 10 * 60_000;
/** Chủ đề nhà cửa để lọc mục Bài viết; đồ dùng hằng ngày đứng trước máy lớn. */
const CATEGORY_FILTERS: HomeCategory[] = [
  'KITCHEN',
  'CLEANING',
  'DECOR',
  'FURNITURE',
  'SMALL_ELECTRIC',
  'WASHER',
  'FRIDGE',
  'AIRCON',
];

export function CommunityFeed({ base }: { base: CommunityBase }) {
  const theme = useTheme();
  const { posted, video } = useLocalSearchParams<{ posted?: string; video?: string }>();
  const [mode, setMode] = useState<Mode>('VIDEO');
  const [feed, setFeed] = useState<Feed>('FOR_YOU');
  // Trang chủ mở một video cụ thể: chuyển về mục Video dù đang xem mục khác.
  const [opened, setOpened] = useState(video);
  if (video !== opened) {
    setOpened(video);
    if (video) {
      setMode('VIDEO');
      setFeed('FOR_YOU');
    }
  }
  // Đăng bài hoặc vừa thêm món vào giỏ thì danh sách xếp lại từ đầu.
  const refreshKey = `${posted ?? ''}:${useInterestVersion()}`;
  const { unread } = useDirectThreads();
  const me = useLoad('me', getMe);
  const back = useGoBack('/technician/dashboard');
  const technician = base === '/technician/community';
  const compose = () => router.push(communityHref(base, 'new'));
  const go = (path: string) => router.push(communityHref(base, path));

  return (
    <SafeAreaView
      edges={technician ? ['top', 'bottom', 'left', 'right'] : ['top', 'left', 'right']}
      style={[styles.flex, { backgroundColor: theme.background }]}
    >
      <View style={styles.header}>
        {technician && <IconButton icon={ChevronLeft} label="Quay lại" onPress={back} />}
        <View style={[styles.segment, { backgroundColor: theme.backgroundSelected }]}>
          <Segment label="Video" active={mode === 'VIDEO'} onPress={() => setMode('VIDEO')} />
          <Segment label="Bài viết" active={mode === 'POSTS'} onPress={() => setMode('POSTS')} />
        </View>
        <IconButton icon={Plus} label="Đăng bài" color="primary" onPress={compose} />
        <IconButton
          icon={MessageCircle}
          label="Hộp thư"
          badge={unread}
          onPress={() => go('inbox')}
        />
        <IconButton
          icon={UserRound}
          label="Trang cá nhân của tôi"
          onPress={() => (me.data ? go(`u/${me.data.publicId}`) : me.reload())}
        />
      </View>
      <View style={styles.filters}>
        <Filter
          label="Dành cho bạn"
          active={feed === 'FOR_YOU'}
          onPress={() => setFeed('FOR_YOU')}
        />
        <Filter
          label="Đang theo dõi"
          active={feed === 'FOLLOWING'}
          onPress={() => setFeed('FOLLOWING')}
        />
      </View>
      <PostQueueCards />
      {mode === 'VIDEO' ? (
        <VideoFeed
          key={`${feed}:${video ?? ''}`}
          feed={feed}
          first={feed === 'FOR_YOU' ? video : undefined}
          refreshKey={refreshKey}
          compose={compose}
        />
      ) : (
        <PostList
          base={base}
          feed={feed}
          refreshKey={refreshKey}
          myId={me.data?.publicId}
          compose={compose}
        />
      )}
    </SafeAreaView>
  );
}

function PostList({
  base,
  feed,
  refreshKey,
  myId,
  compose,
}: {
  base: CommunityBase;
  feed: Feed;
  refreshKey: string;
  myId?: string;
  compose: () => void;
}) {
  const [category, setCategory] = useState<HomeCategory>();
  const load = useCallback(
    (cursor: string | undefined, signal: AbortSignal) =>
      listCommunity({ kind: 'POST', feed, category }, cursor, signal),
    [feed, category],
  );
  const page = useCommunityPage(
    `post:${feed}:${category ?? ''}:${refreshKey}`,
    load,
    true,
    KEEP_MS,
  );
  const { changeItems } = page;
  // Danh sách không tải lại khi quay về, nên chỉ cập nhật đúng bài vừa mở: số thích, bình luận, hoặc đã bị gỡ.
  const opened = useRef<string>(undefined);
  const update = useRef(changeItems);
  useEffect(() => {
    update.current = changeItems;
  });
  useFocusEffect(
    useCallback(() => {
      const id = opened.current;
      opened.current = undefined;
      if (!id) return;
      void getCommunityPost(id)
        .then((next) =>
          update.current((items) =>
            items.map((post) => (post.id === id ? { ...next, reason: post.reason } : post)),
          ),
        )
        .catch((cause: unknown) => {
          if (cause instanceof ApiError && cause.code === 'NOT_FOUND')
            update.current((items) => items.filter((post) => post.id !== id));
        });
    }, []),
  );
  return (
    <FlatList
      data={page.items}
      keyExtractor={(post) => post.id}
      contentContainerStyle={styles.list}
      onRefresh={page.reload}
      refreshing={page.refreshing}
      onEndReached={page.more}
      ListHeaderComponent={
        <>
          {myId ? <Following base={base} myId={myId} /> : null}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.topics}
          >
            <Chip label="Tất cả" active={!category} onPress={() => setCategory(undefined)} />
            {CATEGORY_FILTERS.map((value) => (
              <Chip
                key={value}
                label={HOME_CATEGORY_LABELS[value]}
                active={category === value}
                onPress={() => setCategory(value)}
              />
            ))}
          </ScrollView>
        </>
      }
      renderItem={({ item }) => (
        <CommunityPostCard
          post={item}
          open={() => {
            opened.current = item.id;
            router.push({ pathname: `${base}/[id]`, params: { id: item.id } });
          }}
          onDismiss={
            feed === 'FOR_YOU' && !item.isMine
              ? () => {
                  // Cất bài ngay; mất mạng thì lần xếp hạng sau nó lại hiện, không cần báo lỗi.
                  changeItems((items) => items.filter((post) => post.id !== item.id));
                  void dismissCommunityPost(item.id).catch(() => undefined);
                }
              : undefined
          }
          onLike={(like) =>
            page.changeItems((items) =>
              items.map((post) =>
                post.id === item.id
                  ? { ...post, likedByMe: like.liked, likeCount: like.likeCount }
                  : post,
              ),
            )
          }
        />
      )}
      ListEmptyComponent={
        page.loading ? (
          <LoadingState label="Đang tải bài viết" />
        ) : page.error ? undefined : (
          <EmptyState
            title={feed === 'FOLLOWING' ? 'Người bạn theo dõi chưa đăng gì' : 'Chưa có bài viết'}
            line="Khoe góc nhà, chia sẻ một mẹo hoặc hỏi mọi người nhé."
          >
            <Button label="Đăng bài" onPress={compose} />
          </EmptyState>
        )
      }
      ListFooterComponent={
        page.error ? (
          <ErrorState error={page.cause} onRetry={page.retry} />
        ) : page.items.length > 0 && page.loading ? (
          <LoadingState label="Đang tải thêm" rows={1} />
        ) : undefined
      }
    />
  );
}

/** Vòng ảnh những người mình đang theo dõi (ảnh `bang-tin`); không có ai thì ẩn. */
function Following({ base, myId }: { base: CommunityBase; myId: string }) {
  const theme = useTheme();
  const people = useLoad('following:' + myId, (signal) =>
    listPeople(myId, 'following', undefined, signal),
  );
  if (!people.data?.items.length) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.stories}
    >
      {people.data.items.map((person) => (
        <Pressable
          key={person.publicId}
          accessibilityRole="button"
          accessibilityLabel={`Xem trang của ${person.name}`}
          onPress={() => router.push(communityHref(base, `u/${person.publicId}`))}
          style={styles.story}
        >
          <View style={[styles.ring, { borderColor: theme.gradientMid }]}>
            <Avatar name={person.name} path={person.avatarPath} size={56} />
          </View>
          <T kind="small" numberOfLines={1}>
            {person.name}
          </T>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function Segment({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.segmentItem, active && { backgroundColor: theme.card }]}
    >
      <T kind="bodyBold" color={active ? 'primary' : 'textSecondary'}>
        {label}
      </T>
    </Pressable>
  );
}

function Filter({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.filter, { borderBottomColor: active ? theme.primary : 'transparent' }]}
    >
      <T kind="bodyBold" color={active ? 'primary' : 'textSecondary'}>
        {label}
      </T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingLeft: Spacing.two,
    paddingRight: Spacing.one,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    padding: 4,
    borderRadius: Radius.md,
  },
  segmentItem: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.sm,
  },
  filters: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.four },
  filter: { minHeight: 48, justifyContent: 'center', borderBottomWidth: 3 },
  list: { gap: Spacing.three, padding: Spacing.three },
  topics: { gap: Spacing.two },
  stories: { gap: Spacing.three, paddingBottom: Spacing.one },
  story: { alignItems: 'center', gap: Spacing.one, width: 68 },
  ring: { borderWidth: 3, borderRadius: 34, padding: 2 },
});
