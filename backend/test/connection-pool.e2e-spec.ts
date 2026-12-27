/**
 * E2E hết kết nối database: mỗi bản API chỉ có 10 kết nối. Giao dịch đang giữ một kết nối mà xin thêm kết nối
 * thứ hai thì khoảng 10 yêu cầu cùng lúc là chờ nhau tới hết giờ, tất cả nhận 500.
 * Chạy AppModule thật, không thay port địa chỉ hay thiết bị, vì lỗi nằm đúng ở đường đọc đó.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { createActor, type Actor } from './resale-fixtures';

/** Gấp đôi số kết nối của một bản API (`max: 10` ở prisma.service.ts). */
const PEOPLE = 20;
const HOUR_MS = 3_600_000;

describe('Nhiều người cùng thao tác trên một bản API (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let db: PrismaService;
  let customers: Actor[];
  let serviceId: string;

  const everyone = <T>(run: (customer: Actor, index: number) => Promise<T>) =>
    Promise.all(customers.map(run));
  const send = (user: Actor, method: 'post' | 'patch', path: string, body: object) =>
    request(http)
      [method]('/api/v1' + path)
      .set('Authorization', `Bearer ${user.token}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);
  /** Đếm theo mã HTTP để khi hỏng thấy ngay bao nhiêu yêu cầu lỗi. */
  const tally = (responses: { status: number }[]) =>
    responses.reduce<Record<number, number>>(
      (sum, { status }) => ({ ...sum, [status]: (sum[status] ?? 0) + 1 }),
      {},
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    // Một cổng nghe chung, nếu không supertest mở cổng riêng cho từng yêu cầu đồng thời.
    await new Promise<void>((resolve) => http.listen(0, resolve));
    db = app.get(PrismaService);

    const fees = {
      PLATFORM_FEE: 15_000,
      REPAIR_DIAGNOSTIC_FEE: 100_000,
      REPAIR_WARRANTY_RATE_BP: 800,
      REPAIR_WARRANTY_DAYS: 14,
    } as const;
    for (const [key, value] of Object.entries(fees) as [keyof typeof fees, number][])
      await db.catalogSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      });
    ({ id: serviceId } = await db.service.create({
      data: {
        code: 'pool-' + randomUUID(),
        domain: 'CLEANING',
        title: 'Vệ sinh kiểm thử đồng thời',
        description: 'Mô tả',
        basePrice: 180_000,
        durationMin: 75,
      },
    }));
  });

  beforeEach(async () => {
    customers = [];
    for (let i = 0; i < PEOPLE; i++) customers.push(await createActor(app, 'CUSTOMER'));
  });

  afterAll(async () => {
    await app?.close();
  });

  /** Địa chỉ và thiết bị của chính khách, để lệnh đặt lịch đi qua cả hai lần đọc của module profile. */
  const bookingInputs = () =>
    everyone(async ({ id: userId }) => {
      const place = { label: 'Nhà', line1: 'Số 1', city: 'TP. Hồ Chí Minh', district: 'Quận 1' };
      const address = await db.address.create({
        data: { userId, ...place, lat: 10.78, lng: 106.7 },
      });
      const device = await db.device.create({
        data: { userId, name: 'Máy lạnh', type: 'Máy lạnh', brand: 'Daikin', room: 'Khách' },
      });
      return {
        serviceId,
        addressId: address.id,
        deviceId: device.id,
        scheduledStart: new Date(Date.now() + 4 * HOUR_MS).toISOString(),
      };
    });

  it('đặt lịch: ai cũng đặt được, mỗi người đúng một lịch', async () => {
    const inputs = await bookingInputs();
    const responses = await everyone((customer, i) =>
      send(customer, 'post', '/bookings', inputs[i]),
    );
    expect(tally(responses)).toEqual({ 201: PEOPLE });
    const customerId = { in: customers.map(({ id }) => id) };
    expect(await db.booking.count({ where: { customerId } })).toBe(PEOPLE);
  });

  it('gắn lịch vào nhắc bảo trì', async () => {
    // Đặt lần lượt: ca này chỉ kiểm lệnh gắn lịch, không phụ thuộc việc đặt lịch cùng lúc.
    const inputs = await bookingInputs();
    const bookingIds: string[] = [];
    for (const [i, customer] of customers.entries())
      bookingIds.push((await send(customer, 'post', '/bookings', inputs[i])).body.id);
    const reminders = await everyone(({ id: userId }) =>
      db.maintenanceReminder.create({
        data: { userId, title: 'Vệ sinh máy lạnh', domain: 'CLEANING', dueDate: new Date() },
      }),
    );
    const responses = await everyone((customer, i) =>
      send(customer, 'patch', '/reminders/' + reminders[i].id, {
        status: 'scheduled',
        bookingId: bookingIds[i],
      }),
    );
    expect(tally(responses)).toEqual({ 200: PEOPLE });
  });

  it('bình luận cùng một bài viết', async () => {
    const author = await createActor(app, 'CUSTOMER');
    const post = await send(author, 'post', '/community/posts', {
      topic: 'DAILY',
      body: 'Nhà mình vừa dọn xong, mọi người góp ý nhé.',
    });
    expect(post.status).toBe(201);
    const responses = await everyone((customer) =>
      send(customer, 'post', `/community/posts/${post.body.id}/comments`, { body: 'Đẹp quá' }),
    );
    expect(tally(responses)).toEqual({ 201: PEOPLE });
  });

  it('nhắn cùng một gian hàng', async () => {
    const seller = await createActor(app, 'CUSTOMER');
    const shop = await db.shop.create({
      data: {
        ownerId: seller.id,
        name: 'Nhà Gọn',
        description: 'Đồ dọn nhà',
        pickup: { line: '12 Lê Lợi', district: 'Quận 1', city: 'TP.HCM' },
        district: 'Quận 1',
      },
    });
    const threads: string[] = [];
    for (const customer of customers) {
      const opened = await send(customer, 'post', '/social/threads', { shopId: shop.id });
      threads.push(opened.body.id);
    }
    const responses = await everyone((customer, i) =>
      send(customer, 'post', `/social/threads/${threads[i]}/messages`, {
        clientMessageId: randomUUID(),
        body: 'Còn hàng không shop?',
      }),
    );
    expect(tally(responses)).toEqual({ 200: PEOPLE });
  });
});
