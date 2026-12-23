// Unit test (domain resale): khóa chống đăng trùng máy, docs/specs/resale.md mục 6.2.
import { serialKeyOf } from './serial-key';

describe('serialKeyOf', () => {
  it('khác hoa thường và khoảng trắng vẫn là một máy', () => {
    expect(serialKeyOf(' lg ', 'ab 12 c')).toBe(serialKeyOf('LG', 'AB12C'));
  });
  it('ranh giới giữa hãng và serial không bị nhập nhằng', () => {
    expect(serialKeyOf('LG', 'AB12C')).toBe('LG AB12C');
    expect(serialKeyOf('LG|AB', '12C')).not.toBe(serialKeyOf('LG', 'AB|12C'));
    expect(serialKeyOf('LGA', 'B12C')).not.toBe(serialKeyOf('LG', 'AB12C'));
  });
});
