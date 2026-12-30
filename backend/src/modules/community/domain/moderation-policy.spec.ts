/** Luật kiểm duyệt: trạng thái suy ra từ hai cột, ngưỡng báo cáo và dấu hiệu từ lịch sử. */
import { moderationState, shouldHold, withHistory } from './moderation-policy';

const at = new Date();
const open = { hiddenAt: null, hiddenBy: null, reviewedAt: null };

describe('moderation policy', () => {
  it('phân biệt đang hiện, chờ duyệt và admin đã ẩn', () => {
    expect(moderationState(open)).toBe('VISIBLE');
    expect(moderationState({ hiddenAt: at, hiddenBy: null })).toBe('PENDING');
    expect(moderationState({ hiddenAt: at, hiddenBy: 'admin' })).toBe('HIDDEN');
  });

  it('chỉ tự ẩn khi đủ ba báo cáo và admin chưa từng duyệt', () => {
    expect(shouldHold(open, 2)).toBe(false);
    expect(shouldHold(open, 3)).toBe(true);
    expect(shouldHold({ ...open, reviewedAt: at }, 9)).toBe(false);
  });

  it('thêm dấu hiệu lặp lại và tái phạm, bỏ qua câu ngắn lặp lại', () => {
    const calm = { strikes: 0, sameBody: 0, bodyLength: 80 };
    expect(withHistory([], calm)).toEqual([]);
    expect(withHistory([], { ...calm, sameBody: 2 })).toEqual(['SPAM']);
    expect(withHistory([], { ...calm, sameBody: 9, bodyLength: 10 })).toEqual([]);
    expect(withHistory(['LINK'], { ...calm, strikes: 3 })).toEqual(['LINK', 'REPEAT_OFFENDER']);
  });
});
