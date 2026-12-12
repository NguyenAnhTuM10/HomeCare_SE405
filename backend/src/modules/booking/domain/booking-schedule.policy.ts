/**
 * Layer domain (HC-33): Policy thuần kiểm cửa sổ đặt lịch và tính giờ kết thúc.
 * BookingCommandService cấp thời lượng catalog và mốc hiện tại để kiểm thử độc lập với đồng hồ.
 */
const MIN_LEAD_HOURS = 2;
const MAX_LEAD_DAYS = 30;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function getBookingStart(start: string, now: Date): Date | null {
  const scheduledStart = new Date(start);
  const leadTime = scheduledStart.getTime() - now.getTime();

  // Khung giờ ở mục 5.1 tính theo thời gian thực từ now, bao gồm đúng hai mốc.
  if (
    !Number.isFinite(leadTime) ||
    leadTime < MIN_LEAD_HOURS * HOUR_MS ||
    leadTime > MAX_LEAD_DAYS * DAY_MS
  ) {
    return null;
  }

  return scheduledStart;
}

export function getBookingSchedule(start: string, durationMin: number, now: Date) {
  const scheduledStart = getBookingStart(start, now);
  if (!scheduledStart) return null;

  // Thời lượng từ catalog quyết định cuối khung giờ, để app và điều phối dùng cùng một lịch.
  return {
    scheduledStart,
    scheduledEnd: new Date(scheduledStart.getTime() + durationMin * MINUTE_MS),
  };
}
