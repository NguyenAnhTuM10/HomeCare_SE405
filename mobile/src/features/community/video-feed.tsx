/** Chế độ Video: danh sách lướt dọc toàn khung, mỗi lần một video, chỉ video đang hiện được phát. */
import type { CommunityPost } from '@homecare/shared';
import { useIsFocused } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Button, EmptyState, ErrorState, LoadingState, Spacing } from '@/ui';
import { CommentsSheet } from './comments-sheet';
import { dismissCommunityPost, getCommunityPost, listCommunity } from './community-api';
import type { Feed } from './feed-logic';
import { ShareSheet } from './share-sheet';
import { useCommunityPage } from './use-community-page';
import { VideoPage } from './video-page';
import { shouldMountPlayer } from './video-logic';

/** Sang trang người đăng rồi quay lại thì vẫn ở đúng video đang xem. */
const KEEP_MS = 10 * 60_000;
const viewability = { itemVisiblePercentThreshold: 70 };

export function VideoFeed({
  feed,
  refreshKey,
  first,
  compose,
}: {
  feed: Feed;
  refreshKey: string;
  /** Mở từ trang chủ: phát video này trước rồi tới các video khác. */
  first?: string;
  compose: () => void;
}) {
  const focused = useIsFocused();
  const load = useCallback(
    async (cursor: string | undefined, signal: AbortSignal) => {
      const [page, lead] = await Promise.all([
        listCommunity({ kind: 'VIDEO', feed }, cursor, signal),
        // Video vừa bị gỡ thì phát danh sách như thường.
        first && !cursor ? getCommunityPost(first, signal).catch(() => undefined) : undefined,
      ]);
      if (!lead?.video) return page;
      return { ...page, items: [lead, ...page.items.filter(({ id }) => id !== lead.id)] };
    },
    [feed, first],
  );
  const page = useCommunityPage(`video:${feed}:${refreshKey}:${first ?? ''}`, load, true, KEEP_MS);
  const [height, setHeight] = useState(0);
  const [active, setActive] = useState(0);
  const [comments, setComments] = useState<CommunityPost>();
  const [sharing, setSharing] = useState<CommunityPost>();

  const onViewable = useCallback(
    ({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
      const index = viewableItems[0]?.index;
      if (typeof index === 'number') setActive(index);
    },
    [],
  );
  const change = (id: string, patch: (post: CommunityPost) => Partial<CommunityPost>) =>
    page.changeItems((items) =>
      items.map((post) => (post.id === id ? { ...post, ...patch(post) } : post)),
    );

  return (
    <View style={styles.flex} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
      {page.items.length === 0 ? (
        <View style={styles.state}>
          {page.loading ? (
            <LoadingState label="Đang tải video" />
          ) : page.error ? (
            <ErrorState error={page.cause} onRetry={page.retry} />
          ) : (
            <EmptyState
              title={
                feed === 'FOLLOWING' ? 'Người bạn theo dõi chưa có video' : 'Chưa có video nào'
              }
              line="Quay một đoạn ngắn về góc nhà của bạn nhé."
            >
              <Button label="Đăng video đầu tiên" onPress={compose} />
            </EmptyState>
          )}
        </View>
      ) : (
        height > 0 && (
          <FlatList
            data={page.items}
            extraData={`${active}:${focused}`}
            keyExtractor={(post) => post.id}
            pagingEnabled
            showsVerticalScrollIndicator={false}
            getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
            windowSize={3}
            initialNumToRender={1}
            maxToRenderPerBatch={2}
            onViewableItemsChanged={onViewable}
            viewabilityConfig={viewability}
            onEndReached={page.more}
            onEndReachedThreshold={2}
            renderItem={({ item, index }) => (
              <VideoPage
                post={item}
                height={height}
                active={focused && index === active}
                mounted={shouldMountPlayer(index, active)}
                onLike={(like) =>
                  change(item.id, () => ({ likedByMe: like.liked, likeCount: like.likeCount }))
                }
                onComments={() => setComments(item)}
                onShare={() => setSharing(item)}
              />
            )}
          />
        )
      )}
      {comments && (
        <CommentsSheet
          postId={comments.id}
          onClose={() => setComments(undefined)}
          onCount={(by) =>
            change(comments.id, (post) => ({ commentCount: Math.max(0, post.commentCount + by) }))
          }
        />
      )}
      {sharing && (
        <ShareSheet
          post={sharing}
          onClose={() => setSharing(undefined)}
          onDismiss={
            feed === 'FOR_YOU' && !sharing.isMine
              ? () => {
                  // Cất bài ngay; mất mạng thì lần xếp hạng sau nó lại hiện.
                  page.changeItems((items) => items.filter(({ id }) => id !== sharing.id));
                  void dismissCommunityPost(sharing.id).catch(() => undefined);
                }
              : undefined
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  state: { padding: Spacing.three },
});
