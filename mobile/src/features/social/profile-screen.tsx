/**
 * Trang cá nhân: bìa, ảnh, số liệu, theo dõi và nhắn tin, ba mục Bài viết và video, Trưng bày, Đang bán
 * (spec market mục 4). Chủ trang thêm, bỏ món ở Trưng bày và sửa trang.
 */
import type { CommunityPost, MarketItemCard, SocialProfile } from '@homecare/shared';
import { router } from 'expo-router';
import { MessageCircle, Package, Pencil, Play, Plus, Store, Wallet, X } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import {
  Button,
  EmptyState,
  ErrorState,
  Icon,
  IconButton,
  LoadingState,
  Radius,
  Screen,
  ScreenHeader,
  softShadow,
  sound,
  Spacing,
  T,
  useGoBack,
  useTheme,
} from '@/ui';
import { communityHref, useCommunityBase } from '@/features/community/base';
import { communityPhotoSource, listCommunity } from '@/features/community/community-api';
import { useCommunityPage } from '@/features/community/use-community-page';
import { Avatar } from './avatar';
import { CreatorProgress } from './creator-progress';
import { mediaSource } from '@/lib/media';
import { openItem } from './open-item';
import {
  getProfile,
  listSelling,
  listShowcase,
  openThread,
  removeShowcase,
  socialError,
} from './social-api';
import { compactCount, isFollowing, money, relationLabel } from './social-logic';
import { useFollow } from './use-follow';
import { useLoad } from '@/lib/query';

type Tab = 'POSTS' | 'SHOWCASE' | 'SELLING';

export function SocialProfileScreen({ publicId }: { publicId: string }) {
  const profile = useLoad('profile:' + publicId, (signal) => getProfile(publicId, signal));
  const base = useCommunityBase();
  const back = useGoBack(base);
  if (!profile.data) {
    return (
      <Screen header={<ScreenHeader title="Trang cá nhân" onBack={back} />}>
        {profile.error ? (
          <ErrorState error={profile.error} onRetry={profile.reload} />
        ) : (
          <LoadingState label="Đang tải trang cá nhân" />
        )}
      </Screen>
    );
  }
  return <Loaded key={publicId} profile={profile.data} back={back} />;
}

function Loaded({ profile, back }: { profile: SocialProfile; back: () => void }) {
  const theme = useTheme();
  const base = useCommunityBase();
  const [tab, setTab] = useState<Tab>('POSTS');
  const [followers, setFollowers] = useState<number>();
  const [error, setError] = useState('');
  const follow = useFollow(profile.publicId, profile.name, profile.relation, (_, count) =>
    setFollowers(count),
  );
  const mine = profile.relation === 'SELF';
  const opening = useRef(false);
  const go = (path: string) => router.push(communityHref(base, path));

  async function message() {
    if (opening.current) return;
    opening.current = true;
    setError('');
    try {
      const thread = await openThread({ publicId: profile.publicId });
      go(`chat/${thread.id}`);
    } catch (cause) {
      setError(socialError(cause));
    } finally {
      opening.current = false;
    }
  }

  const footer = mine ? (
    tab === 'SHOWCASE' && profile.isCreator ? (
      <Button label="Quản lý tiếp thị liên kết" onPress={() => go('affiliate')} />
    ) : (
      <Button label="Đăng bài" icon={Plus} onPress={() => go('new')} />
    )
  ) : isFollowing(follow.relation) ? (
    // Theo dõi rồi thì nhắn được ngay; bên kia chưa theo dõi lại thì tin đi như lời mời.
    <View style={styles.pair}>
      <View style={styles.half}>
        <Button label="Nhắn tin" icon={MessageCircle} onPress={() => void message()} />
      </View>
      <View style={styles.half}>
        <Button
          label={relationLabel(follow.relation)}
          variant="secondary"
          onPress={follow.toggle}
        />
      </View>
    </View>
  ) : (
    <Button label={relationLabel(follow.relation)} onPress={follow.toggle} />
  );

  return (
    <Screen
      header={
        <ScreenHeader
          title="Trang cá nhân"
          onBack={back}
          right={
            mine ? (
              <View style={styles.actions}>
                <IconButton icon={Wallet} label="Ví" onPress={() => go('wallet')} />
                <IconButton icon={Pencil} label="Sửa trang" onPress={() => go('edit')} />
              </View>
            ) : undefined
          }
        />
      }
      footer={footer}
    >
      <View style={[styles.cover, { backgroundColor: theme.marker }]}>
        {profile.coverPath && (
          <AuthImage source={mediaSource(profile.coverPath)} style={StyleSheet.absoluteFill} />
        )}
      </View>
      <View style={styles.head}>
        <View style={[styles.avatar, { borderColor: theme.background }]}>
          <Avatar name={profile.name} path={profile.avatarPath} size={88} />
        </View>
        <View style={styles.numbers}>
          <Number value={profile.postCount} label="bài" />
          <Number
            value={followers ?? profile.followerCount}
            label="người theo dõi"
            onPress={() => go(`people?publicId=${profile.publicId}&kind=followers`)}
          />
          <Number
            value={profile.followingCount}
            label="đang theo dõi"
            onPress={() => go(`people?publicId=${profile.publicId}&kind=following`)}
          />
        </View>
      </View>
      <View>
        <T kind="title">{profile.name}</T>
        <T color="textSecondary">
          {profile.isTechnician ? 'Kỹ thuật viên HomeCare · ' : ''}
          {profile.isCreator ? 'Người làm nội dung · ' : ''}
          {compactCount(profile.likeCount)} lượt tim
        </T>
        {!!profile.bio && <T>{profile.bio}</T>}
      </View>
      {!!error && <T color="warning">{error}</T>}
      <View style={[styles.segment, { backgroundColor: theme.backgroundSelected }]}>
        {(
          [
            ['POSTS', 'Bài và video'],
            ['SHOWCASE', 'Trưng bày'],
            ['SELLING', 'Đang bán'],
          ] as const
        )
          // Trang của khách thường không có Trưng bày; chủ trang vẫn thấy để biết còn thiếu bao nhiêu người theo dõi.
          .filter(([value]) => value !== 'SHOWCASE' || mine || profile.isCreator)
          .map(([value, label]) => (
            <Pressable
              key={value}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === value }}
              onPress={() => setTab(value)}
              style={[styles.segmentItem, tab === value && { backgroundColor: theme.card }]}
            >
              <T kind="bodyBold" color={tab === value ? 'primary' : 'textSecondary'}>
                {label}
              </T>
            </Pressable>
          ))}
      </View>
      {tab === 'POSTS' && <Posts publicId={profile.publicId} />}
      {tab === 'SHOWCASE' &&
        (profile.isCreator ? (
          <Showcase publicId={profile.publicId} mine={mine} />
        ) : (
          <CreatorProgress followerCount={followers ?? profile.followerCount} />
        ))}
      {tab === 'SELLING' && (
        <Selling
          publicId={profile.publicId}
          shopId={base === '/customer/community' ? profile.shopId : null}
        />
      )}
      {follow.banner}
    </Screen>
  );
}

