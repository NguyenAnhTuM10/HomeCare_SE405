/**
 * Trang chủ khách (docs/specs/customer-home-overview.md). HomeCare là cộng đồng chăm sóc nhà cửa, nên trang này đi theo
 * thứ tự: việc đang chờ của nhà mình, lối tắt, video và mẹo của mọi người, món trên Chợ, thợ gợi ý, máy trong nhà.
 * Mỗi khối tự tải; khối nào lỗi thì ẩn khối đó, không chặn cả trang.
 */
import type { RecommendationResponse, CustomerHomeOverview } from '@homecare/shared';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import {
  Headset,
  MessageCircle,
  Recycle,
  Refrigerator,
  ShoppingBag,
  SprayCan,
  SquarePen,
  Tag,
  Wrench,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/auth/auth-context';
import { listCommunity } from '@/features/community/community-api';
import { listMarket } from '@/features/market/market-api';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { listPurchases } from '@/features/orders/orders-api';
import { useLoad } from '@/features/social/use-load';
import { useDirectThreads } from '@/features/social/use-threads';
import { api } from '@/lib/api-client';
import {
  Button,
  Card,
  ErrorState,
  Icon,
  IconButton,
  Mascot,
  MaxContentWidth,
  Radius,
  Row,
  Skeleton,
  Spacing,
  T,
  useTheme,
} from '@/ui';
import { greeting, todayItems } from './home-logic';
import {
  DeviceRow,
  ItemStrip,
  Section,
  ServiceCard,
  Shortcuts,
  TipRow,
  TodayCard,
  VideoStrip,
  type Shortcut,
} from './home-parts';

const shortcuts: Shortcut[] = [
  { icon: SprayCan, label: 'Vệ sinh nhà', href: '/customer/cleaning' },
  { icon: Wrench, label: 'Sửa chữa', href: '/customer/repair' },
  { icon: ShoppingBag, label: 'Mua đồ mới', href: '/customer/market?condition=NEW' },
  { icon: Recycle, label: 'Đồ cũ', href: '/customer/market?condition=USED' },
  { icon: SquarePen, label: 'Đăng bài', href: '/customer/community/new' },
  { icon: Tag, label: 'Bán đồ', href: '/customer/market/selling' },
  { icon: Refrigerator, label: 'Thiết bị', href: '/devices' },
  { icon: Headset, label: 'Hỏi trợ lý', href: '/customer/assistant' },
];

type Coords = { lat: number; lng: number };

export default function CustomerHomeScreen() {
  const theme = useTheme();
  const { user } = useAuth();
  const { unread } = useDirectThreads();
  const [coords, setCoords] = useState<Coords>();
  const place = useSilentLocation(setCoords);

  const overview = useLoad('home', (signal) =>
    api<CustomerHomeOverview>('/home/overview', { signal }),
  );
  const purchases = useLoad('home-orders', listPurchases);
  const videos = useLoad('home-videos', (signal) =>
    listCommunity({ kind: 'VIDEO', feed: 'ALL' }, undefined, signal),
  );
  const tips = useLoad('home-tips', (signal) =>
    listCommunity({ kind: 'POST', feed: 'ALL' }, undefined, signal),
  );
  const market = useLoad('home-market', () => listMarket('?limit=8'));
  const services = useLoad(`home-services:${coords?.lat},${coords?.lng}`, (signal) =>
    api<RecommendationResponse>(
      '/recommendations?limit=2' + (coords ? `&lat=${coords.lat}&lng=${coords.lng}` : ''),
      { signal },
    ),
  );
  const blocks = [overview, purchases, videos, tips, market, services];
  const refresh = () => blocks.forEach((block) => block.reload());

  const name = user?.fullName?.trim().split(/\s+/).at(-1) ?? 'bạn';
  const today = todayItems(overview.data, purchases.data);
  const weather = services.data?.weather;
  const allFailed = blocks.every((block) => block.error && !block.data);
  const onSale = market.data?.items.filter((card) => !card.isMine);

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} />}
      >
        <Row>
          <View style={styles.flex}>
            <T kind="heading" accessibilityRole="header">
              {greeting(name)}
            </T>
            <T kind="small" color="textSecondary">
              {weather
                ? `${weather.description}, ${Math.round(weather.temperatureC)}°C. Hôm nay mình chăm nhà nhé.`
                : 'Hôm nay mình chăm nhà nhé.'}
            </T>
          </View>
          <IconButton
            icon={MessageCircle}
            label="Hộp thư"
            badge={unread}
            onPress={() => router.push('/customer/community/inbox')}
          />
          <NotificationBell soft />
        </Row>

        {allFailed ? <ErrorState error={overview.error} onRetry={refresh} /> : null}

        {overview.data || purchases.data ? (
          today.length ? (
            <TodayCard items={today} />
          ) : (
            <Card tone="primarySoft">
              <Row>
                <Mascot mood="happy" size={56} />
                <View style={styles.flex}>
                  <T kind="bodyBold">Nhà mình đang yên ổn</T>
                  <T kind="small" color="textSecondary">
                    Không có lịch hay đơn nào chờ bạn. Xem mọi người chăm nhà thế nào nhé.
                  </T>
                </View>
              </Row>
            </Card>
          )
        ) : allFailed ? null : (
          <Skeleton height={104} />
        )}

        <Shortcuts items={shortcuts} />

        {!videos.error && videos.data?.items.length !== 0 ? (
          <Section
            title="Mọi người đang chăm nhà"
            action="Xem tất cả"
            onAction={() => router.push('/customer/community')}
          >
            <VideoStrip posts={videos.data?.items.slice(0, 8)} />
          </Section>
        ) : null}

        {!market.error && onSale?.length !== 0 ? (
          <Section
            title="Đồ cho ngôi nhà"
            action="Vào Chợ"
            onAction={() => router.push('/customer/market')}
          >
            <ItemStrip cards={onSale} />
          </Section>
        ) : null}

        {tips.data?.items.length ? (
          <Section title="Mẹo từ cộng đồng">
            <Card>
              {tips.data.items.slice(0, 3).map((post) => (
                <TipRow key={post.id} post={post} />
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/customer/community/new')}
                style={[styles.compose, { backgroundColor: theme.backgroundElement }]}
              >
                <Icon icon={SquarePen} size="sm" color="primary" />
                <T color="textSecondary" style={styles.flex}>
                  Nhà bạn hôm nay có gì mới?
                </T>
              </Pressable>
            </Card>
          </Section>
        ) : null}

        {services.data?.items.length ? (
          <Section
            title="Nên làm cho nhà bạn"
            action="Đặt lịch"
            onAction={() => router.push('/customer/booking')}
          >
            {services.data.items.map((item) => (
              <ServiceCard key={item.service.id} item={item} />
            ))}
            {!services.data.location.used ? (
              <Button
                label="Gợi ý theo nơi tôi ở"
                variant="ghost"
                loading={place.busy}
                onPress={() => void place.ask()}
              />
            ) : null}
            {place.notice ? (
              <T kind="small" color="textSecondary" accessibilityLiveRegion="polite">
                {place.notice}
              </T>
            ) : null}
          </Section>
        ) : null}

        {overview.data ? (
          <Section
            title="Máy trong nhà"
            action={overview.data.devices.length ? 'Xem tất cả' : undefined}
            onAction={() => router.push('/devices')}
          >
            <Card>
              {overview.data.devices.length ? (
                overview.data.devices.map((device) => <DeviceRow key={device.id} device={device} />)
              ) : (
                <>
                  <T color="textSecondary">
                    Thêm máy giặt, tủ lạnh, máy lạnh để được nhắc bảo trì đúng lúc.
                  </T>
                  <Button
                    label="Thêm máy đầu tiên"
                    variant="secondary"
                    onPress={() => router.push('/devices')}
                  />
                </>
              )}
            </Card>
          </Section>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Đã cho phép vị trí từ trước thì dùng luôn; chưa thì chỉ hỏi khi khách bấm nút. */
function useSilentLocation(found: (coords: Coords) => void) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    void Location.getForegroundPermissionsAsync()
      .then(async ({ status }) => {
        if (status !== 'granted') return;
        const here = await locate();
        if (active) found(here);
      })
      // Không lấy được vị trí thì vẫn có gợi ý, chỉ thiếu thời tiết và khu vực.
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [found]);

  async function ask() {
    setBusy(true);
    setNotice('');
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') found(await locate());
      else setNotice('Bạn chưa cho dùng vị trí. Gợi ý vẫn dựa trên máy và lịch đã đặt.');
    } catch {
      setNotice('Chưa lấy được vị trí. Bạn thử lại sau nhé.');
    } finally {
      setBusy(false);
    }
  }
  return { busy, notice, ask };
}

async function locate(): Promise<Coords> {
  const { coords } = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  });
  return { lat: coords.latitude, lng: coords.longitude };
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  body: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    paddingBottom: Spacing.five,
    gap: Spacing.four,
  },
  compose: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 48,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
  },
});
