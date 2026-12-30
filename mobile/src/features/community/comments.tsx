/**
 * Bình luận kiểu mạng xã hội: câu trả lời thụt vào dưới bình luận gốc, chạm "Trả lời" để nói với đúng người,
 * và gắn được một món đang bán trên Chợ để chỉ cho nhau chỗ mua. Bình luận không tính hoa hồng.
 */
import { COMMUNITY_COMMENT_MAX, type CommunityComment } from '@homecare/shared';
import { router } from 'expo-router';
import { Send, Tag, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Avatar } from '@/features/social/avatar';
import { openItem } from '@/features/social/open-item';
import { Button, Fonts, Icon, IconButton, LoadingState, Radius, Spacing, T, useTheme } from '@/ui';
import { communityHref, useCommunityBase } from './base';
import { commentThreads } from './comment-logic';
import { relativeTime } from './community-ui';
import { ItemChip } from './item-chip';
import { ItemPicker, PickedRow } from './item-picker';
import { ModerationNotice } from './moderation-notice';
import { ReportCommunityForm } from './report-form';
import type { Comments } from './use-comments';

export function CommentList({
  comments,
  readOnly = false,
  onDelete,
  onLeave,
}: {
  comments: Comments;
  readOnly?: boolean;
  onDelete?: (id: string) => void;
  /** Sheet phải đóng trước khi sang màn khác. */
  onLeave?: () => void;
}) {
  const { page, postId } = comments;
  const [reporting, setReporting] = useState<string>();
  const [notice, setNotice] = useState('');
  const row = (comment: CommunityComment, reply = false) => (
    <CommentRow
      key={comment.id}
      comment={comment}
      reply={reply}
      onReply={
        readOnly || comment.moderation !== 'VISIBLE'
          ? undefined
          : () => comments.setReplyTo(comment)
      }
      onReport={readOnly || comment.isMine ? undefined : () => setReporting(comment.id)}
      onDelete={onDelete && comment.isMine && !readOnly ? () => onDelete(comment.id) : undefined}
      onLeave={onLeave}
    />
  );
  return (
    <View style={styles.list}>
      {!!notice && (
        <T kind="small" color="success" accessibilityLiveRegion="polite">
          {notice}
        </T>
      )}
      {commentThreads(page.items).map(({ root, replies }) => (
        <View key={root.id} style={styles.thread}>
          {row(root)}
          {replies.map((reply) => row(reply, true))}
        </View>
      ))}
      {page.loading ? (
        <LoadingState label="Đang tải bình luận" rows={1} />
      ) : page.error ? (
        <>
          <T color="warning">{page.error}</T>
          <Button variant="secondary" label="Thử lại" onPress={page.retry} />
        </>
      ) : page.items.length === 0 ? (
        <T color="textSecondary">Chưa có bình luận. Bạn mở lời trước đi.</T>
      ) : page.hasMore ? (
        <Button variant="ghost" label="Xem thêm bình luận" onPress={page.more} />
      ) : null}
      {reporting && (
        <ReportCommunityForm
          id={postId}
          commentId={reporting}
          close={() => setReporting(undefined)}
          onResult={setNotice}
        />
      )}
    </View>
  );
}

