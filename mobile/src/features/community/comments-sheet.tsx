/** Bình luận trong sheet: video phía sau vẫn phát. Ô nhập ở trên cùng để bàn phím không che. */
import { COMMUNITY_COMMENT_MAX } from '@homecare/shared';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Field, Sheet, sound, Spacing, T } from '@/ui';
import { Avatar } from '@/features/social/avatar';
import { commentOnCommunityPost, communityError, listCommunityComments } from './community-api';
import { relativeTime } from './community-ui';
import { useCommunityPage } from './use-community-page';

export function CommentsSheet({
  postId,
  onClose,
  onAdded,
}: {
  postId: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const load = useCallback(
    (cursor: string | undefined, signal: AbortSignal) =>
      listCommunityComments(postId, cursor, signal),
    [postId],
  );
  const comments = useCommunityPage(postId, load);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);

  async function send() {
    if (locked.current || !body.trim()) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const created = await commentOnCommunityPost(postId, body.trim());
      sound('send');
      setBody('');
      comments.changeItems((items) => [...items, created]);
      onAdded();
    } catch (cause) {
      setError(communityError(cause));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <Sheet open title="Bình luận" onClose={onClose}>
      <Field
        label="Bình luận của bạn"
        value={body}
        onChangeText={setBody}
        maxLength={COMMUNITY_COMMENT_MAX}
        multiline
        error={error}
      />
      <Button
        label="Gửi bình luận"
        loading={busy}
        disabled={!body.trim()}
        onPress={() => void send()}
      />
      {comments.items.map((comment) => (
        <View key={comment.id} style={styles.row}>
          <Avatar name={comment.author.name} path={comment.author.avatarPath} size={36} />
          <View style={styles.text}>
            <T kind="small" color="textSecondary">
              {comment.author.name} · {relativeTime(comment.createdAt)}
            </T>
            <T>{comment.body}</T>
          </View>
        </View>
      ))}
      {comments.loading ? (
        <T color="textSecondary">Đang tải bình luận…</T>
      ) : comments.error ? (
        <>
          <T color="warning">{comments.error}</T>
          <Button variant="ghost" label="Thử lại" onPress={comments.retry} />
        </>
      ) : comments.items.length === 0 ? (
        <T color="textSecondary">Chưa có bình luận. Bạn mở lời trước đi.</T>
      ) : comments.hasMore ? (
        <Button variant="ghost" label="Xem thêm bình luận" onPress={comments.more} />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: Spacing.two },
  text: { flex: 1 },
});
