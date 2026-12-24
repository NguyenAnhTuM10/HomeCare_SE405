/**
 * Màn Cộng đồng của cả hai vai trò (spec §1, §3).
 * Danh sách mới nhất, lọc loại bài, tải thêm và làm mới sau khi đăng.
 */
import { COMMUNITY_TOPICS, type CommunityTopic } from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { MessagesSquare } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  BookingButton,
  BookingChip,
  BookingLoading,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import type { CommunityBase } from './base';
import { listCommunity } from './community-api';
import { CommunityFailure, CommunityHeader, topicLabels } from './community-ui';
import { CommunityPostCard } from './post-card';
import { useCommunityPage } from './use-community-page';

export function CommunityFeed({ base }: { base: CommunityBase }) {
  const { posted } = useLocalSearchParams<{ posted?: string }>();
  const [filter, setFilter] = useState<{ topic?: CommunityTopic; posted?: string }>({});
  // Khi vừa đăng, trở về bộ lọc tất cả để bài mới xuất hiện ngay ở đầu danh sách.
  const topic = filter.posted === posted ? filter.topic : undefined;
  const setTopic = (value?: CommunityTopic) => setFilter({ topic: value, posted });

  const load = useCallback(
    (cursor: string | undefined, signal: AbortSignal) => listCommunity(topic, cursor, signal),
    [topic],
  );
  const page = useCommunityPage(`${topic ?? 'ALL'}:${posted ?? ''}`, load);
  const compose = () => router.push(`${base}/new`);
  const back =
    base === '/technician/community'
      ? () => (router.canGoBack() ? router.back() : router.replace('/technician/dashboard'))
      : undefined;

  return (
    <SafeAreaView
      edges={
        base === '/technician/community'
          ? ['top', 'bottom', 'left', 'right']
          : ['top', 'left', 'right']
      }
      className="flex-1 bg-slate-50"
    >
      <CommunityHeader title="Cộng đồng" back={back} />
      <FlatList
        data={page.items}
        keyExtractor={({ id }) => id}
        contentContainerClassName="gap-4 p-4"
        onRefresh={page.reload}
        refreshing={page.refreshing}
        ListHeaderComponent={
          <View className="gap-3">
            <BookingButton label="Đăng bài" onPress={compose} />
            <View className="flex-row flex-wrap gap-2">
              <BookingChip title="Tất cả" selected={!topic} onPress={() => setTopic(undefined)} />
              {COMMUNITY_TOPICS.map((value) => (
                <BookingChip
                  key={value}
                  title={topicLabels[value]}
                  selected={topic === value}
                  onPress={() => setTopic(value)}
                />
              ))}
            </View>
          </View>
        }
        renderItem={({ item }) => (
          <CommunityPostCard
            post={item}
            open={() => router.push({ pathname: `${base}/[id]`, params: { id: item.id } })}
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
            <BookingLoading label="Đang tải bài viết…" />
          ) : page.error ? undefined : (
            <BookingPanel
              title={topic ? 'Chưa có bài thuộc loại này' : 'Chưa có bài viết'}
              icon={MessagesSquare}
            >
              <Text className="text-sm text-slate-600">
                {topic
                  ? 'Bạn có thể xem tất cả bài viết.'
                  : 'Hãy chia sẻ mẹo chăm nhà hoặc đặt câu hỏi đầu tiên.'}
              </Text>
              {topic && (
                <BookingButton
                  variant="secondary"
                  label="Xem tất cả"
                  onPress={() => setTopic(undefined)}
                />
              )}
            </BookingPanel>
          )
        }
        ListFooterComponent={
          page.error ? (
            <CommunityFailure error={page.error} retry={page.retry} />
          ) : page.items.length > 0 && page.loading ? (
            <BookingLoading label="Đang tải bài viết…" />
          ) : page.hasMore ? (
            <BookingButton variant="secondary" label="Xem thêm bài" onPress={page.more} />
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}
