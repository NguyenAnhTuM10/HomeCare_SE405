/**
 * Unit test HC-33 cho Policy đặt lịch, cố định đồng hồ để kiểm hai mốc và thời lượng dịch vụ.
 */
import { getBookingSchedule, getRedoBookingSchedule } from './booking-schedule.policy';

describe('getBookingSchedule', () => {
  const now = new Date('2026-12-01T10:00:00.000Z');
  const durationMin = 75;

  // Hai mốc được tính cả biên, giờ kết thúc lấy từ thời lượng catalog (mục 5.1).
  it.each([
    ['2026-12-01T19:00:00+07:00', '2026-12-01T12:00:00.000Z', '2026-12-01T13:15:00.000Z'],
    ['2026-12-31T10:00:00.000Z', '2026-12-31T10:00:00.000Z', '2026-12-31T11:15:00.000Z'],
  ])('accepts %s and derives the end time', (input, start, end) => {
    expect(getBookingSchedule(input, durationMin, now)).toEqual({
      scheduledStart: new Date(start),
      scheduledEnd: new Date(end),
    });
  });

  // Chênh một mili giây ngoài cửa sổ cũng bị từ chối.
  it.each(['2026-12-01T11:59:59.999Z', '2026-12-31T10:00:00.001Z'])(
    'rejects %s outside the booking window',
    (input) => expect(getBookingSchedule(input, durationMin, now)).toBeNull(),
  );
});

describe('getRedoBookingSchedule', () => {
  it.each([
    ['10:00', '12:00', '13:15'],
    ['10:01', '12:30', '13:45'],
    ['10:30', '12:30', '13:45'],
    ['10:31', '13:00', '14:15'],
  ])('rounds %s to a start of %s after the minimum lead time', (now, start, end) => {
    const utc = (time: string) => new Date(`2026-12-01T${time}:00.000Z`);
    expect(getRedoBookingSchedule(utc(now), 75)).toEqual({
      scheduledStart: utc(start),
      scheduledEnd: utc(end),
    });
  });
});
