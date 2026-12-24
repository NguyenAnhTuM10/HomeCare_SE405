/**
 * Thẻ bài Cộng đồng (spec §1–2): thông tin tác giả, ảnh, lượt thích và bình luận.
 * Cập nhật lượt thích ngay, khôi phục khi lỗi và giữ chung thẻ giữa danh sách và chi tiết.
 */
import type { CommunityLike, CommunityPost } from '@homecare/shared';
import { Heart, MessageCircle } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { BookingButton, BookingNotice } from '@/features/customer/booking/booking-controls';
import { communityError, communityPhotoSource, likeCommunityPost } from './community-api';
import { CommunityAuthor, serviceLabels, topicLabels } from './community-ui';

type Props = { post: CommunityPost; open?: () => void; onLike: (like: CommunityLike) => void };

export function CommunityPostCard({ post, open, onLike }: Props) {
  const [pending, setPending] = useState<CommunityLike>();
  const [error, setError] = useState('');
  const busy = useRef(false);
  const shown = pending ?? { liked: post.likedByMe, likeCount: post.likeCount };

  async function like() {
    if (busy.current || post.hidden) return;
    busy.current = true;
    const liked = !post.likedByMe;
    setPending({ liked, likeCount: Math.max(0, post.likeCount + (liked ? 1 : -1)) });
    setError('');
    try {
      onLike(await likeCommunityPost(post.id, liked));
    } catch (cause) {
      setError(communityError(cause));
    } finally {
      busy.current = false;
      setPending(undefined);
    }
  }

  const content = (
    <View className="gap-3">
      <View className="flex-row">
        <CommunityAuthor {...post.author} createdAt={post.createdAt} />
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Text className="rounded-lg bg-indigo-50 px-2 py-1 text-xs font-semibold text-indigo-800">
          {topicLabels[post.topic]}
        </Text>
        {post.serviceDomain && (
          <Text className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
            {serviceLabels[post.serviceDomain]}
          </Text>
        )}
      </View>
      {post.hidden && (
        <BookingNotice message="Bài này đã bị ẩn, chỉ mình bạn còn thấy. Bạn có thể xóa bài." />
      )}
      <Text className="text-base leading-6 text-slate-900" numberOfLines={open ? 4 : undefined}>
        {post.body}
      </Text>
      {post.photos.length > 0 && (
        <View
          className={
            post.photos.length === 1 ? 'gap-2' : 'flex-row flex-wrap justify-between gap-y-2'
          }
        >
          {post.photos.map((photoId, index) => (
            <AuthImage
              key={photoId}
              accessibilityLabel={`Ảnh ${index + 1} của bài viết`}
              source={communityPhotoSource(post.id, photoId)}
              className={`aspect-video rounded-xl bg-slate-100 ${post.photos.length === 1 ? 'w-full' : 'w-[49%]'}`}
              resizeMode={open ? 'cover' : 'contain'}
            />
          ))}
        </View>
      )}
    </View>
  );

  return (
    <View className="gap-3 rounded-3xl border border-slate-200 bg-white p-4">
      {open ? (
        <Pressable accessibilityRole="button" onPress={open} className="min-h-12 active:opacity-80">
          {content}
        </Pressable>
      ) : (
        content
      )}
      <View className="flex-row flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shown.liked ? 'Bỏ thích' : 'Thích'}
          accessibilityState={{
            selected: shown.liked,
            disabled: post.hidden || !!pending,
            busy: !!pending,
          }}
          disabled={post.hidden || !!pending}
          onPress={() => void like()}
          className="min-h-12 flex-row items-center gap-2 rounded-xl px-3 active:bg-indigo-50"
        >
          {pending ? (
            <ActivityIndicator color="#4338ca" size="small" />
          ) : (
            <Heart
              size={18}
              color={shown.liked ? '#be123c' : '#475569'}
              fill={shown.liked ? '#be123c' : 'none'}
            />
          )}
          <Text className="text-sm font-semibold text-slate-700">{shown.likeCount} lượt thích</Text>
        </Pressable>
        <View className="min-h-12 flex-row items-center gap-2 px-3">
          <MessageCircle size={18} color="#475569" />
          <Text className="text-sm font-semibold text-slate-700">
            {post.commentCount} bình luận
          </Text>
        </View>
      </View>
      {!!error && (
        <View className="gap-2">
          <BookingNotice message={error} error />
          <BookingButton
            variant="secondary"
            label="Thử lại lượt thích"
            onPress={() => void like()}
          />
        </View>
      )}
    </View>
  );
}
