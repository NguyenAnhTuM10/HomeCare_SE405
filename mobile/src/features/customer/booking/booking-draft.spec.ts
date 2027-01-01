/// <reference types="jest" />
import { createBookingRequestSchema, quoteRequestSchema, type ServiceView } from '@homecare/shared';
import {
  bookingAttempt,
  bookingDomain,
  getBookingDays,
  getBookingSlots,
  isBookableTime,
  bookingNow,
  toBookingRequest,
  toQuoteRequest,
} from './booking-draft';

const ids = {
  service: '00000000-0000-4000-8000-000000000001',
  addOn: '00000000-0000-4000-8000-000000000002',
  urgency: '00000000-0000-4000-8000-000000000003',
  address: '00000000-0000-4000-8000-000000000004',
  technician: '00000000-0000-4000-8000-000000000005',
};
const scheduledStart = '2026-12-14T02:00:00.000Z';
const service: ServiceView = {
  id: ids.service,
  code: 'CLEAN',
  domain: 'CLEANING',
  title: 'Vệ sinh nhà',
  subtitle: '',
  description: '',
  includedAreas: [],
  basePrice: 100_000,
  durationMin: 60,
  responseLabel: null,
  demandLabel: null,
};

describe('booking dates in Vietnam', () => {
  it('uses the Vietnam date after local midnight even when UTC is still the previous day', () => {
    const now = Date.parse('2026-12-12T18:00:00Z');
    const days = getBookingDays(now);

    expect(days[0]).toBe('2026-12-13');
    expect(days.at(-1)).toBe('2027-01-12');
    expect(getBookingSlots(days[0], now)[0]).toEqual({
      time: '07:00',
      startsAt: '2026-12-13T00:00:00.000Z',
      available: true,
    });
  });

  it('accepts both ends of the booking window and rejects times outside it', () => {
    const now = Date.parse('2026-12-12T00:00:00Z');
    expect(isBookableTime('2026-12-12T01:59:59.999Z', now)).toBe(false);
    expect(isBookableTime('2026-12-12T02:00:00.000Z', now)).toBe(true);
    expect(isBookableTime('2027-01-11T00:00:00.000Z', now)).toBe(true);
    expect(isBookableTime('2027-01-11T00:00:00.001Z', now)).toBe(false);
    // Bản trình bày: đặt ngay được, nhưng giờ đã qua và quá 30 ngày vẫn bị khóa.
    expect(isBookableTime(bookingNow(now), now, true)).toBe(true);
    expect(isBookableTime(bookingNow(now), now)).toBe(false);
    expect(isBookableTime(new Date(now - 1).toISOString(), now, true)).toBe(false);
    expect(isBookableTime('2027-01-11T00:00:00.001Z', now, true)).toBe(false);
  });
});

describe('booking request draft', () => {
  it('sends cleaning add-ons and voucher, with no price or repair urgency', () => {
    const quote = toQuoteRequest({
      service,
      addOnIds: [ids.addOn],
      urgencyId: ids.urgency,
      voucherCode: '  WELCOME  ',
    });
    expect(JSON.parse(JSON.stringify(quote))).toEqual({
      serviceId: ids.service,
      addOnIds: [ids.addOn],
      voucherCode: 'WELCOME',
    });
    expect(quoteRequestSchema.safeParse(quote).success).toBe(true);
  });

  it('sends repair urgency, drops cleaning add-ons and leaves automatic dispatch implicit', () => {
    const quote = toQuoteRequest({
      service: { ...service, domain: 'REPAIR' },
      addOnIds: [ids.addOn],
      urgencyId: ids.urgency,
      voucherCode: '  ',
    });
    const input = toBookingRequest({
      quote,
      addressId: ids.address,
      scheduledStart,
      note: '  Chuông hỏng  ',
    });

    expect(JSON.parse(JSON.stringify(input))).toEqual({
      serviceId: ids.service,
      addOnIds: [],
      urgencyId: ids.urgency,
      addressId: ids.address,
      scheduledStart,
      note: 'Chuông hỏng',
    });
    expect(createBookingRequestSchema.safeParse(input).success).toBe(true);
  });

  it('gắn thiết bị khi đặt từ màn Thiết bị và không gắn khi đặt thường', () => {
    const quote = toQuoteRequest({ service, addOnIds: [], voucherCode: '' });
    const base = { quote, addressId: ids.address, scheduledStart, note: '' };
    const input = toBookingRequest({ ...base, deviceId: ids.technician });

    expect(createBookingRequestSchema.parse(input).deviceId).toBe(ids.technician);
    expect(JSON.parse(JSON.stringify(toBookingRequest(base)))).not.toHaveProperty('deviceId');
    expect(bookingDomain('APPLIANCE')).toBe('REPAIR');
    expect(bookingDomain('CLEANING')).toBe('CLEANING');
  });

  it('reuses the initial key for a retry and issues a new key after a selection changes', () => {
    const quote = toQuoteRequest({ service, addOnIds: [], voucherCode: '' });
    const input = toBookingRequest({
      quote,
      addressId: ids.address,
      scheduledStart,
      preferredTechnicianId: ids.technician,
      note: '',
    });
    const createKey = jest.fn().mockReturnValueOnce('key-1').mockReturnValueOnce('key-2');
    const attempt = bookingAttempt(null, input, createKey);

    expect(attempt.body.preferredTechnicianId).toBe(ids.technician);
    expect(bookingAttempt(attempt, { ...input }, createKey)).toBe(attempt);
    expect(
      bookingAttempt(attempt, { ...input, preferredTechnicianId: undefined }, createKey).key,
    ).toBe('key-2');
    expect(createKey).toHaveBeenCalledTimes(2);
  });
});
