/** Ca biên của quan hệ và tên công khai. */
import { publicName, relationOf } from './people-policy';

describe('people policy', () => {
  it.each([
    [true, true, true, 'SELF'],
    [false, false, false, 'NONE'],
    [false, true, false, 'FOLLOWING'],
    [false, false, true, 'FOLLOWS_ME'],
    [false, true, true, 'FRIENDS'],
  ] as const)('maps directed edges', (self, out, incoming, expected) => {
    expect(relationOf(self, out, incoming)).toBe(expected);
  });

  it('keeps private contact details out of public names', () => {
    expect(publicName('Nguyễn Văn Khang khang@example.test 0912 345 678', false)).toBe('Khang N.');
  });
});
