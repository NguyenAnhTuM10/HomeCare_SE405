import type { AdminKpiBookingFact } from '../../booking';
import {
  buildAdminKpi,
  filterKpiBookings,
  isOnTimeArrival,
  vietnamDateKeys,
} from './kpi.calculator';

const fact = (overrides: Partial<AdminKpiBookingFact>): AdminKpiBookingFact => ({
  id: 'b1',
  code: 'HC-KPI-1',
  customerId: 'c1',
  customerName: 'Khách A',
  serviceId: 's1',
  serviceTitle: 'Vệ sinh máy lạnh',
  status: 'COMPLETED',
  parentBookingId: null,
  scheduledStart: new Date('2025-03-02T01:00:00.000Z'),
  createdAt: new Date('2025-03-01T08:00:00.000Z'),
  acceptSeconds: 120,
  arrivedAt: new Date('2025-03-02T00:55:00.000Z'),
  reviewStars: 5,
  ...overrides,
});

const facts: AdminKpiBookingFact[] = [
  fact({}),
  fact({
    id: 'b2',
    code: 'HC-KPI-2',
    status: 'CANCELLED',
    createdAt: new Date('2025-03-02T08:00:00.000Z'),
    acceptSeconds: null,
    arrivedAt: null,
    reviewStars: null,
  }),
  fact({
    id: 'b3',
    code: 'HC-KPI-3',
    createdAt: new Date('2025-03-03T08:00:00.000Z'),
    scheduledStart: new Date('2025-03-04T01:00:00.000Z'),
    acceptSeconds: 240,
    arrivedAt: new Date('2025-03-04T01:25:00.000Z'),
    reviewStars: 3,
  }),
  fact({
    id: 'b4',
    code: 'HC-KPI-4',
    parentBookingId: 'b1',
    createdAt: new Date('2025-03-04T08:00:00.000Z'),
    scheduledStart: new Date('2025-03-05T01:00:00.000Z'),
    acceptSeconds: 60,
    arrivedAt: new Date('2025-03-05T00:55:00.000Z'),
    reviewStars: null,
  }),
];

describe('KPI calculator (HC-129)', () => {
  const from = '2025-03-01T00:00:00.000Z';
  const to = '2025-03-04T17:00:00.000Z';

  it('builds exact totals from known facts', () => {
    const result = buildAdminKpi(
      facts,
      new Set(['b1']),
      from,
      to,
      new Date('2025-03-06T00:00:00.000Z'),
    );
    expect(result.totals).toEqual({
      totalBookings: 4,
      cancelledBookings: 1,
      cancelRate: 0.25,
      acceptedBookings: 3,
      averageAcceptSeconds: 140,
      arrivedBookings: 3,
      onTimeBookings: 2,
      onTimeRate: 0.6667,
      disputedBookings: 1,
      complaintRate: 0.25,
      redoBookings: 1,
      redoRate: 0.25,
      ratingCount: 2,
      averageRating: 4,
    });
    expect(result.daily.map((day) => day.date)).toEqual([
      '2025-03-01',
      '2025-03-02',
      '2025-03-03',
      '2025-03-04',
    ]);
    expect(result.daily[0]).toMatchObject({
      totalBookings: 1,
      completedBookings: 1,
      onTimeBookings: 1,
      averageRating: 5,
    });
    expect(result.daily[1]).toMatchObject({ totalBookings: 1, cancelledBookings: 1 });
    expect(result.daily[2]).toMatchObject({
      totalBookings: 1,
      onTimeBookings: 0,
      averageRating: 3,
    });
    expect(result.daily[3]).toMatchObject({ totalBookings: 1, completedBookings: 1 });
  });

  it('uses a 10-minute grace for on-time arrival', () => {
    const scheduledStart = new Date('2025-03-02T01:00:00.000Z');
    expect(
      isOnTimeArrival(fact({ scheduledStart, arrivedAt: new Date('2025-03-02T01:10:00.000Z') })),
    ).toBe(true);
    expect(
      isOnTimeArrival(fact({ scheduledStart, arrivedAt: new Date('2025-03-02T01:10:01.000Z') })),
    ).toBe(false);
    expect(isOnTimeArrival(fact({ arrivedAt: null }))).toBeNull();
  });

  it('returns null rates when the range has no bookings', () => {
    const result = buildAdminKpi([], new Set(), from, to);
    expect(result.totals).toMatchObject({
      totalBookings: 0,
      cancelRate: null,
      averageAcceptSeconds: null,
      onTimeRate: null,
      complaintRate: null,
      redoRate: null,
      averageRating: null,
    });
    expect(result.daily).toHaveLength(4);
    expect(vietnamDateKeys(new Date(from), new Date(to))).toHaveLength(4);
  });

  it('filters source bookings for each drilldown metric', () => {
    const disputed = new Set(['b1']);
    expect(
      filterKpiBookings(facts, disputed, 'total', from, to).items.map((item) => item.code),
    ).toEqual(['HC-KPI-4', 'HC-KPI-3', 'HC-KPI-2', 'HC-KPI-1']);
    expect(
      filterKpiBookings(facts, disputed, 'cancelled', from, to).items.map((item) => item.code),
    ).toEqual(['HC-KPI-2']);
    expect(
      filterKpiBookings(facts, disputed, 'complaint', from, to).items.map((item) => item.code),
    ).toEqual(['HC-KPI-1']);
    expect(
      filterKpiBookings(facts, disputed, 'redo', from, to).items.map((item) => item.code),
    ).toEqual(['HC-KPI-4']);
    expect(
      filterKpiBookings(facts, disputed, 'accept', from, to).items.map((item) => item.note),
    ).toEqual(['Nhận ca sau 60 giây', 'Nhận ca sau 240 giây', 'Nhận ca sau 120 giây']);
    const onTime = filterKpiBookings(facts, disputed, 'on-time', from, to).items;
    expect(onTime.map((item) => item.note)).toEqual(['Đúng giờ', 'Trễ 25 phút', 'Đúng giờ']);
    expect(
      filterKpiBookings(facts, disputed, 'rating', from, to).items.map((item) => item.note),
    ).toEqual(['3 sao', '5 sao']);
  });
});
