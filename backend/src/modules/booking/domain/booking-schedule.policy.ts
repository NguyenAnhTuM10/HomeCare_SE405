/**
 * Layer domain (HC-33): Policy thuần kiểm cửa sổ đặt lịch và tính giờ kết thúc.
 * BookingCommandService cấp thời lượng catalog và mốc hiện tại để kiểm thử độc lập với đồng hồ.
 * HC-118: BookingWarrantyService xếp ca làm lại theo mốc nửa giờ và cùng cửa sổ đặt lịch.
 */
const MIN_LEAD_HOURS = 2;
/** Trình bày (DEMO_TOOLS): đặt cho ngay bây giờ. Nới 5 phút vì khách chọn giờ rồi còn đọc và bấm xác nhận. */
const DEMO_LATE_MS = 5 * 60_000;
const MAX_LEAD_DAYS = 30;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const HALF_HOUR_MS = 30 * MINUTE_MS;

// HC-118, mục 5.1: làm tròn lên sau khi cộng đủ thời gian báo trước, giữ nguyên mốc :00/:30 hợp lệ.
export function getRedoBookingSchedule(now: Date, durationMin: number) {
  const earliest = now.getTime() + MIN_LEAD_HOURS * HOUR_MS;
  const start = new Date(Math.ceil(earliest / HALF_HOUR_MS) * HALF_HOUR_MS);
  return getBookingSchedule(start.toISOString(), durationMin, now);
}

export function getBookingStart(start: string, now: Date, demo = false): Date | null {
  const scheduledStart = new Date(start);
  const leadTime = scheduledStart.getTime() - now.getTime();

  // Khung giờ ở mục 5.1 tính theo thời gian thực từ now, bao gồm đúng hai mốc.
  if (
    !Number.isFinite(leadTime) ||
    leadTime < (demo ? -DEMO_LATE_MS : MIN_LEAD_HOURS * HOUR_MS) ||
    leadTime > MAX_LEAD_DAYS * DAY_MS
  ) {
    return null;
  }

  return scheduledStart;
}

export function getBookingSchedule(start: string, durationMin: number, now: Date, demo = false) {
  const scheduledStart = getBookingStart(start, now, demo);
  if (!scheduledStart) return null;

  // Thời lượng từ catalog quyết định cuối khung giờ, để app và điều phối dùng cùng một lịch.
  return {
    scheduledStart,
    scheduledEnd: new Date(scheduledStart.getTime() + durationMin * MINUTE_MS),
  };
}
