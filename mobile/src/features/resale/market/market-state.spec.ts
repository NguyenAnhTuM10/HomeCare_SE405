/**
 * Test luật thuần của trang mua (spec resale mục 4.2, 6.5, 7; brief M2a).
 */
import type { ResaleMarketCard } from '@homecare/shared';
import {
  emptyFilters,
  marketError,
  marketSearch,
  mergeMarketItems,
  placeLabel,
  postedLabel,
  priceFilterError,
} from './market-state';

const card = (id: string) => ({ id }) as ResaleMarketCard;
// Giống ApiError của api-client mà không kéo theo mô-đun native.
const apiError = (code: string, message: string) =>
  Object.assign(new Error(message), { name: 'ApiError', code });

describe('priceFilterError', () => {
  it('chấp nhận để trống, một đầu hoặc khoảng hợp lệ', () => {
    expect(priceFilterError(emptyFilters)).toBeNull();
    expect(priceFilterError({ ...emptyFilters, minPrice: '0' })).toBeNull();
    expect(
      priceFilterError({ ...emptyFilters, minPrice: '1000000', maxPrice: '1000000' }),
    ).toBeNull();
  });
  it('báo lỗi khi không phải số nguyên, quá trần hoặc khoảng ngược', () => {
    expect(priceFilterError({ ...emptyFilters, minPrice: '1.5' })).toBe('Giá chỉ gồm chữ số');
    expect(priceFilterError({ ...emptyFilters, maxPrice: '50000001' })).toBe(
      'Giá tối đa là 50.000.000đ',
    );
    expect(priceFilterError({ ...emptyFilters, minPrice: '200', maxPrice: '100' })).toBe(
      'Giá từ không được lớn hơn giá đến',
    );
  });
});

describe('marketSearch', () => {
  it('rỗng khi không lọc và không có con trỏ', () => {
    expect(marketSearch(emptyFilters)).toBe('');
    expect(marketSearch({ ...emptyFilters, district: '   ' }, null)).toBe('');
  });
  it('mã hóa các trường có giá trị và con trỏ', () => {
    expect(
      marketSearch(
        {
          category: 'WASHER',
          grade: 'FAIR',
          minPrice: '100000',
          maxPrice: '2000000',
          district: ' Quận 7 ',
        },
        'a+b=',
      ),
    ).toBe(
      '?category=WASHER&grade=FAIR&minPrice=100000&maxPrice=2000000&district=Qu%E1%BA%ADn%207&cursor=a%2Bb%3D',
    );
  });
  it('bỏ khoảng giá không hợp lệ thay vì gửi cho server', () => {
    expect(marketSearch({ ...emptyFilters, category: 'FRIDGE', minPrice: 'abc' })).toBe(
      '?category=FRIDGE',
    );
    expect(marketSearch({ ...emptyFilters, minPrice: '200', maxPrice: '100' })).toBe('');
  });
});

it('gộp trang: giữ thứ tự, không trùng id kể cả trong cùng trang mới', () => {
  expect(
    mergeMarketItems([card('a'), card('b')], [card('b'), card('c'), card('c')]).map(
      (item) => item.id,
    ),
  ).toEqual(['a', 'b', 'c']);
});

it('postedLabel theo mốc phút, giờ, ngày và ngày cụ thể', () => {
  const now = Date.parse('2026-12-22T12:00:00.000Z');
  const ago = (ms: number) => postedLabel(new Date(now - ms).toISOString(), now);
  expect(ago(-5_000)).toBe('Vừa đăng');
  expect(ago(59_000)).toBe('Vừa đăng');
  expect(ago(5 * 60_000)).toBe('5 phút trước');
  expect(ago(3 * 3_600_000)).toBe('3 giờ trước');
  expect(ago(2 * 86_400_000)).toBe('2 ngày trước');
  expect(ago(7 * 86_400_000)).toBe('7 ngày trước');
  // Ngày theo giờ Việt Nam: 20:00Z ngày 1 đã là ngày 2.
  expect(postedLabel('2026-12-01T20:00:00.000Z', now)).toBe('2/12/2026');
});

it('placeLabel bỏ phần thiếu, thiếu cả hai thì dùng thành phố', () => {
  expect(placeLabel({ ward: 'Phường 1', district: 'Quận 7', city: 'TP.HCM' })).toBe(
    'Phường 1, Quận 7',
  );
  expect(placeLabel({ ward: null, district: 'Quận 7', city: 'TP.HCM' })).toBe('Quận 7');
  expect(placeLabel({ ward: null, district: null, city: 'TP.HCM' })).toBe('TP.HCM');
  expect(placeLabel({ ward: null, district: null, city: null })).toBe('');
});

it('marketError rẽ theo code, không theo câu chữ', () => {
  expect(marketError(apiError('NOT_FOUND', 'x'))).toEqual({
    kind: 'gone',
    message: 'Tin này không còn hiện nữa',
  });
  expect(marketError(apiError('RATE_LIMITED', 'x'))).toEqual({
    kind: 'limit',
    message: 'Bạn đã xem số của 30 tin hôm nay, mai quay lại nhé',
  });
  expect(marketError(apiError('RESALE_OWN_LISTING', 'Đây là tin của bạn'))).toEqual({
    kind: 'other',
    message: 'Đây là tin của bạn',
  });
  expect(marketError(new Error('Unexpected token'))).toEqual({
    kind: 'other',
    message: 'Có lỗi xảy ra. Vui lòng thử lại.',
  });
});
