/**
 * Chi tiết bài Cộng đồng và bình luận (spec §2–3).
 * Cùng quyền và thẻ giữa hai vai trò; đặt dịch vụ chỉ có trong nhánh khách.
 */
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  BookingButton,
  BookingLoading,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';
import type { CommunityBase } from './base';
import {
  commentOnCommunityPost,
  communityError,
  deleteCommunityComment,
  deleteCommunityPost,
  listCommunityComments,
} from './community-api';
import {
  CommentComposer,
  CommunityAuthor,
  CommunityFailure,
  CommunityHeader,
  relativeTime,
} from './community-ui';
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
    } finally {
      locked.current = false;
      setBusy('');
    }
  }

  function send() {
    if (!body.trim()) {
      setError('Nhập nội dung bình luận.');
      return;
    }
    void run('Đang gửi bình luận…', async () => {
      await commentOnCommunityPost(id, body.trim());
      setBody('');
      adjustCount(1);
      // Tải lại từ đầu để giữ thứ tự cũ nhất trước, kể cả khi còn các trang chưa tải.
      comments.reload();
    });
  }

  function confirmDelete() {
    if (!deleting) return;
    const { commentId } = deleting;
    setDeleting(undefined);
    const noun = commentId ? 'bình luận' : 'bài viết';
    void run('Đang xóa ' + noun + '…', async () => {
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
    <SafeAreaView className="flex-1 bg-slate-50">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <CommunityHeader title="Bài viết" back={() => router.dismissTo(base)} />
        {!shown ? (
          <View className="p-4">
            {loadError ? (
              <CommunityFailure error={loadError} retry={reload} />
            ) : (
              <BookingLoading label="Đang tải bài viết…" />
            )}
          </View>
        ) : (
          <>
            <FlatList
              data={comments.items}
              keyExtractor={(item) => item.id}
              contentContainerClassName="gap-4 p-4"
              keyboardShouldPersistTaps="handled"
              ListHeaderComponent={
                <View className="gap-3">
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
                    <BookingButton
                      variant="secondary"
                      label="Đặt dịch vụ này"
                      onPress={() => router.push(booking)}
                    />
                  )}
                  {!shown.hidden && !busy && (
                    <BookingButton
                      variant="secondary"
                      label={shown.isMine ? 'Xóa bài viết' : 'Báo cáo bài viết'}
                      onPress={shown.isMine ? () => setDeleting({}) : () => setReport(true)}
                    />
                  )}
                  {!!notice && <BookingNotice message={notice} />}
                  {!!busy && busy !== 'Đang gửi bình luận…' && <BookingLoading label={busy} />}
                  <Text accessibilityRole="header" className="text-lg font-bold text-slate-950">
                    Bình luận
                  </Text>
                </View>
              }
              renderItem={({ item }) => (
                <View className="gap-2 rounded-2xl border border-slate-200 bg-white p-4">
                  <CommunityAuthor {...item.author} />
                  <Text className="text-xs text-slate-600">{relativeTime(item.createdAt)}</Text>
                  <Text className="text-base text-slate-900">{item.body}</Text>
                  {!shown.hidden && item.isMine && !busy && (
                    <BookingButton
                      label="Xóa bình luận"
                      variant="secondary"
                      onPress={() => setDeleting({ commentId: item.id })}
                    />
                  )}
                </View>
              )}
              ListEmptyComponent={
                comments.loading ? (
                  <BookingLoading label="Đang tải bình luận…" />
                ) : comments.error ? undefined : (
                  <Text className="text-sm text-slate-600">
                    {shown.hidden
                      ? 'Chưa có bình luận.'
                      : 'Chưa có bình luận. Hãy bắt đầu cuộc trò chuyện.'}
                  </Text>
                )
              }
              ListFooterComponent={
                comments.error ? (
                  <CommunityFailure error={comments.error} retry={comments.retry} />
                ) : comments.items.length > 0 && comments.loading ? (
                  <BookingLoading label="Đang tải bình luận…" />
                ) : comments.hasMore ? (
                  <BookingButton
                    variant="secondary"
                    label="Xem thêm bình luận"
                    onPress={comments.more}
                  />
                ) : undefined
              }
            />
            {!shown.hidden && (
              <CommentComposer
                body={body}
                error={error}
                busy={busy}
                send={send}
                onChange={(value) => {
                  setBody(value);
                  setError('');
                }}
              />
            )}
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
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
