/**
 * Thẻ bài trong bảng tin và chi tiết (ảnh `bang-tin`): tác giả, theo dõi, tiêu đề, nội dung, ảnh hoặc bìa video, tim,
 * bình luận, chia sẻ. Món gắn kèm chỉ hiện ở bài có gắn; bài chia sẻ bình thường không có gì để mua.
 */
import type { CommunityLike, CommunityPost } from '@homecare/shared';
import { router } from 'expo-router';
import { Heart, MessageCircle, Play, Share2, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AuthImage } from '@/components/AuthImage';
import { Card, Icon, Radius, Spacing, T, useTheme } from '@/ui';
import { Avatar } from '@/features/social/avatar';
import { mediaSource } from '@/lib/media';
import { openItem } from '@/features/social/open-item';
import { compactCount, isFollowing, relationLabel } from '@/features/social/social-logic';
import { useFollow } from '@/features/social/use-follow';
import { communityHref, useCommunityBase } from './base';
import { communityPhotoSource } from './community-api';
import { relativeTime, topicLabels } from './community-ui';
import { postReasonText } from './feed-logic';
import { InlineVideo } from './inline-video';
import { ItemChip, OwnItemTag } from './item-chip';
import { ModerationNotice } from './moderation-notice';
import { ShareSheet } from './share-sheet';
import { useLike } from './use-like';

type Props = {
  post: CommunityPost;
  open?: () => void;
  /** Có thì hiện nút "Không quan tâm". */
  onDismiss?: () => void;
  onLike: (like: CommunityLike) => void;
};

export function CommunityPostCard({ post, open, onDismiss, onLike }: Props) {
  const theme = useTheme();
  const base = useCommunityBase();
  const like = useLike(post, onLike);
  const follow = useFollow(post.author.publicId, post.author.name, post.relation);
  const [sharing, setSharing] = useState(false);
  const item = post.item;
  const reason = postReasonText(post.reason);

  return (
    <Card>
      {(!!reason || onDismiss) && (
        <View style={styles.why}>
          <T kind="small" color="primary" style={styles.flex} numberOfLines={1}>
            {reason}
          </T>
          {onDismiss && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Không quan tâm bài của ${post.author.name}`}
              onPress={onDismiss}
              hitSlop={12}
            >
              <Icon icon={X} size="sm" color="textSecondary" />
            </Pressable>
          )}
        </View>
      )}
      <View style={styles.who}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Xem trang của ${post.author.name}`}
          onPress={() => router.push(communityHref(base, `u/${post.author.publicId}`))}
          style={styles.author}
        >
          <Avatar name={post.author.name} path={post.author.avatarPath} />
          <View style={styles.flex}>
            <T kind="bodyBold" numberOfLines={1}>
              {post.author.name}
            </T>
            <T kind="small" color="textSecondary">
              {relativeTime(post.createdAt)} · {topicLabels[post.topic]}
            </T>
          </View>
        </Pressable>
        {!post.isMine && (
          <Pressable
            accessibilityRole="button"
            onPress={follow.toggle}
            style={[
              styles.follow,
              isFollowing(follow.relation)
                ? { backgroundColor: theme.successSoft, borderColor: 'transparent' }
                : { borderColor: theme.primary },
            ]}
          >
            <T kind="bodyBold" color={isFollowing(follow.relation) ? 'success' : 'primary'}>
              {relationLabel(follow.relation)}
            </T>
          </Pressable>
        )}
      </View>
      {item?.isMine && <OwnItemTag />}
      <ModerationNotice what="Bài này" state={post.moderation} note={post.moderationNote} />
      <Pressable accessibilityRole={open ? 'button' : undefined} disabled={!open} onPress={open}>
        {post.title ? <T kind="heading">{post.title}</T> : null}
        <T numberOfLines={open ? 4 : undefined}>{post.body}</T>
        {post.photos.length > 0 && (
          <View style={styles.photos}>
            {post.photos.map((photoId, index) => (
              <AuthImage
                key={photoId}
                accessibilityLabel={`Ảnh ${index + 1} của bài viết`}
                source={communityPhotoSource(post.id, photoId)}
                style={[
                  styles.photo,
                  { backgroundColor: theme.backgroundElement },
                  post.photos.length === 1 ? styles.wide : styles.half,
                ]}
              />
            ))}
          </View>
        )}
        {post.video && (open || post.video.status !== 'READY') && (
          <View
            style={[
              styles.photo,
              styles.wide,
              styles.poster,
              { backgroundColor: theme.backgroundElement },
            ]}
          >
            {post.video.posterPath && (
              <AuthImage
                source={mediaSource(post.video.posterPath)}
                style={StyleSheet.absoluteFill}
              />
            )}
            {post.video.status === 'READY' ? (
              <View style={[styles.play, { backgroundColor: theme.card }]}>
                <Icon icon={Play} color="primary" label="Video" />
              </View>
            ) : (
              <T color="textSecondary">
                {post.video.status === 'FAILED'
                  ? 'Video xử lý không được'
                  : 'Video đang được xử lý'}
              </T>
            )}
          </View>
        )}
      </Pressable>
      {!open && post.video?.status === 'READY' && <InlineVideo video={post.video} />}
      <View style={styles.actions}>
        <Action
          label={like.liked ? 'Bỏ thích' : 'Thích'}
          text={compactCount(like.likeCount)}
          onPress={() => like.setLiked(!like.liked)}
        >
          <Icon
            icon={Heart}
            color={like.liked ? 'warning' : 'textSecondary'}
            fill={like.liked ? 'warning' : undefined}
          />
        </Action>
        <Action label="Bình luận" text={compactCount(post.commentCount)} onPress={open}>
          <Icon icon={MessageCircle} color="textSecondary" />
        </Action>
        <Action label="Chia sẻ" text="Chia sẻ" onPress={() => setSharing(true)}>
          <Icon icon={Share2} color="textSecondary" />
        </Action>
      </View>
      {item && (
        <ItemChip
          item={item}
          onPress={
            base === '/customer/community'
              ? () => void openItem(item.ref, { type: 'POST', postId: post.id })
              : undefined
          }
        />
      )}
      {/* Bài có hoa hồng phải ghi là quảng cáo; khách không cần biết thêm về giới thiệu. */}
      {post.affiliate && (
        <T kind="small" color="textSecondary">
          Quảng cáo
        </T>
      )}
      {follow.banner}
      {sharing && <ShareSheet post={post} onClose={() => setSharing(false)} />}
    </Card>
  );
}

function Action({
  label,
  text,
  onPress,
  children,
}: {
  label: string;
  text: string;
  onPress?: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${text}`}
      disabled={!onPress}
      onPress={onPress}
      style={styles.action}
    >
      {children}
      <T kind="bodyBold" color="textSecondary">
        {text}
      </T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  why: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  who: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  author: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 48 },
  flex: { flex: 1 },
  follow: {
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1.5,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
  },
  photos: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  photo: { borderRadius: Radius.md, overflow: 'hidden' },
  wide: { width: '100%', aspectRatio: 16 / 10 },
  half: { width: '48%', aspectRatio: 1 },
  poster: { alignItems: 'center', justifyContent: 'center', marginTop: Spacing.two },
  play: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: Spacing.one },
  action: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingRight: Spacing.three,
  },
});
