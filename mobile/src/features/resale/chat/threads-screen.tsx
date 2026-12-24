/**
 * Danh sách chat đồ cũ (spec mục 6.8, 11): tên người kia, máy, dòng cuối, giờ, số chưa đọc.
 */
import type { ResaleThread } from '@homecare/shared';
import { router } from 'expo-router';
import { MessageCircle, WashingMachine } from 'lucide-react-native';
import { FlatList, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AuthImage } from '@/components/AuthImage';
import {
  BookingButton,
  BookingLoading,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import { listingPhotoSource } from '../resale-api';
import { ChatHeader } from './chat-screen';
import { previewText } from './chat-state';
import { useResaleThreads } from './use-threads';

export default function ThreadsScreen() {
  const list = useResaleThreads();

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <ChatHeader
        title="Chat đồ cũ"
        back={() => (router.canGoBack() ? router.back() : router.replace('/customer/resale'))}
      />
      <FlatList
        className="flex-1"
        contentContainerClassName="gap-4 p-4"
        data={list.threads}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <ThreadCard thread={item} />}
        refreshing={list.refreshing}
        onRefresh={list.refresh}
        ListHeaderComponent={
          list.error ? (
            <View className="gap-2">
              <BookingNotice message={list.error} error />
              <BookingButton label="Thử lại" variant="secondary" onPress={list.refresh} />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          list.status === 'loading' ? (
            <BookingLoading label="Đang tải danh sách chat…" />
          ) : list.status === 'error' ? undefined : (
            <BookingPanel title="Chưa có cuộc trò chuyện" icon={MessageCircle}>
              <Text className="text-sm text-slate-500">
                Mở một tin đồ cũ và nhắn người bán để bắt đầu.
              </Text>
              <BookingButton
                label="Xem đồ cũ"
                onPress={() => router.dismissTo('/customer/resale')}
              />
            </BookingPanel>
          )
        }
        ListFooterComponent={
          list.hasMore ? (
            <BookingButton label="Xem thêm" variant="secondary" onPress={list.loadMore} />
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

// Hôm nay ghi giờ, ngày khác ghi ngày.
function timeLabel(value: string) {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('vi-VN');
}

function ThreadCard({ thread }: { thread: ResaleThread }) {
  const { listing, lastMessage, unreadCount } = thread;
  const name = listing.brand + ' ' + listing.model;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        'Chat với ' +
        thread.otherName +
        ' về ' +
        name +
        (unreadCount ? ', ' + unreadCount + ' tin chưa đọc' : '')
      }
      onPress={() =>
        router.push({ pathname: '/customer/resale/chat/[id]', params: { id: thread.id } })
      }
      className="flex-row items-center gap-3 rounded-3xl border border-slate-200 bg-white p-4"
    >
      {listing.photo ? (
        <AuthImage
          source={listingPhotoSource(listing.id, listing.photo)}
          className="h-14 w-14 rounded-2xl bg-slate-100"
        />
      ) : (
        <View className="h-14 w-14 items-center justify-center rounded-2xl bg-slate-100">
          <WashingMachine size={22} color="#334155" />
        </View>
      )}
      <View className="flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={1} className="flex-1 text-sm font-bold text-slate-950">
            {thread.otherName}
          </Text>
          {lastMessage && (
            <Text className="text-xs text-slate-500">{timeLabel(lastMessage.createdAt)}</Text>
          )}
        </View>
        <Text numberOfLines={1} className="text-xs text-slate-500">
          {name}
        </Text>
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={1} className="flex-1 text-sm text-slate-700">
            {previewText(thread)}
          </Text>
          {unreadCount > 0 && (
            <View className="min-w-6 items-center rounded-full bg-indigo-600 px-2 py-0.5">
              <Text className="text-xs font-bold text-white">{unreadCount}</Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}
