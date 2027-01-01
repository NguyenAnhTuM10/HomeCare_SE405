/**
 * Chi tiết bài và bình luận (spec cộng đồng §2–3): thẻ bài, xóa bài của mình, báo cáo bài người khác,
 * ô bình luận ở chân màn. Bài chỉ là chia sẻ nên không chèn lời mời đặt dịch vụ.
 */
import { useEffect, useRef, useState } from 'react';
import { Button, ErrorState, LoadingState, Screen, ScreenHeader, T, useGoBack } from '@/ui';
import { RelatedStrip } from '@/features/market/related-strip';
import { ApiError } from '@/lib/api-client';
import type { CommunityBase } from './base';
import { CommentComposer, CommentList } from './comments';
import { communityError, deleteCommunityPost, viewCommunityPost } from './community-api';
import { ConfirmCommunityDelete } from './confirm-delete';
import { CommunityPostCard } from './post-card';
import { ReportCommunityForm } from './report-form';
import { useComments } from './use-comments';
import { useCommunityPost } from './use-community-post';
import { openTab } from '@/lib/navigation';

export function CommunityPostScreen({ base, id }: { base: CommunityBase; id: string }) {
  const { post: shown, setPost, error: loadError, reload } = useCommunityPost(id);
  const [error, setError] = useState('');
  const [report, setReport] = useState(false);
  const [notice, setNotice] = useState('');
  const [deleting, setDeleting] = useState<{ commentId?: string }>();
  const locked = useRef(false);
  // Mở đọc bài viết là đã xem, để "Dành cho bạn" nhường chỗ cho bài khác. Video thì tính khi phát đủ 3 giây.
  const read = !!shown && !shown.isMine && !shown.video;
  useEffect(() => {
    if (read) void viewCommunityPost(id).catch(() => undefined);
  }, [read, id]);
  const back = useGoBack(base);
  const comments = useComments(
    id,
    (by) =>
      setPost((old) =>
        old?.id === id ? { ...old, commentCount: Math.max(0, old.commentCount + by) } : old,
      ),
    !!shown,
  );

  async function removePost() {
    if (locked.current) return;
    locked.current = true;
    setError('');
    try {
      await deleteCommunityPost(id);
      openTab(base);
    } catch (cause) {
      setError(communityError(cause));
      // Bài vừa bị ẩn hoặc xóa: tải lại để màn chuyển sang trạng thái không còn bài.
      if (cause instanceof ApiError && cause.code === 'NOT_FOUND') reload();
    } finally {
      locked.current = false;
    }
  }

  return (
    <Screen
      header={<ScreenHeader title="Bài viết" onBack={back} />}
      footer={shown && !shown.hidden ? <CommentComposer comments={comments} /> : undefined}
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
          {/* Kỹ thuật viên không mua ở Chợ nên không mời xem thêm. */}
          {shown.item && base === '/customer/community' && (
            <RelatedStrip title="Xem món khác" item={shown.item.ref} />
          )}
          {!!error && <T color="warning">{error}</T>}
          {!!notice && <T color="success">{notice}</T>}
          <T kind="heading" accessibilityRole="header">
            Bình luận
          </T>
          <CommentList
            comments={comments}
            readOnly={shown.hidden}
            onDelete={(commentId) => setDeleting({ commentId })}
          />
          <Button
            variant={shown.isMine ? 'danger' : 'ghost'}
            label={shown.isMine ? 'Xóa bài viết' : 'Báo cáo bài viết'}
            onPress={shown.isMine ? () => setDeleting({}) : () => setReport(true)}
          />
          {report && (
            <ReportCommunityForm id={id} close={() => setReport(false)} onResult={setNotice} />
          )}
          {deleting && (
            <ConfirmCommunityDelete
              comment={!!deleting.commentId}
              close={() => setDeleting(undefined)}
              confirm={() => {
                const { commentId } = deleting;
                setDeleting(undefined);
                void (commentId ? comments.remove(commentId) : removePost());
              }}
            />
          )}
        </>
      )}
    </Screen>
  );
}
