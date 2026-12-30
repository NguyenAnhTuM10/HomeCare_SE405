/** Hộp thư chung: Bạn bè (tin riêng, lời mời nhắn tin) và Mua bán (gian hàng đồ mới, rồi đồ cũ), có số chưa đọc. */
import { router, useLocalSearchParams } from 'expo-router';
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
import type { DirectThread } from '@homecare/shared';
import { ApiError } from '@/lib/api-client';
import { Avatar } from './avatar';
import { splitInbox, totalUnread } from './direct-chat-state';
import { useDirectPreviews } from './use-e2ee';
import { useDirectThreads } from './use-threads';

export function InboxScreen() {
  const base = useCommunityBase();
  const back = useGoBack(base);
  // `?tab=TRADE`: mở từ trang Bán hàng thì vào thẳng mục Mua bán.
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<'FRIENDS' | 'TRADE'>(params.tab === 'TRADE' ? 'TRADE' : 'FRIENDS');
  const direct = useDirectThreads();
  const previews = useDirectPreviews(direct.threads);
  const trade = useResaleThreads();
  const { requests, chats, shops } = splitInbox(direct.threads ?? []);
  const friendUnread = totalUnread([...requests, ...chats]);
  const tradeUnread =
    totalUnread(shops) + trade.threads.reduce((sum, thread) => sum + thread.unreadCount, 0);
  const customer = base === '/customer/community';
  const person = (thread: DirectThread) => (
    <Row
      key={thread.id}
      name={thread.person.name}
      avatar={thread.person.avatarPath}
      line={
        thread.lastMessageCipher
          ? (previews[thread.lastMessageCipher.clientMessageId] ?? 'Tin nhắn được mã hóa')
          : (thread.lastMessage ?? 'Chưa có tin nhắn')
      }
      time={thread.lastMessageAt}
      unread={thread.unread}
      onPress={() => router.push(communityHref(base, `chat/${thread.id}`))}
    />
  );

  return (
    <Screen header={<ScreenHeader title="Hộp thư" onBack={back} />}>
      {customer && (
        <View style={styles.tabs}>
          <Chip
            label={friendUnread ? `Bạn bè (${friendUnread})` : 'Bạn bè'}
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
          {requests.length > 0 && (
            <>
              <T kind="bodyBold">Lời mời nhắn tin ({requests.length})</T>
              {requests.map(person)}
            </>
          )}
          {chats.map(person)}
          {direct.error ? (
            <ErrorState
              error={new ApiError(400, 'INTERNAL', direct.error)}
              onRetry={direct.reload}
            />
          ) : !direct.threads ? (
            <LoadingState label="Đang tải tin nhắn" />
          ) : requests.length + chats.length === 0 ? (
            <EmptyState
              title="Chưa có tin nhắn"
              line="Theo dõi một người rồi nhắn từ trang cá nhân."
            />
          ) : null}
        </>
      ) : (
        <>
          {shops.map((thread) => (
            <Row
              key={thread.id}
              // Khách thấy tên gian hàng, chủ shop thấy tên khách đang hỏi.
              name={thread.shop!.isMine ? thread.person.name : thread.shop!.name}
              avatar={thread.shop!.isMine ? thread.person.avatarPath : thread.shop!.logoPath}
              tag={thread.shop!.isMine ? 'Qua gian hàng của bạn' : 'Gian hàng'}
              line={
                thread.lastMessage || (thread.lastMessageAt ? 'Đã gửi một món' : 'Chưa có tin nhắn')
              }
              time={thread.lastMessageAt}
              unread={thread.unread}
              onPress={() => router.push(communityHref(base, `chat/${thread.id}`))}
            />
          ))}
          {trade.threads.map((thread) => (
            <Row
              key={thread.id}
              name={thread.otherName}
              avatar={null}
              tag="Đồ cũ"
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
          ) : trade.threads.length + shops.length === 0 ? (
            <EmptyState
              title="Chưa có cuộc trò chuyện mua bán"
              line="Mở một món trên Chợ rồi nhắn người bán."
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
  tag,
  line,
  time,
  unread,
  onPress,
}: {
  name: string;
  avatar: string | null;
  tag?: string;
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
              {tag ? (
                <T kind="small" color="primary">
                  {'  '}
                  {tag}
                </T>
              ) : null}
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
