import type { DeviceView, ReminderView } from '@homecare/shared';
import { buildHomeAlerts } from './home-alerts';

const now = new Date('2026-12-22T05:00:00.000Z');

const device = (overrides: Partial<DeviceView> = {}): DeviceView => ({
  id: 'd1',
  name: 'Máy lạnh phòng ngủ',
  type: 'Máy lạnh',
  brand: 'Daikin',
  room: 'Phòng ngủ',
  model: null,
  serial: null,
  qrToken: 'qr',
  status: 'Cần bảo trì',
  health: 80,
  energy: '1 kWh',
  nextService: '2027-01-01',
  lastService: '2026-10-01',
  warranty: 'Chưa cập nhật',
  tone: 'emerald',
  cycleDays: 90,
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  ...overrides,
});

const reminder = (overrides: Partial<ReminderView> = {}): ReminderView => ({
  id: 'r1',
  deviceId: 'd1',
  deviceName: 'Máy lạnh phòng ngủ',
  title: 'Vệ sinh máy lạnh',
  type: 'Bảo trì',
  domain: 'CLEANING',
  dueDate: '2026-12-20',
  note: '',
  status: 'pending',
  bookingId: null,
  completedAt: null,
  isOverdue: true,
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  ...overrides,
});

describe('home alerts (HC-98)', () => {
  it('returns overdue reminder as high and due-soon reminder as medium', () => {
    const alerts = buildHomeAlerts(
      [device()],
      [
        reminder(),
        reminder({
          id: 'r2',
          deviceId: 'd2',
          title: 'Bảo trì tủ lạnh',
          dueDate: '2026-12-28',
          isOverdue: false,
        }),
      ],
      now,
    );
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toMatchObject({
      id: 'reminder:r1',
      kind: 'reminder',
      level: 'high',
      reminderId: 'r1',
    });
    expect(alerts[0]?.description).toContain('Quá hạn');
    expect(alerts[1]).toMatchObject({ id: 'reminder:r2', level: 'medium' });
  });

  it('ignores done reminders and reminders due after 7 days', () => {
    const alerts = buildHomeAlerts(
      [device()],
      [
        reminder({ id: 'done', status: 'done', isOverdue: false }),
        reminder({ id: 'far', dueDate: '2027-01-15', isOverdue: false }),
      ],
      now,
    );
    expect(alerts).toEqual([]);
  });

  it('flags low-health devices and sorts high alerts first', () => {
    const alerts = buildHomeAlerts(
      [
        device({ id: 'd-low', name: 'Tủ lạnh', health: 45, room: 'Bếp' }),
        device({ id: 'd-mid', name: 'Máy giặt', health: 60 }),
        device({ id: 'd-ok', name: 'Tivi', health: 90 }),
      ],
      [reminder({ id: 'r3', dueDate: '2026-12-24', isOverdue: false })],
      now,
    );
    expect(alerts.map((a) => a.level)).toEqual(['high', 'medium', 'medium']);
    expect(alerts[0]).toMatchObject({
      id: 'device:d-low',
      kind: 'device',
      title: 'Tủ lạnh cần kiểm tra',
      deviceId: 'd-low',
    });
    expect(alerts.find((a) => a.id === 'device:d-mid')?.level).toBe('medium');
    expect(alerts.find((a) => a.id === 'device:d-ok')).toBeUndefined();
  });

  it('ghi số ngày và chu kỳ của từng máy, điểm chỉ là ước tính', () => {
    const [serviced, fresh] = buildHomeAlerts(
      [
        device({ id: 'a', name: 'A', health: 45, lastService: '2026-07-05', cycleDays: 180 }),
        device({
          id: 'b',
          name: 'B',
          health: 60,
          lastService: 'Chưa có',
          createdAt: '2026-10-23T05:00:00.000Z',
        }),
      ],
      [],
      now,
    );
    expect(serviced?.description).toBe(
      '170 ngày chưa bảo trì · nên 180 ngày một lần · sức khỏe ước tính 45% · Phòng ngủ',
    );
    expect(fresh?.description).toContain('Chưa bảo trì lần nào · đã thêm 60 ngày');
  });

  it('một máy chỉ một cảnh báo: giữ cái nặng hơn, bằng nhau giữ nhắc việc', () => {
    const tie = buildHomeAlerts([device({ health: 45 })], [reminder()], now);
    expect(tie.map((a) => a.id)).toEqual(['reminder:r1']);

    const heavier = buildHomeAlerts(
      [device({ health: 45 })],
      [reminder({ dueDate: '2026-12-25', isOverdue: false })],
      now,
    );
    expect(heavier.map((a) => a.id)).toEqual(['device:d1']);
  });
});
