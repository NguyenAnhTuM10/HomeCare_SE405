import { postReasonText } from './feed-logic';

it('explains personal picks and stays quiet for the rest', () => {
  expect(postReasonText(null)).toBe('');
  expect(postReasonText({ code: 'FRIEND', category: null })).toBe('Bạn bè của bạn');
  expect(postReasonText({ code: 'INTEREST', category: 'KITCHEN' })).toBe('Vì bạn quan tâm đồ bếp');
});
