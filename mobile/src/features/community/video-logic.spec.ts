import { isDoubleTap, shouldMountPlayer, videoProblem } from './video-logic';

describe('luật video', () => {
  it('giữ tối đa 3 trình phát quanh video đang xem', () => {
    const mounted = [0, 1, 2, 3, 4, 5].filter((i) => shouldMountPlayer(i, 3));
    expect(mounted).toEqual([2, 3, 4]);
  });
  it('chặn video quá 60 giây hoặc quá 30 MB, nhận video đúng giới hạn', () => {
    expect(videoProblem(60, 30 * 1024 * 1024)).toBeNull();
    expect(videoProblem(61, 1)).toMatch('60 giây');
    expect(videoProblem(10, 30 * 1024 * 1024 + 1)).toMatch('30 MB');
    expect(videoProblem(null, null)).toBeNull();
  });
  it('nhận chạm đúp dưới 300ms', () => {
    expect(isDoubleTap(1000, 1200)).toBe(true);
    expect(isDoubleTap(1000, 1400)).toBe(false);
  });
});
