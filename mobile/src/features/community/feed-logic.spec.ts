import { postReasonText } from './feed-logic';

it('explains personal picks and stays quiet for the rest', () => {
  expect(postReasonText(null)).toBe('');
  expect(postReasonText({ code: 'FRIEND', category: null })).toBe('Bạn bè của bạn');
  expect(postReasonText({ code: 'INTEREST', category: 'KITCHEN' })).toBe('Vì bạn quan tâm đồ bếp');
  expect(postReasonText({ code: 'CART_ITEM', category: 'KITCHEN' })).toBe('Món trong giỏ của bạn');
  expect(postReasonText({ code: 'CART_SIMILAR', category: 'KITCHEN' })).toBe(
    'Vì bạn vừa thêm đồ bếp vào giỏ',
  );
  for (const code of ['FOLLOWING', 'AUTHOR', 'TOPIC'] as const)
    expect(postReasonText({ code, category: null })).toBe('');
});
