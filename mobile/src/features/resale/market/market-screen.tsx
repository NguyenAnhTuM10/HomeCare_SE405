/**
 * Trang đồ cũ cho người mua, mở từ Tổng quan (spec mục 4.2 và 11).
 * Chỉ ghép bộ lọc, danh sách và bốn trạng thái; dữ liệu do `useMarketFeed` lo.
 */
import { router } from 'expo-router';
import { ArrowLeft, MessageCircle, PackageOpen } from 'lucide-react-native';
import { useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  BookingButton,
  BookingLoading,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import { useResaleUnread } from '../chat/use-threads';
import { MarketCard } from './market-card';
import { MarketFilterBar } from './market-filters';
import { emptyFilters, marketSearch, type MarketFilters } from './market-state';
import { useMarketFeed } from './use-market-feed';

export default function MarketScreen() {
  const [filters, setFilters] = useState<MarketFilters>(emptyFilters);
  const feed = useMarketFeed(filters);
  const filtered = marketSearch(filters) !== '';
  const unread = useResaleUnread();

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="flex-1 bg-slate-50">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View className="flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quay lại"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/customer/home'))}
            className="h-11 w-11 items-center justify-center rounded-2xl bg-indigo-100"
          >
            <ArrowLeft size={21} color="#4338ca" />
          </Pressable>
          <Text accessibilityRole="header" className="flex-1 text-xl font-bold text-slate-950">
            Đồ cũ
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={unread ? 'Chat, ' + unread + ' tin chưa đọc' : 'Chat'}
            onPress={() => router.push('/customer/resale/chats')}
            className="h-11 w-11 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50"
          >
            <MessageCircle size={20} color="#4338ca" />
            {unread > 0 && (
              <View className="absolute -right-1.5 -top-1.5 min-w-5 items-center rounded-full bg-rose-600 px-1">
                <Text className="text-xs font-bold text-white">{unread > 99 ? '99+' : unread}</Text>
              </View>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tin của tôi"
            onPress={() => router.push('/customer/resale/mine')}
            className="min-h-11 flex-row items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3"
          >
            <PackageOpen size={18} color="#4338ca" />
            <Text className="text-sm font-semibold text-indigo-700">Tin của tôi</Text>
          </Pressable>
        </View>
        <FlatList
          className="flex-1"
          contentContainerClassName="gap-4 p-4"
          keyboardShouldPersistTaps="handled"
          data={feed.items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <MarketCard
              item={item}
              onPress={() =>
                router.push({ pathname: '/customer/resale/item/[id]', params: { id: item.id } })
              }
            />
          )}
          refreshing={feed.refreshing}
          onRefresh={feed.refresh}
          // Đang có lỗi thì chờ người dùng bấm Thử lại, không gọi dồn khi cuộn.
          onEndReached={() => {
            if (!feed.error) feed.loadMore();
          }}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={<MarketFilterBar filters={filters} onChange={setFilters} />}
          ListEmptyComponent={
            feed.status === 'loading' ? (
              <BookingLoading label="Đang tải tin đồ cũ…" />
            ) : feed.status === 'error' ? undefined : (
              <BookingPanel title="Chưa có tin" icon={PackageOpen}>
                <Text className="text-sm text-slate-500">
                  {filtered ? 'Không có tin phù hợp với bộ lọc.' : 'Chưa có máy nào đang bán.'}
                </Text>
                <BookingButton
                  label={filtered ? 'Xóa bộ lọc' : 'Đăng bán máy của bạn'}
                  onPress={() =>
                    filtered ? setFilters(emptyFilters) : router.push('/customer/resale/new')
                  }
                />
              </BookingPanel>
            )
          }
          ListFooterComponent={
            feed.loadingMore ? (
              <BookingLoading label="Đang tải thêm…" />
            ) : feed.error ? (
              <View className="gap-2">
                <BookingNotice message={feed.error.message} error />
                <BookingButton
                  label="Thử lại"
                  variant="secondary"
                  onPress={feed.hasMore ? feed.loadMore : feed.refresh}
                />
              </View>
            ) : undefined
          }
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
