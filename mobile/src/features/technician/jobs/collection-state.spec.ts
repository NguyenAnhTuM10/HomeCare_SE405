// Kiểm nội dung và thao tác của thẻ thu tiền KTV theo hợp đồng HC-105.
import { technicianCollectionSchema, type TechnicianCollection } from '@homecare/shared';
import { collectionAmount, collectionView, shouldPollCollection } from './collection-state';

function response(state: TechnicianCollection['state']) {
  const time = '2026-12-20T10:30:00.000Z';
  return technicianCollectionSchema.parse({
    bookingId: '04fdb045-0be5-4bb0-a50f-b166440f6152',
    total: 253_500,
    state,
    method: state === 'GATEWAY_PENDING' ? 'GATEWAY' : state === 'PAID' ? 'CASH' : null,
    expiresAt: state === 'GATEWAY_PENDING' ? time : null,
    paidAt: state === 'PAID' ? time : null,
  });
}

it('READY hiện số tiền total từ server và cho báo thu tiền mặt', () => {
  const collection = response('READY');
  expect(collectionAmount(collection)).toMatch(/^253[.,]500\s*₫$/);
  expect(collectionView(collection)).toMatchObject({ title: 'Khách cần trả', action: 'cash' });
});

it('GATEWAY_PENDING có hạn theo giờ Việt Nam và không có thao tác thu tiền', () => {
  const view = collectionView(response('GATEWAY_PENDING'));
  // PAY-6: trong lúc chờ cổng, thẻ chỉ báo trạng thái và hạn.
  expect(view).toMatchObject({
    title: 'Khách đang thanh toán qua app',
    detail: expect.stringContaining('17:30'),
  });
  expect(view).not.toHaveProperty('action');
});

it('chưa tới lúc thu thì ẩn thẻ và không đọc định kỳ; khách trả trước thì báo thợ đừng thu tiền mặt', () => {
  expect(collectionView(response('NOT_READY'))).toBeNull();
  expect(shouldPollCollection(response('NOT_READY'))).toBe(false);
  expect(collectionView(response('NOT_READY'), false)).toBeNull();
  expect(collectionView(response('PAID'), false)).toMatchObject({
    title: 'Khách đã trả trước qua app',
  });
  expect(shouldPollCollection(response('DEBT_REPORTED'))).toBe(false);
  expect(shouldPollCollection(response('PAID'))).toBe(false);
  expect(collectionView(response('DEBT_REPORTED'))).toEqual({ title: 'Đã báo chưa thu được tiền' });
  expect(collectionView(response('PAID'))).toEqual({
    title: 'Đã thanh toán',
    detail: expect.stringContaining('17:30'),
    action: 'earnings',
  });
});
