import type { RecommendationService } from '@homecare/shared';
import { scoreRecommendations, type ScoringInput } from './recommendation.scoring';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const daysFromNow = (days: number) => new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);

const services: RecommendationService[] = [
  {
    id: 'svc-aircon',
    code: 'cleaning-aircon',
    title: 'Vệ sinh máy lạnh',
    subtitle: 'Dàn lạnh, lưới lọc',
    domain: 'CLEANING',
    basePrice: 180_000,
    durationMin: 60,
    responseLabel: null,
    demandLabel: 'Cao',
  },
  {
    id: 'svc-fridge',
    code: 'appliance-fridge',
    title: 'Bảo trì tủ lạnh',
    subtitle: 'Kiểm tra block',
    domain: 'APPLIANCE',
    basePrice: 220_000,
    durationMin: 75,
    responseLabel: null,
    demandLabel: 'Định kỳ',
  },
  {
    id: 'svc-water',
    code: 'repair-water',
    title: 'Sửa chữa nước',
    subtitle: 'Rò rỉ, nghẹt lavabo',
    domain: 'REPAIR',
    basePrice: 240_000,
    durationMin: 90,
    responseLabel: '35 phút',
    demandLabel: 'Nhanh',
  },
  {
    id: 'svc-deep',
    code: 'cleaning-deep-home',
    title: 'Tổng vệ sinh căn hộ',
    subtitle: 'Toàn bộ căn hộ',
    domain: 'CLEANING',
    basePrice: 520_000,
    durationMin: 180,
    responseLabel: null,
    demandLabel: 'Cao',
  },
];

const baseInput = (): ScoringInput => ({
  services,
  devices: [],
  reminders: [],
  history: [],
  area: [],
  weather: null,
  nearbyTechnicians: {},
  district: null,
  now: NOW,
});

describe('scoreRecommendations (HC-43)', () => {
  it('uses device health and overdue maintenance as explainable reasons', () => {
    const items = scoreRecommendations({
      ...baseInput(),
      devices: [
        {
          id: 'device-fridge',
          name: 'Tủ lạnh Samsung',
          type: 'Tủ lạnh',
          health: 44,
          domain: 'APPLIANCE',
          serviceCode: 'appliance-fridge',
          cycleDays: 180,
          daysSinceService: 183,
          overdueDays: 3,
          nextServiceAt: daysFromNow(-3),
        },
      ],
    });

    expect(items[0]?.service.id).toBe('svc-fridge');
    expect(items[0]).toMatchObject({ deviceId: 'device-fridge', deviceName: 'Tủ lạnh Samsung' });
    expect(items[0]?.score).toBeGreaterThanOrEqual(55);
    expect(items[0]?.reasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining(['DEVICE_HEALTH_LOW', 'DEVICE_DUE']),
    );
    expect(items[0]?.reasons.some((reason) => reason.text.includes('quá hạn bảo trì 3 ngày'))).toBe(
      true,
    );
  });

  it("adds the customer's most-booked service from history", () => {
    const items = scoreRecommendations({
      ...baseInput(),
      history: [{ serviceId: 'svc-deep', count: 3, lastAt: daysFromNow(-10) }],
    });

    expect(items[0]?.service.id).toBe('svc-deep');
    expect(items[0]?.reasons[0]).toMatchObject({ code: 'HISTORY_FREQUENT' });
    expect(items[0]?.reasons[0]?.text).toContain('3 lần');
  });

  it('uses area demand only when there are at least three nearby bookings', () => {
    const weak = scoreRecommendations({
      ...baseInput(),
      area: [{ serviceId: 'svc-aircon', count: 2 }],
      district: 'Quận 7',
    });
    expect(weak.every((item) => !item.reasons.some((reason) => reason.code === 'AREA_TREND'))).toBe(
      true,
    );

    const strong = scoreRecommendations({
      ...baseInput(),
      area: [{ serviceId: 'svc-aircon', count: 9 }],
      district: 'Quận 7',
    });
    expect(strong[0]?.service.id).toBe('svc-aircon');
    expect(strong[0]?.reasons[0]).toMatchObject({ code: 'AREA_TREND' });
    expect(strong[0]?.reasons[0]?.text).toContain('Quận 7');
  });

  it('promotes air-conditioning when it is hot and water repair when it rains', () => {
    const items = scoreRecommendations({
      ...baseInput(),
      weather: { temperatureC: 35, precipitationMm: 3.2 },
    });

    const aircon = items.find((item) => item.service.id === 'svc-aircon');
    const water = items.find((item) => item.service.id === 'svc-water');
    expect(aircon?.reasons.map((reason) => reason.code)).toContain('WEATHER_HOT');
    expect(water?.reasons.map((reason) => reason.code)).toContain('WEATHER_RAIN');
    expect(aircon!.score).toBeGreaterThan(water!.score);
  });

  it('adds a nearby-technician reason only when the customer shared a location', () => {
    const withoutLocation = scoreRecommendations({
      ...baseInput(),
      area: [{ serviceId: 'svc-aircon', count: 5 }],
      nearbyTechnicians: { CLEANING: 3 },
      district: null,
    });
    expect(withoutLocation[0]?.reasons.map((reason) => reason.code)).not.toContain(
      'NEARBY_TECHNICIANS',
    );

    const withLocation = scoreRecommendations({
      ...baseInput(),
      area: [{ serviceId: 'svc-aircon', count: 5 }],
      nearbyTechnicians: { CLEANING: 3 },
      district: 'Quận 7',
    });
    expect(withLocation[0]?.reasons.map((reason) => reason.code)).toContain('NEARBY_TECHNICIANS');

    // Thợ trong quận chỉ biết sửa chữa thì không được báo là có thợ vệ sinh máy lạnh.
    const otherSkill = scoreRecommendations({
      ...baseInput(),
      area: [{ serviceId: 'svc-aircon', count: 5 }],
      nearbyTechnicians: { REPAIR: 3 },
      district: 'Quận 7',
    });
    expect(otherSkill[0]?.reasons.map((reason) => reason.code)).not.toContain('NEARBY_TECHNICIANS');
  });

  it('falls back to popular services for a brand-new customer and sorts by score', () => {
    const items = scoreRecommendations(baseInput());

    expect(items).toHaveLength(3);
    expect(items.every((item) => item.reasons[0]?.code === 'POPULAR')).toBe(true);
    expect(items.map((item) => item.score)).toEqual([10, 9, 8]);
  });

  it('caps scores at 100', () => {
    const items = scoreRecommendations({
      ...baseInput(),
      devices: [
        {
          id: 'device-aircon',
          name: 'Máy lạnh phòng khách',
          type: 'Máy lạnh',
          health: 20,
          domain: 'CLEANING',
          serviceCode: 'cleaning-aircon',
          cycleDays: 90,
          daysSinceService: 300,
          overdueDays: 210,
          nextServiceAt: daysFromNow(-210),
        },
      ],
      history: [{ serviceId: 'svc-aircon', count: 20, lastAt: daysFromNow(-1) }],
      area: [{ serviceId: 'svc-aircon', count: 50 }],
      weather: { temperatureC: 36, precipitationMm: 0 },
      nearbyTechnicians: { CLEANING: 4 },
      district: 'Quận 7',
    });

    expect(items[0]?.service.id).toBe('svc-aircon');
    expect(items[0]?.score).toBe(100);
  });
});
