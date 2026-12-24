/**
 * Chi tiết bài và bình luận (spec cộng đồng §2–3): thẻ bài, đặt dịch vụ (chỉ khách), xóa bài của mình,
 * báo cáo bài người khác, ô bình luận ở chân màn.
 */
import { COMMUNITY_COMMENT_MAX } from '@homecare/shared';
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Button,
  Card,
  ErrorState,
  Field,
  LoadingState,
  Screen,
  ScreenHeader,
  sound,
  Spacing,
  T,
  useGoBack,
} from '@/ui';
import { Avatar } from '@/features/social/avatar';
import { ApiError } from '@/lib/api-client';
import type { CommunityBase } from './base';
import {
  commentOnCommunityPost,
  communityError,
  deleteCommunityComment,
  deleteCommunityPost,
  listCommunityComments,
} from './community-api';
import { relativeTime } from './community-ui';
import { ConfirmCommunityDelete } from './confirm-delete';
import { CommunityPostCard } from './post-card';
import { ReportCommunityForm } from './report-form';
import { useCommunityPage } from './use-community-page';
import { useCommunityPost } from './use-community-post';

export function CommunityPostScreen({ base, id }: { base: CommunityBase; id: string }) {
  const { post: shown, setPost, error: loadError, reload } = useCommunityPost(id);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [report, setReport] = useState(false);
  const [notice, setNotice] = useState('');
  const [deleting, setDeleting] = useState<{ commentId?: string }>();
  const locked = useRef(false);
  const back = useGoBack(base);

  const load = useCallback(
    (cursor: string | undefined, signal: AbortSignal) => listCommunityComments(id, cursor, signal),
    [id],
  );
  const comments = useCommunityPage(id, load, !!shown);

  function adjustCount(by: number) {
    setPost((old) =>
      old?.id === id ? { ...old, commentCount: Math.max(0, old.commentCount + by) } : old,
    );
  }

  async function run(label: string, work: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(label);
    setError('');
    try {
      await work();
    } catch (cause) {
      setError(communityError(cause));
      // Bài vừa bị ẩn hoặc xóa: tải lại để màn chuyển sang trạng thái không còn bài.
      if (cause instanceof ApiError && cause.code === 'NOT_FOUND') reload();
    } finally {
      locked.current = false;
      setBusy('');
    }
  }

  function send() {
    if (!body.trim()) return;
    void run('send', async () => {
      const created = await commentOnCommunityPost(id, body.trim());
      sound('send');
      setBody('');
      adjustCount(1);
      // Thêm ngay vào cuối để người gửi luôn thấy bình luận của mình, kể cả khi còn trang chưa tải.
      comments.changeItems((items) => [...items, created]);
    });
  }

  function confirmDelete() {
    if (!deleting) return;
    const { commentId } = deleting;
    setDeleting(undefined);
    void run('delete', async () => {
      if (!commentId) {
        await deleteCommunityPost(id);
        router.dismissTo(base);
        return;
      }
      await deleteCommunityComment(id, commentId);
      adjustCount(-1);
      comments.changeItems((items) => items.filter((item) => item.id !== commentId));
    });
  }

  const booking =
    shown?.serviceDomain && base === '/customer/community'
      ? shown.serviceDomain === 'CLEANING'
        ? '/customer/cleaning'
        : '/customer/repair'
      : undefined;

  return (
    <Screen
      header={<ScreenHeader title="Bài viết" onBack={back} />}
      footer={
        shown && !shown.hidden ? (
          <>
            <Field
              placeholder="Viết bình luận"
              accessibilityLabel="Bình luận của bạn"
              value={body}
              onChangeText={(value) => {
                setBody(value);
                setError('');
              }}
              maxLength={COMMUNITY_COMMENT_MAX}
              multiline
              error={error}
              style={styles.input}
            />
            <Button
              label="Gửi bình luận"
              loading={busy === 'send'}
              disabled={!body.trim()}
              onPress={send}
            />
          </>
        ) : undefined
      }
    >
      {!shown ? (
        loadError ? (
          <ErrorState error={new ApiError(400, 'INTERNAL', loadError)} onRetry={reload} />
        ) : (
          <LoadingState label="Đang tải bài viết" />
        )
      ) : (
        <>
          <CommunityPostCard
            key={shown.id}
            post={shown}
            onLike={(like) =>
              setPost((value) =>
                value?.id === id
                  ? { ...value, likedByMe: like.liked, likeCount: like.likeCount }
                  : value,
              )
            }
          />
          {booking && !shown.hidden && (
            <Button
              variant="secondary"
              label="Đặt dịch vụ này"
              onPress={() => router.push(booking)}
            />
          )}
          {!busy && (
            <Button
              variant={shown.isMine ? 'danger' : 'ghost'}
              label={shown.isMine ? 'Xóa bài viết' : 'Báo cáo bài viết'}
              onPress={shown.isMine ? () => setDeleting({}) : () => setReport(true)}
            />
          )}
          {!!notice && <T color="success">{notice}</T>}
          <T kind="heading" accessibilityRole="header">
            Bình luận
          </T>
          {comments.items.map((comment) => (
            <Card key={comment.id}>
              <View style={styles.row}>
                <Avatar name={comment.author.name} path={comment.author.avatarPath} size={36} />
                <View style={styles.flex}>
                  <T kind="bodyBold">{comment.author.name}</T>
                  <T kind="small" color="textSecondary">
                    {relativeTime(comment.createdAt)}
                  </T>
                </View>
                {!shown.hidden && comment.isMine && !busy && (
                  <Button
                    variant="ghost"
                    label="Xóa"
                    onPress={() => setDeleting({ commentId: comment.id })}
                  />
                )}
              </View>
              <T>{comment.body}</T>
            </Card>
          ))}
          {comments.loading ? (
            <LoadingState label="Đang tải bình luận" rows={1} />
          ) : comments.error ? (
            <>
              <T color="warning">{comments.error}</T>
              <Button variant="secondary" label="Thử lại" onPress={comments.retry} />
            </>
          ) : comments.items.length === 0 ? (
            <T color="textSecondary">Chưa có bình luận. Bạn mở lời trước đi.</T>
          ) : comments.hasMore ? (
            <Button variant="secondary" label="Xem thêm bình luận" onPress={comments.more} />
          ) : null}
          {report && (
            <ReportCommunityForm id={id} close={() => setReport(false)} onResult={setNotice} />
          )}
          {deleting && (
            <ConfirmCommunityDelete
              comment={!!deleting.commentId}
              close={() => setDeleting(undefined)}
              confirm={confirmDelete}
            />
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  input: { minHeight: 52 },
});
