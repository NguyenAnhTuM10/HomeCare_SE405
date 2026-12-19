import { validPrice } from './price';
const item = { code: 'A', title: 'A', minimum: 100, maximum: 200 };
it.each(['99', '201', '1e2', '100.5', ''])('blocks invalid price %s', (value) =>
  expect(validPrice(item, value)).toBe(false),
);
it.each(['100', '200'])('accepts boundary %s', (value) =>
  expect(validPrice(item, value)).toBe(true),
);
