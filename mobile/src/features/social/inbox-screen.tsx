/** Hộp thư chung: Bạn bè (tin riêng) và Mua bán (chat đồ cũ có sẵn), có số chưa đọc. */
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  ScreenHeader,
  Spacing,
  T,
  useGoBack,
  useTheme,
} from '@/ui';
import { communityHref, useCommunityBase } from '@/features/community/base';
import { relativeTime } from '@/features/community/community-ui';
import { previewText } from '@/features/resale/chat/chat-state';
import { useResaleThreads } from '@/features/resale/chat/use-threads';
import { ApiError } from '@/lib/api-client';
import { Avatar } from './avatar';
import { useDirectThreads } from './use-threads';

export function InboxScreen() {
  const base = useCommunityBase();
  const back = useGoBack(base);
  const [tab, setTab] = useState<'FRIENDS' | 'TRADE'>('FRIENDS');
  const friends = useDirectThreads();
  const trade = useResaleThreads();
  const tradeUnread = trade.threads.reduce((sum, thread) => sum + thread.unreadCount, 0);
  const customer = base === '/customer/community';

  return (
    <Screen header={<ScreenHeader title="Hộp thư" onBack={back} />}>
      {customer && (
        <View style={styles.tabs}>
          <Chip
            label={friends.unread ? `Bạn bè (${friends.unread})` : 'Bạn bè'}
            active={tab === 'FRIENDS'}
            onPress={() => setTab('FRIENDS')}
          />
          <Chip
            label={tradeUnread ? `Mua bán (${tradeUnread})` : 'Mua bán'}
            active={tab === 'TRADE'}
            onPress={() => setTab('TRADE')}
          />
        </View>
      )}
      {tab === 'FRIENDS' ? (
        <>
          {friends.threads?.map((thread) => (
            <Row
              key={thread.id}
              name={thread.person.name}
              avatar={thread.person.avatarPath}
              line={thread.lastMessage ?? 'Chưa có tin nhắn'}
              time={thread.lastMessageAt}
              unread={thread.unread}
              onPress={() => router.push(communityHref(base, `chat/${thread.id}`))}
            />
          ))}
          {friends.error ? (
            <ErrorState
              error={new ApiError(400, 'INTERNAL', friends.error)}
              onRetry={friends.reload}
            />
          ) : !friends.threads ? (
            <LoadingState label="Đang tải tin nhắn" />
          ) : friends.threads.length === 0 ? (
            <EmptyState
              title="Chưa có tin nhắn"
              line="Hai người theo dõi nhau là bạn bè, rồi nhắn từ trang cá nhân."
            />
          ) : null}
        </>
      ) : (
        <>
          {trade.threads.map((thread) => (
            <Row
              key={thread.id}
              name={thread.otherName}
              avatar={null}
              line={previewText(thread)}
              time={thread.lastMessage?.createdAt ?? null}
              unread={thread.unreadCount}
              onPress={() =>
                router.push({ pathname: '/customer/resale/chat/[id]', params: { id: thread.id } })
              }
            />
          ))}
          {trade.error ? (
            <ErrorState
              error={new ApiError(400, 'INTERNAL', trade.error)}
              onRetry={trade.refresh}
            />
          ) : trade.status === 'loading' ? (
            <LoadingState label="Đang tải tin nhắn" />
          ) : trade.threads.length === 0 ? (
            <EmptyState
              title="Chưa có cuộc trò chuyện mua bán"
              line="Mở một món đồ cũ và nhắn người bán."
            />
          ) : trade.hasMore ? (
            <Button variant="secondary" label="Xem thêm" onPress={trade.loadMore} />
          ) : null}
        </>
      )}
    </Screen>
  );
}

function Row({
  name,
  avatar,
  line,
  time,
  unread,
  onPress,
}: {
  name: string;
  avatar: string | null;
  line: string;
  time: string | null;
  unread: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Chat với ${name}${unread ? `, ${unread} tin chưa đọc` : ''}`}
      onPress={onPress}
    >
      <Card>
        <View style={styles.row}>
          <Avatar name={name} path={avatar} />
          <View style={styles.flex}>
            <T kind="bodyBold" numberOfLines={1}>
              {name}
            </T>
            <T kind="small" color="textSecondary" numberOfLines={1}>
              {line}
              {time ? ` · ${relativeTime(time)}` : ''}
            </T>
          </View>
          {unread > 0 && <View style={[styles.dot, { backgroundColor: theme.primary }]} />}
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  flex: { flex: 1 },
  dot: { width: 12, height: 12, borderRadius: 6 },
});