function Number({ value, label, onPress }: { value: number; label: string; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${value} ${label}`}
      disabled={!onPress}
      onPress={onPress}
      style={styles.number}
    >
      <T kind="heading">{compactCount(value)}</T>
      <T kind="small" color="textSecondary">
        {label}
      </T>
    </Pressable>
  );
}

function Posts({ publicId }: { publicId: string }) {
  const theme = useTheme();
  const base = useCommunityBase();
  const load = useCallback(
    (cursor: string | undefined, signal: AbortSignal) =>
      listCommunity({ author: publicId }, cursor, signal),
    [publicId],
  );
  const page = useCommunityPage('author:' + publicId, load);
  return (
    <>
      <View style={styles.grid}>
        {page.items.map((post) => (
          <Pressable
            key={post.id}
            accessibilityRole="button"
            accessibilityLabel={`Mở bài: ${post.body.slice(0, 60)}`}
            onPress={() => router.push({ pathname: `${base}/[id]`, params: { id: post.id } })}
            style={[styles.tile, { backgroundColor: theme.primarySoft }]}
          >
            <Cover post={post} />
          </Pressable>
        ))}
      </View>
      <PageFoot page={page} empty="Chưa có bài viết hay video nào." />
    </>
  );
}

function Cover({ post }: { post: CommunityPost }) {
  const poster = post.video?.posterPath;
  const photo = post.photos[0];
  if (post.video || photo) {
    return (
      <>
        <AuthImage
          source={
            poster ? mediaSource(poster) : photo ? communityPhotoSource(post.id, photo) : undefined
          }
          style={StyleSheet.absoluteFill}
        />
        {post.video && <Icon icon={Play} color="primary" label="Video" />}
      </>
    );
  }
  return (
    <T kind="small" numberOfLines={5} style={styles.tileText}>
      {post.body}
    </T>
  );
}

function Showcase({ publicId, mine }: { publicId: string; mine: boolean }) {
  const load = useCallback(
    (cursor: string | undefined, signal: AbortSignal) => listShowcase(publicId, cursor, signal),
    [publicId],
  );
  const page = useCommunityPage('showcase:' + publicId, load);
  const [error, setError] = useState('');

  async function remove(entryId: string) {
    setError('');
    try {
      await removeShowcase(entryId);
      page.changeItems((items) => items.filter((entry) => entry.id !== entryId));
    } catch (cause) {
      setError(socialError(cause));
    }
  }

  return (
    <>
      {!!error && <T color="warning">{error}</T>}
      <View style={styles.grid}>
        {page.items.map((entry) => (
          <Good
            key={entry.id}
            card={entry.item}
            onPress={() => void openItem(entry.item.ref, { type: 'SHOWCASE', publicId })}
            onRemove={mine ? () => void remove(entry.id) : undefined}
          />
        ))}
      </View>
      <PageFoot
        page={page}
        empty={
          mine ? 'Thêm món bạn thích để giới thiệu và nhận hoa hồng.' : 'Chưa trưng bày món nào.'
        }
      />
    </>
  );
}

function Selling({ publicId, shopId }: { publicId: string; shopId: string | null }) {
  const load = useCallback(
    // Danh sách trang cần khóa `id`; món trên chợ dùng mã của chính nó.
    async (cursor: string | undefined, signal: AbortSignal) => {
      const page = await listSelling(publicId, cursor, signal);
      return { ...page, items: page.items.map((card) => ({ id: card.ref.id, card })) };
    },
    [publicId],
  );
  const page = useCommunityPage('selling:' + publicId, load);
  return (
    <>
      {shopId && (
        <Button
          variant="secondary"
          icon={Store}
          label="Vào gian hàng"
          onPress={() =>
            router.push({ pathname: '/customer/market/shop/[id]', params: { id: shopId } })
          }
        />
      )}
      <View style={styles.grid}>
        {page.items.map(({ id, card }) => (
          <Good key={id} card={card} onPress={() => void openItem(card.ref)} />
        ))}
      </View>
      <PageFoot page={page} empty="Chưa có món đang bán." />
    </>
  );
}

function Good({
  card,
  onPress,
  onRemove,
}: {
  card: MarketItemCard;
  onPress: () => void;
  onRemove?: () => void;
}) {
  const theme = useTheme();
  const gone = card.availability === 'UNAVAILABLE';
  return (
    <View
      style={[
        styles.good,
        {
          backgroundColor: theme.card,
          borderColor: theme.border,
          boxShadow: softShadow(theme.shadow),
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gone ? 'Món không còn bán' : `Xem ${card.title}`}
        disabled={gone}
        onPress={() => {
          sound('tap');
          onPress();
        }}
      >
        <View style={[styles.goodPhoto, { backgroundColor: theme.backgroundElement }]}>
          {card.photoPath ? (
            <AuthImage source={mediaSource(card.photoPath)} style={StyleSheet.absoluteFill} />
          ) : (
            <Icon icon={Package} color="primary" />
          )}
        </View>
        <T kind="bodyBold" numberOfLines={2}>
          {gone ? 'Món này không còn bán' : card.title}
        </T>
        {!gone && card.price !== null && <T kind="heading">{money(card.price)}</T>}
        {!gone && (
          <T kind="small" color="textSecondary">
            Đã bán {compactCount(card.soldCount)}
          </T>
        )}
        {!gone && (
          <T kind="bodyBold" color="primary">
            {card.availability === 'SOLD' ? 'Đã hết' : 'Xem'}
          </T>
        )}
      </Pressable>
      {onRemove && <Button variant="ghost" icon={X} label="Bỏ món" onPress={onRemove} />}
    </View>
  );
}

function PageFoot({
  page,
  empty,
}: {
  page: {
    items: unknown[];
    loading: boolean;
    error: string;
    cause?: unknown;
    hasMore: boolean;
    more: () => void;
    retry: () => void;
  };
  empty: string;
}) {
  if (page.loading) return <LoadingState label="Đang tải" rows={1} />;
  if (page.error) return <ErrorState error={page.cause} onRetry={page.retry} />;
  if (!page.items.length) return <EmptyState title="Chưa có gì ở đây" line={empty} />;
  return page.hasMore ? <Button variant="secondary" label="Xem thêm" onPress={page.more} /> : null;
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: Spacing.two },
  half: { flex: 1 },
  actions: { flexDirection: 'row' },
  cover: { height: 140, borderRadius: Radius.lg, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.two, marginTop: -44 },
  avatar: { borderWidth: 5, borderRadius: 52 },
  numbers: { flex: 1, flexDirection: 'row', justifyContent: 'space-around' },
  number: { alignItems: 'center', minHeight: 48 },
  segment: { flexDirection: 'row', padding: 4, borderRadius: Radius.md },
  segmentItem: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.sm,
  },
  // Dồn trái để hàng cuối thiếu ô không bị hở ở giữa.
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  tile: {
    width: '31%',
    aspectRatio: 3 / 4,
    borderRadius: Radius.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileText: { padding: Spacing.two },
  good: { width: '48.5%', borderRadius: Radius.lg, borderWidth: 1, padding: Spacing.two },
  goodPhoto: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: Radius.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.two,
  },
});
