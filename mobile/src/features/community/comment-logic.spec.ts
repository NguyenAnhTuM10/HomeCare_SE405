import type { CommunityComment } from '@homecare/shared';
import { commentThreads, withoutComment } from './comment-logic';

const comment = (id: string, parentId: string | null = null) =>
  ({ id, parentId }) as CommunityComment;

describe('bình luận cộng đồng', () => {
  const items = [
    comment('a'),
    comment('b'),
    comment('a1', 'a'),
    comment('b1', 'b'),
    comment('a2', 'a'),
  ];

  it('xếp câu trả lời dưới đúng bình luận gốc, giữ thứ tự thời gian', () => {
    const threads = commentThreads(items).map(({ root, replies }) => [
      root.id,
      ...replies.map(({ id }) => id),
    ]);
    expect(threads).toEqual([
      ['a', 'a1', 'a2'],
      ['b', 'b1'],
    ]);
    expect(commentThreads([comment('x', 'đã-xóa')])).toEqual([]);
  });

  it('xóa gốc thì mất cả nhánh, xóa câu trả lời thì chỉ mất câu đó', () => {
    expect(withoutComment(items, 'a').map(({ id }) => id)).toEqual(['b', 'b1']);
    expect(withoutComment(items, 'a1').map(({ id }) => id)).toEqual(['a', 'b', 'b1', 'a2']);
  });
});
