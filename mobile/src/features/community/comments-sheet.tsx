/** Bình luận trong sheet: video phía sau vẫn phát. Ô nhập ở trên cùng để bàn phím không che. */
import { Sheet } from '@/ui';
import { CommentComposer, CommentList } from './comments';
import { useComments } from './use-comments';

export function CommentsSheet({
  postId,
  onClose,
  onCount,
}: {
  postId: string;
  onClose: () => void;
  onCount: (by: number) => void;
}) {
  const comments = useComments(postId, onCount);
  return (
    <Sheet open title="Bình luận" onClose={onClose}>
      <CommentComposer comments={comments} />
      <CommentList
        comments={comments}
        onDelete={(id) => void comments.remove(id)}
        onLeave={onClose}
      />
    </Sheet>
  );
}