function CommentRow({
  comment,
  reply,
  onReply,
  onReport,
  onDelete,
  onLeave,
}: {
  comment: CommunityComment;
  reply: boolean;
  onReply?: () => void;
  onReport?: () => void;
  onDelete?: () => void;
  onLeave?: () => void;
}) {
  const base = useCommunityBase();
  const { author, item } = comment;
  const leave = (go: () => void) => () => {
    onLeave?.();
    go();
  };
  const openAuthor = leave(() => router.push(communityHref(base, `u/${author.publicId}`)));
  return (
    <View style={[styles.row, reply && styles.reply]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Xem trang của ${author.name}`}
        onPress={openAuthor}
        hitSlop={6}
      >
        <Avatar name={author.name} path={author.avatarPath} size={reply ? 30 : 38} />
      </Pressable>
      <View style={styles.text}>
        <T kind="small" color="textSecondary" numberOfLines={1}>
          {author.name}
          {author.isTechnician ? ' · Kỹ thuật viên' : ''}
        </T>
        {!!comment.body && (
          <T>
            {comment.replyToName ? (
              <T kind="bodyBold" color="primary">
                {comment.replyToName}{' '}
              </T>
            ) : null}
            {comment.body}
          </T>
        )}
        {item && (
          <ItemChip
            item={item}
            onPress={
              base === '/customer/community' ? leave(() => void openItem(item.ref)) : undefined
            }
          />
        )}
        <ModerationNotice
          what="Bình luận này"
          state={comment.moderation}
          note={comment.moderationNote}
        />
        <View style={styles.actions}>
          <T kind="small" color="textSecondary">
            {relativeTime(comment.createdAt)}
          </T>
          {onReply && <TextAction label="Trả lời" name={author.name} onPress={onReply} />}
          {onReport && (
            <TextAction label="Báo cáo" name={`bình luận của ${author.name}`} onPress={onReport} />
          )}
          {onDelete && <TextAction label="Xóa" name="bình luận của bạn" onPress={onDelete} />}
        </View>
      </View>
    </View>
  );
}

function TextAction({
  label,
  name,
  onPress,
}: {
  label: string;
  name: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${name}`}
      onPress={onPress}
      hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
    >
      <T kind="bodyBold" color="primary" style={styles.strong}>
        {label}
      </T>
    </Pressable>
  );
}

export function CommentComposer({ comments }: { comments: Comments }) {
  const theme = useTheme();
  const [picking, setPicking] = useState(false);
  const { body, item, replyTo, busy } = comments;
  const ready = !busy && (!!body.trim() || !!item);
  return (
    <View style={styles.composer}>
      {replyTo && (
        <View style={styles.replying}>
          <T kind="small" color="textSecondary" numberOfLines={1} style={styles.flex}>
            Đang trả lời {replyTo.author.name}
          </T>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Thôi trả lời"
            onPress={() => comments.setReplyTo(undefined)}
            hitSlop={14}
          >
            <Icon icon={X} size="sm" color="textSecondary" />
          </Pressable>
        </View>
      )}
      {item && (
        <View style={styles.replying}>
          <View style={styles.flex}>
            <PickedRow item={item} />
          </View>
          <IconButton icon={X} label="Bỏ món" onPress={() => comments.setItem(undefined)} />
        </View>
      )}
      <View style={styles.inputRow}>
        <TextInput
          accessibilityLabel="Bình luận của bạn"
          placeholder={replyTo ? `Trả lời ${replyTo.author.name}` : 'Viết bình luận'}
          placeholderTextColor={theme.textSecondary}
          value={body}
          onChangeText={comments.setBody}
          maxLength={COMMUNITY_COMMENT_MAX}
          multiline
          style={[
            styles.input,
            { color: theme.text, backgroundColor: theme.card, borderColor: theme.border },
          ]}
        />
        <IconButton icon={Tag} label="Gắn món đang bán" onPress={() => setPicking(true)} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Gửi bình luận"
          accessibilityState={{ disabled: !ready, busy }}
          disabled={!ready}
          onPress={() => void comments.send()}
          style={[styles.send, { backgroundColor: theme.primary, opacity: ready ? 1 : 0.4 }]}
        >
          {busy ? (
            <ActivityIndicator color={theme.onPrimary} />
          ) : (
            <Icon icon={Send} color="onPrimary" />
          )}
        </Pressable>
      </View>
      {!!comments.error && (
        <T kind="small" color="warning" accessibilityLiveRegion="polite">
          {comments.error}
        </T>
      )}
      {picking && (
        <ItemPicker
          commission={false}
          onClose={() => setPicking(false)}
          onPick={(next) => {
            comments.setItem(next);
            setPicking(false);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { gap: Spacing.three },
  thread: { gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.two },
  reply: { marginLeft: 46 },
  text: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', gap: Spacing.three, paddingTop: 2 },
  strong: { fontSize: 14, lineHeight: 20 },
  composer: { gap: Spacing.two },
  replying: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.one },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 120,
    borderWidth: 1.5,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.three,
    paddingVertical: 11,
    fontFamily: Fonts.body,
    fontSize: 16,
  },
  send: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
