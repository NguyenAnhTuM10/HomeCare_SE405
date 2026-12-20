/**
 * Kiểm thử thứ tự tám trạng thái GPS của HC-92.
 * Jest chạy bảng tình huống dùng chung với quy tắc chọn trạng thái của tab Vị trí.
 */
/// <reference types="jest" />
import { selectLocationStatus } from './status';

const ready = {
  android: true,
  servicesEnabled: true,
  foregroundGranted: true,
  backgroundGranted: true,
  hasActiveJob: true,
  networkError: false,
  sent: true,
};

// Giữ các điều kiện xung đột để kiểm tra mỗi trạng thái chặn được trạng thái ưu tiên thấp hơn.
it.each([
  ['unsupported', { android: false, servicesEnabled: false, foregroundGranted: false }],
  ['gpsOff', { servicesEnabled: false, foregroundGranted: false, backgroundGranted: false }],
  ['foregroundDenied', { foregroundGranted: false, backgroundGranted: false, hasActiveJob: false }],
  ['backgroundDenied', { backgroundGranted: false, hasActiveJob: false, networkError: true }],
  ['noJob', { hasActiveJob: false, networkError: true }],
  ['networkError', { networkError: true }],
  ['sending', {}],
  ['waiting', { sent: false }],
] as const)('chọn %s theo thứ tự ưu tiên', (expected, overrides) => {
  expect(selectLocationStatus({ ...ready, ...overrides })).toBe(expected);
});
