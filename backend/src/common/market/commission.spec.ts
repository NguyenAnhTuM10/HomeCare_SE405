/** Shop hạ hoa hồng: nội dung cũ giữ mức cũ đủ 30 ngày, nội dung mới theo mức mới. */
import { cutKeptUntil, keptCut, promotedPercent } from './commission';

const day = (n: number, ms = 0) => new Date(Date.UTC(2026, 11, 1) + n * 86_400_000 + ms);
const cut = (oldPercent: number, on: number) => ({ oldPercent, cutAt: day(on) });

describe('promoted commission percent', () => {
  it('giữ mức cũ cho nội dung có trước lúc hạ, hết đúng ngày thứ 30', () => {
    const cuts = [cut(15, 10)];
    expect(promotedPercent(2, cuts, day(5), day(10, 1))).toBe(15);
    expect(promotedPercent(2, cuts, day(5), day(40, -1))).toBe(15);
    expect(promotedPercent(2, cuts, day(5), day(40))).toBe(2);
    expect(cutKeptUntil(cuts[0])).toEqual(day(40));
  });

  it('nội dung đăng sau, hoặc đúng lúc hạ, theo mức mới', () => {
    expect(promotedPercent(2, [cut(15, 10)], day(11), day(12))).toBe(2);
    expect(promotedPercent(2, [cut(15, 10)], day(10), day(12))).toBe(2);
  });

  it('hạ về 0 vẫn giữ mức cũ; không hạ lần nào thì theo mức hiện tại', () => {
    expect(promotedPercent(0, [cut(8, 10)], day(5), day(12))).toBe(8);
    expect(promotedPercent(0, [cut(8, 10)], day(11), day(12))).toBe(0);
    expect(promotedPercent(8, [], day(5), day(12))).toBe(8);
  });

  it('tăng lại có hiệu lực ngay, kể cả khi còn mức cũ thấp hơn', () => {
    expect(promotedPercent(18, [cut(15, 10)], day(5), day(12))).toBe(18);
    expect(promotedPercent(12, [cut(15, 10)], day(5), day(12))).toBe(15);
  });

  it('hạ nhiều lần, mỗi lần một hạn riêng', () => {
    const cuts = [cut(15, 0), cut(10, 10)];
    expect(promotedPercent(5, cuts, day(-1), day(20))).toBe(15);
    expect(promotedPercent(5, cuts, day(-1), day(35))).toBe(10);
    expect(promotedPercent(5, cuts, day(-1), day(40))).toBe(5);
    expect(promotedPercent(5, cuts, day(5), day(20))).toBe(10);
  });

  it('nói đúng lần hạ mà nội dung đó được giữ, không lấy lần có trước khi đăng', () => {
    const cuts = [cut(10, 10), cut(15, 0)];
    expect(keptCut(5, cuts, day(-1), day(20))).toEqual(cut(15, 0));
    expect(keptCut(5, cuts, day(5), day(20))).toEqual(cut(10, 10));
    expect(keptCut(5, cuts, day(11), day(20))).toBeNull();
    expect(keptCut(15, cuts, day(-1), day(20))).toBeNull();
  });

  it('hạ cùng một mức hai lần thì tính hạn của lần sau', () => {
    expect(keptCut(5, [cut(15, 0), cut(15, 10)], day(-1), day(20))).toEqual(cut(15, 10));
  });
});
