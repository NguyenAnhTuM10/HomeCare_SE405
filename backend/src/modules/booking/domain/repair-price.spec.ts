import { priceRepair } from './repair-price';
import { AppException } from '../../../common/http/app.exception';
const items = [{ code: 'a', title: 'A', minimum: 10, maximum: 20 }];
it.each([9, 21])('rejects price %i outside the catalog', (price) => {
  expect(() => priceRepair([{ code: 'a', price }], items, 100)).toThrow(AppException);
});
it.each([10, 20])('accepts boundary %i', (price) => {
  expect(priceRepair([{ code: 'a', price }], items, 100).total).toBe(100 + price);
});
