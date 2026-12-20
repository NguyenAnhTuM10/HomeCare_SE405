/**
 * Chọn trạng thái GPS theo thứ tự ưu tiên của HC-92.
 * Tab Vị trí gọi hàm này với dữ liệu thiết bị và lần gửi của lịch đang theo dõi.
 */
export function selectLocationStatus(input: {
  android: boolean;
  servicesEnabled: boolean;
  foregroundGranted: boolean;
  backgroundGranted: boolean;
  hasActiveJob: boolean;
  networkError: boolean;
  sent: boolean;
}) {
  // Ưu tiên điều kiện chặn trước khi diễn giải kết quả gửi lần trước.
  if (!input.android) return 'unsupported';
  if (!input.servicesEnabled) return 'gpsOff';
  if (!input.foregroundGranted) return 'foregroundDenied';
  if (!input.backgroundGranted) return 'backgroundDenied';
  if (!input.hasActiveJob) return 'noJob';
  if (input.networkError) return 'networkError';
  if (input.sent) return 'sending';
  return 'waiting';
}
