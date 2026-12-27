/**
 * E2E "Trình bày tại đây": hai máy bấm ở cùng một chỗ thì đơn khách vừa đặt phải về đúng máy thợ đó,
 * không đụng tới đơn thật hay dữ liệu của người khác, và tắt DEMO_TOOLS là không còn route.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
// Nạp trước: file này kéo theo AppModule. profile và booking tham chiếu vòng, nạp riêng profile trước thì Nest lỗi.
import {
  createActor,
  memoryStorage,
  seedInspectionCatalog,
  startApi,
  type Actor,
} from './resale-fixtures';
import { AppConfig } from '../src/common/config/app-config';
import { DispatchHandler } from '../src/modules/dispatch';
import { ReverseAddressService } from '../src/modules/profile';

// Một chỗ ở Thủ Đức, và một điểm cách đó khoảng 10 m: hai điện thoại đặt cạnh nhau.
const here = { lat: 10.8701, lng: 106.8031 };
const nextToMe = { lat: 10.87019, lng: 106.8031 };

describe('Chỗ trình bày (e2e)', () => {
  let api: Awaited<ReturnType<typeof startApi>>;
  let serviceId: string;
  let demo = true;

  beforeAll(async () => {
    api = await startApi(memoryStorage(new Map()));
    serviceId = (await seedInspectionCatalog(api.prisma))['inspection-washer']!.serviceId;
    const config = api.app.get(AppConfig);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation((key) => (key === 'DEMO_TOOLS' ? demo : get(key)));
    // Không gọi máy chủ bản đồ thật trong test.
    jest
      .spyOn(api.app.get(ReverseAddressService), 'lookup')
      .mockResolvedValue({ line1: '12 Đường Thử', ward: 'Linh Trung', district: null, city: null });
  });
  afterAll(() => api?.app.close());
  beforeEach(() => {
    demo = true;
  });

  const call = (who: Actor, method: 'get' | 'post', path: string) =>
    request(api.http)
      [method]('/api/v1' + path)
      .set('Authorization', `Bearer ${who.token}`);

  const book = (
    customer: Actor,
    code: string,
    status: 'PENDING_DISPATCH' | 'ASSIGNED' | 'COMPLETED' = 'ASSIGNED',
  ) => {
    const start = Date.now() + 3 * 3_600_000;
    return api.prisma.booking.create({
      data: {
        code,
        customerId: customer.id,
        serviceId,
        addressSnapshot: {
          label: 'Nhà',
          line1: '1 Cũ',
          ward: 'P1',
          district: 'Quận 7',
          city: 'TP.HCM',
        },
        lat: 10.7296,
        lng: 106.7215,
        scheduledStart: new Date(start),
        scheduledEnd: new Date(start + 3_600_000),
        status,
        subtotal: 1,
        platformFee: 0,
        total: 1,
      },
    });
  };
  const createdEvent = async (aggregateId: string) =>
    (
      await api.prisma.outboxEvent.findFirstOrThrow({
        where: { aggregateId, type: 'booking.created' },
      })
    ).payload;
  const at = (id: string) => api.prisma.booking.findUniqueOrThrow({ where: { id } });

  it('hai máy bấm ở cùng chỗ thì thợ đó đứng đầu danh sách điều phối, dù có thợ khác điểm cao hơn', async () => {
    const { app, prisma } = api;
    const [customer, technician, rival, admin] = await Promise.all([
      createActor(app, 'CUSTOMER'),
      createActor(app, 'TECHNICIAN', { skills: ['INSPECTION'], area: 'Quận 3', online: false }),
      createActor(app, 'TECHNICIAN', { skills: ['INSPECTION'], area: 'TP Thủ Đức', online: true }),
      createActor(app, 'ADMIN'),
    ]);
    await prisma.technicianProfile.update({
      where: { userId: rival.id },
      data: { experienceYears: 10 },
    });
    await prisma.technicianProfile.update({
      where: { userId: technician.id },
      data: { rating: 4 },
    });

    const placed = await call(customer, 'post', '/demo/place').send(here).expect(200);
    expect(placed.body).toEqual({
      district: 'TP Thủ Đức',
      place: '12 Đường Thử, Linh Trung, TP Thủ Đức',
      movedBookings: 0,
    });
    await call(technician, 'post', '/demo/place').send(nextToMe).expect(200);
    const profile = await prisma.technicianProfile.findUniqueOrThrow({
      where: { userId: technician.id },
    });
    expect(profile).toMatchObject({ isOnline: true, serviceAreas: ['Quận 3', 'TP Thủ Đức'] });

    // Đơn đặt ở địa chỉ mặc định mới, như app làm khi khách không chọn địa chỉ khác.
    const addresses = (await call(customer, 'get', '/addresses').expect(200)).body;
    const home = addresses.find((row: { isDefault: boolean }) => row.isDefault);
    expect(home).toMatchObject({ label: 'Chỗ trình bày', ...here });
    const { id } = await book(customer, `HC-${randomUUID()}`, 'PENDING_DISPATCH');
    const { label, line1, ward, district, city } = home;
    await prisma.booking.update({
      where: { id },
      data: { ...here, addressSnapshot: { label, line1, ward, district, city } },
    });
    const ranked = (await call(admin, 'get', `/admin/dispatch/${id}/candidates`).expect(200)).body;
    const order = ranked.map((row: { id: string }) => row.id);
    expect(order[0]).toBe(technician.id);
    expect(order).toContain(rival.id);
  });

  it('đặt cho ngay bây giờ: thợ đứng cạnh nhận được dù đang có đơn mẫu trùng giờ; tắt demo thì vẫn cần 2 giờ', async () => {
    const { app, prisma } = api;
    const [customer, technician] = await Promise.all([
      createActor(app, 'CUSTOMER'),
      createActor(app, 'TECHNICIAN', { area: 'Quận 3', online: false }),
    ]);
    await prisma.technicianProfile.update({
      where: { userId: technician.id },
      data: { skills: ['CLEANING'] },
    });
    const { id: cleaning } = await prisma.service.create({
      data: {
        code: `now-${randomUUID()}`,
        domain: 'CLEANING',
        title: 'Vệ sinh ngay',
        description: 'Mô tả',
        basePrice: 180_000,
        durationMin: 60,
      },
    });
    const sample = await book(customer, `HC-DEMO-${randomUUID()}`);
    await prisma.booking.update({
      where: { id: sample.id },
      data: {
        technicianId: technician.id,
        scheduledStart: new Date(Date.now() - 600_000),
        scheduledEnd: new Date(Date.now() + 3_600_000),
      },
    });
    await call(customer, 'post', '/demo/place').send(here).expect(200);
    await call(technician, 'post', '/demo/place').send(nextToMe).expect(200);
    const [home] = (await call(customer, 'get', '/addresses').expect(200)).body;
    const free = () =>
      call(customer, 'get', '/technician-availability').query({
        serviceId: cleaning,
        area: home.district,
        scheduledStart: new Date(Date.now() + 1000).toISOString(),
      });
    const bookNow = () =>
      call(customer, 'post', '/bookings')
        .set('Idempotency-Key', randomUUID())
        .send({
          serviceId: cleaning,
          addressId: home.id,
          scheduledStart: new Date(Date.now() + 1000).toISOString(),
        });

    demo = false;
    await free().expect(400);
    expect((await bookNow().expect(400)).body.code).toBe('BOOKING_TIME_INVALID');
    demo = true;
    expect((await free().expect(200)).body).toMatchObject({ available: true });
    const { id } = (await bookNow().expect(201)).body;
    await app.get(DispatchHandler).created(await createdEvent(id));
    const offer = await prisma.dispatchOffer.findFirstOrThrow({ where: { bookingId: id } });
    expect(offer).toMatchObject({ technicianId: technician.id, status: 'PENDING' });
    expect(offer.expiresAt.getTime()).toBeGreaterThan(Date.now() + 60_000);
    for (const to of ['ASSIGNED', 'EN_ROUTE'])
      await request(api.http)
        .put(`/api/v1/technician/jobs/${id}/status`)
        .set('Authorization', `Bearer ${technician.token}`)
        .send({ to })
        .expect(200);
  });

  it('chỉ dời đơn mẫu đang mở của chính khách; bấm lại không đẻ thêm địa chỉ', async () => {
    const [customer, other] = await Promise.all([
      createActor(api.app, 'CUSTOMER'),
      createActor(api.app, 'CUSTOMER'),
    ]);
    const [sample, done, real, theirs] = await Promise.all([
      book(customer, `HC-DEMO-${randomUUID()}`),
      book(customer, `HC-DEMO-${randomUUID()}`, 'COMPLETED'),
      book(customer, `HC-${randomUUID()}`),
      book(other, `HC-DEMO-${randomUUID()}`),
    ]);
    const first = await call(customer, 'post', '/demo/place').send(here).expect(200);
    expect(first.body.movedBookings).toBe(1);
    await call(customer, 'post', '/demo/place').send(nextToMe).expect(200);

    expect(await at(sample.id)).toMatchObject({
      ...nextToMe,
      addressSnapshot: { label: 'Chỗ trình bày', district: 'TP Thủ Đức' },
      status: 'ASSIGNED',
    });
    for (const row of [done, real, theirs])
      expect(await at(row.id)).toMatchObject({ lat: 10.7296 });
    const addresses = (await call(customer, 'get', '/addresses').expect(200)).body;
    expect(addresses).toHaveLength(1);
  });

  it('tắt DEMO_TOOLS thì không có route; admin và người chưa đăng nhập không dùng được', async () => {
    const [customer, admin] = await Promise.all([
      createActor(api.app, 'CUSTOMER'),
      createActor(api.app, 'ADMIN'),
    ]);
    await call(customer, 'get', '/demo/place').expect(200, { enabled: true });
    await call(customer, 'post', '/demo/place')
      .send({ ...here, userId: admin.id })
      .expect(400);
    await call(admin, 'post', '/demo/place').send(here).expect(403);
    await request(api.http).post('/api/v1/demo/place').send(here).expect(401);
    demo = false;
    await call(customer, 'get', '/demo/place').expect(404);
    await call(customer, 'post', '/demo/place').send(here).expect(404);
    expect(await api.prisma.address.count({ where: { userId: customer.id } })).toBe(0);
  });

  it('ô bản đồ chỉ cho người đã đăng nhập, và từ chối ô không có thật', async () => {
    const customer = await createActor(api.app, 'CUSTOMER');
    await request(api.http).get('/api/v1/map/tiles/16/1/1').expect(401);
    await call(customer, 'get', '/map/tiles/25/1/1').expect(404);
    await call(customer, 'get', '/map/tiles/16/abc/1').expect(400);
  });
});
