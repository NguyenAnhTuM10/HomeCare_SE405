/** Các khối của trang chủ: việc hôm nay, ô lối tắt, dải video, dải món, mẹo, gợi ý dịch vụ, máy trong nhà. */
import type {
  CommunityPost,
  HomeOverviewDevice,
  MarketItemCard,
  RecommendationItem,
} from '@homecare/shared';
import { router, type Href } from 'expo-router';
import {
  CalendarClock,
  ChevronRight,
  Heart,
  MapPin,
  PackageCheck,
  Play,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { communityPhotoSource } from '@/features/community/community-api';
import { relativeTime } from '@/features/community/community-ui';
import { ItemTile } from '@/features/market/item-tile';
import { vnd } from '@/features/market/market-logic';
import { Avatar } from '@/features/social/avatar';
import { mediaSource } from '@/features/social/media';
import { compactCount } from '@/features/social/social-logic';
import {
  Button,
  Card,
  feel,
  Icon,
  ProgressBar,
  Radius,
  Row,
  Skeleton,
  softShadow,
  Spacing,
  T,
  useTheme,
} from '@/ui';
import type { TodayItem, TodayKind } from './home-logic';

export function Section({
  title,
  action,
  onAction,
  children,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <Row>
        <T kind="heading" accessibilityRole="header" style={styles.flex}>
          {title}
        </T>
        {action && onAction ? (
          <Pressable accessibilityRole="button" onPress={onAction} style={styles.more}>
            <T kind="bodyBold" color="primary">
              {action}
            </T>
          </Pressable>
        ) : null}
      </Row>
      {children}
    </View>
  );
}

const todayIcons: Record<TodayKind, LucideIcon> = {
  TECHNICIAN: MapPin,
  BOOKING: CalendarClock,
  ORDER: PackageCheck,
  PAY: Wallet,
  DEVICE: Wrench,
};

/** Các việc đang chờ trong một thẻ: việc gấp nhất tô nền và nói rõ bước tiếp theo, chạm dòng nào mở đúng chỗ đó. */
export function TodayCard({ items }: { items: TodayItem[] }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.today,
        {
          backgroundColor: theme.card,
          borderColor: theme.border,
          boxShadow: softShadow(theme.shadow),
        },
      ]}
    >
      {items.map((item, index) => {
        const urgent = index === 0 && item.kind !== 'DEVICE';
        return (
          <Pressable
            key={item.key}
            accessibilityRole="button"
            accessibilityLabel={`${item.title}. ${item.line}. ${item.action}`}
            onPress={() => {
              feel('tap');
              router.push(item.href as Href);
            }}
            style={({ pressed }) => [
              styles.todayRow,
              urgent && { backgroundColor: theme.successSoft },
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <View
              style={[styles.badge, { backgroundColor: urgent ? theme.card : theme.primarySoft }]}
            >
              <Icon icon={todayIcons[item.kind]} color={urgent ? 'success' : 'primary'} />
            </View>
            <View style={styles.flex}>
              <T kind="bodyBold" numberOfLines={1}>
                {item.title}
              </T>
              <T kind="small" color="textSecondary" numberOfLines={1}>
                {item.line}
              </T>
            </View>
            {urgent ? (
              <T kind="bodyBold" color="success">
                {item.action}
              </T>
            ) : (
              <Icon icon={ChevronRight} color="textSecondary" />
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

export type Shortcut = { icon: LucideIcon; label: string; href: Href };

export function Shortcuts({ items }: { items: Shortcut[] }) {
  const theme = useTheme();
  return (
    <View style={styles.shortcuts}>
      {items.map(({ icon, label, href }) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => {
            feel('tap');
            router.push(href);
          }}
          style={({ pressed }) => [styles.shortcut, { opacity: pressed ? 0.7 : 1 }]}
        >
          <View style={[styles.shortcutIcon, { backgroundColor: theme.primarySoft }]}>
            <Icon icon={icon} color="primary" />
          </View>
          <T kind="small" style={styles.center} numberOfLines={2}>
            {label}
          </T>
        </Pressable>
      ))}
    </View>
  );
}

function Strip({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.stripBody}
    >
      {children}
    </ScrollView>
  );
}

const VIDEO = { width: 132, height: 212 };

/** Bìa video dọc; chạm thì mở bảng Video phát từ đúng video đó. */
export function VideoStrip({ posts }: { posts: CommunityPost[] | undefined }) {
  const theme = useTheme();
  return (
    <Strip>
      {posts
        ? posts.map((post) => (
            <Pressable
              key={post.id}
              accessibilityRole="button"
              accessibilityLabel={`Xem video của ${post.author.name}: ${post.body.slice(0, 60)}`}
              onPress={() =>
                router.push({ pathname: '/customer/community', params: { video: post.id } })
              }
              style={[styles.video, VIDEO, { backgroundColor: theme.backgroundSelected }]}
            >
              {post.video?.posterPath ? (
                <AuthImage
                  source={mediaSource(post.video.posterPath)}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
              <View style={[styles.videoInfo, { backgroundColor: theme.card + 'E6' }]}>
                <T kind="small" numberOfLines={1}>
                  {post.author.name}
                </T>
                <Row style={styles.tight}>
                  <Icon icon={Heart} size="sm" color="warning" />
                  <T kind="small" color="textSecondary">
                    {compactCount(post.likeCount)}
                  </T>
                  <View style={styles.flex} />
                  <Icon icon={Play} size="sm" color="primary" />
                </Row>
              </View>
            </Pressable>
          ))
        : [0, 1, 2].map((i) => <Skeleton key={i} {...VIDEO} />)}
    </Strip>
  );
}

export function ItemStrip({ cards }: { cards: MarketItemCard[] | undefined }) {
  return (
    <Strip>
      {cards
        ? cards.map((card) => (
            <View key={card.ref.id} style={styles.item}>
              <ItemTile card={card} />
            </View>
          ))
        : [0, 1, 2].map((i) => <Skeleton key={i} width={168} height={248} />)}
    </Strip>
  );
}

/** Bài viết rút gọn: người đăng, hai dòng đầu và một ảnh nhỏ. */
export function TipRow({ post }: { post: CommunityPost }) {
  const photo = post.photos[0];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Đọc bài của ${post.author.name}: ${post.body.slice(0, 80)}`}
      onPress={() => router.push({ pathname: '/customer/community/[id]', params: { id: post.id } })}
      style={({ pressed }) => [styles.tip, { opacity: pressed ? 0.7 : 1 }]}
    >
      <Avatar name={post.author.name} path={post.author.avatarPath} size={40} />
      <View style={styles.flex}>
        <T kind="small" color="textSecondary" numberOfLines={1}>
          {post.author.name} · {relativeTime(post.createdAt)}
        </T>
        <T numberOfLines={2}>{post.body}</T>
        <T kind="small" color="textSecondary">
          {compactCount(post.likeCount)} tim · {compactCount(post.commentCount)} bình luận
        </T>
      </View>
      {photo ? (
        <AuthImage source={communityPhotoSource(post.id, photo)} style={styles.tipPhoto} />
      ) : null}
    </Pressable>
  );
}

/** Gợi ý dịch vụ: nói lý do trước, giá sau. */
export function ServiceCard({ item }: { item: RecommendationItem }) {
  return (
    <Card>
      <T kind="bodyBold">{item.service.title}</T>
      <T kind="small" color="textSecondary">
        {item.reasons[0]?.text ?? item.service.subtitle}
      </T>
      <Row>
        <T kind="heading" style={styles.flex}>
          Từ {vnd(item.service.basePrice)}
        </T>
        <Button
          label="Đặt thợ"
          variant="secondary"
          onPress={() => router.push('/customer/booking')}
        />
      </Row>
    </Card>
  );
}

export function DeviceRow({ device }: { device: HomeOverviewDevice }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push('/devices')}
      style={styles.device}
    >
      <Row>
        <T kind="bodyBold" style={styles.flex} numberOfLines={1}>
          {device.name}
        </T>
        <T kind="small" color="textSecondary">
          {device.room}
        </T>
      </Row>
      <ProgressBar
        value={device.health / 100}
        tone={device.tone === 'emerald' ? 'success' : 'primary'}
      />
      <T kind="small" color="textSecondary">
        {device.status}
      </T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  section: { gap: Spacing.two },
  more: { minHeight: 48, justifyContent: 'center', paddingLeft: Spacing.two },
  today: { borderWidth: 1, borderRadius: Radius.lg, padding: Spacing.two },
  todayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 64,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.two,
  },
  badge: {
    width: 48,
    height: 48,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: Spacing.three },
  shortcut: { width: '25%', alignItems: 'center', gap: Spacing.one, paddingHorizontal: 2 },
  shortcutIcon: {
    width: 56,
    height: 56,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Dải ngang chạy sát mép màn, trừ lại phần đệm của trang.
  strip: { marginHorizontal: -Spacing.three },
  stripBody: { gap: Spacing.two, paddingHorizontal: Spacing.three, paddingBottom: Spacing.two },
  video: { borderRadius: Radius.md, overflow: 'hidden', justifyContent: 'flex-end' },
  videoInfo: { margin: Spacing.one, borderRadius: Radius.sm, padding: Spacing.two },
  tight: { gap: Spacing.one },
  item: { width: 168 },
  tip: { flexDirection: 'row', gap: Spacing.two, minHeight: 48 },
  tipPhoto: { width: 72, height: 72, borderRadius: Radius.sm },
  device: { gap: Spacing.one, minHeight: 48 },
});
