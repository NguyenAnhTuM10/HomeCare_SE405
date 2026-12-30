/** Luật thuần của việc báo bài mới: khi nào bài đang hiện với mọi người và giới hạn chống dồn dập. */

/** Một tác giả báo cho cùng một người tối đa bấy nhiêu bài trong một cửa sổ. */
export const NOTICES_PER_AUTHOR = 3;
export const NOTICE_WINDOW_MS = 86_400_000;
export const EXCERPT_LENGTH = 80;

/** Cùng điều kiện với bảng tin của người khác: chưa xóa, không bị ẩn hay giữ, video (nếu có) đã xong. */
export function isPublic(post: {
  hiddenAt: Date | null;
  deletedAt: Date | null;
  video: { status: string } | null;
}): boolean {
  return !post.hiddenAt && !post.deletedAt && (!post.video || post.video.status === 'READY');
}
