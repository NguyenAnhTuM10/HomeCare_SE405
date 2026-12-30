/** Báo cho người viết biết nội dung của họ chưa hiện với mọi người và vì sao (spec cộng đồng mục 5). */
import type { ModerationState } from '@homecare/shared';
import { T } from '@/ui';

export function ModerationNotice({
  what,
  state,
  note,
}: {
  what: 'Bài này' | 'Bình luận này';
  state: ModerationState;
  note: string | null;
}) {
  if (state === 'VISIBLE') return null;
  return (
    <T kind="small" color="warning">
      {state === 'PENDING'
        ? `${what} đang chờ duyệt, tạm thời chỉ mình bạn thấy.`
        : `${what} đã bị ẩn, chỉ mình bạn còn thấy.`}
      {note ? ` Lý do: ${note}` : ''}
    </T>
  );
}
