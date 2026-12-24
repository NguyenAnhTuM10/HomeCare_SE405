import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { AddressView, AuthResponse, PaymentMethodView, ProfileView } from '@homecare/shared';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { PasswordService } from '../src/modules/identity/password.service';

const API = '/api/v1';
const PASSWORD = 'Secret123';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const addressBody = (overrides: Record<string, unknown> = {}) => ({
  label: 'Nhà',
  line1: '12 Nguyễn Văn Linh',
  ward: 'Tân Phú',
  district: 'Quận 7',
  city: 'TP.HCM',
  lat: 10.7296123,
  lng: 106.7214987,
  ...overrides,
});

describe('Profile (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;

  const registerCustomer = async (fullName = 'Khách Hồ Sơ') => {
    const email = `profile-${unique()}@example.com`;
    const response = await request(http)
      .post(`${API}/auth/register`)
      .set('x-client-type', 'mobile')
      .send({ fullName, email, password: PASSWORD })
      .expect(201);
    const auth = response.body as AuthResponse;
    return { id: auth.user.id, email, token: auth.accessToken };
  };

  const createTechnician = async () => {
    const email = `profile-tech-${unique()}@homecare.test`;
    await prisma.user.create({
      data: {
        email,
        fullName: 'Kỹ thuật viên kiểm thử',
        role: 'TECHNICIAN',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
        technicianProfile: { create: {} },
      },
    });
    const auth = await request(http)
      .post(`${API}/auth/login`)
      .set('x-client-type', 'mobile')
      .send({ identifier: email, password: PASSWORD })
      .expect(200);
    return (auth.body as AuthResponse).accessToken;
  };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /addresses/reverse: bản đồ lỗi vẫn 200 với ô null, thiếu đăng nhập hay sai tọa độ bị từ chối', async () => {
    const customer = await registerCustomer();
    const fetchMock = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    try {
      const res = await request(http)
        .get(`${API}/addresses/reverse?lat=10.7296&lng=106.7215`)
        .set(auth(customer.token))
        .expect(200);
      expect(res.body).toEqual({ line1: null, ward: null, district: null, city: null });
    } finally {
      fetchMock.mockRestore();
    }
    await request(http).get(`${API}/addresses/reverse?lat=10&lng=106`).expect(401);
    await request(http)
      .get(`${API}/addresses/reverse?lat=999&lng=106`)
      .set(auth(customer.token))
      .expect(400);
  });

  it('từ chối truy cập ẩn danh', async () => {
    const res = await request(http).get(`${API}/profile`).expect(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
    await request(http).get(`${API}/addresses`).expect(401);
  });

  it('trả hồ sơ của chính người gọi, chưa có địa chỉ thì address = null', async () => {
    const customer = await registerCustomer('Nguyễn Minh Khang');
    const res = await request(http).get(`${API}/profile`).set(auth(customer.token)).expect(200);
    const profile = res.body as ProfileView;
    expect(profile).toMatchObject({
      id: customer.id,
      name: 'Nguyễn Minh Khang',
      email: customer.email,
      phone: null,
      address: null,
    });
    expect(new Date(profile.updatedAt).toISOString()).toBe(profile.updatedAt);
  });

  it('cập nhật tên và số điện thoại, ghi audit + outbox trong một transaction', async () => {
    const customer = await registerCustomer();
    const phone = `090${String(Date.now()).slice(-7)}`;
    const res = await request(http)
      .put(`${API}/profile`)
      .set(auth(customer.token))
      .send({ name: 'Tên Mới', phone, email: customer.email })
      .expect(200);
    expect(res.body).toMatchObject({ id: customer.id, name: 'Tên Mới', phone });

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'profile.updated', entityId: customer.id },
    });
    expect(audit).not.toBeNull();
    const event = await prisma.outboxEvent.findFirst({
      where: { type: 'identity.profile_updated', aggregateId: customer.id },
    });
    expect(event?.payload).toMatchObject({ userId: customer.id, phone });
  });

  it('từ chối đổi email và từ chối số điện thoại của người khác', async () => {
    const first = await registerCustomer();
    const second = await registerCustomer();
    const takenPhone = `090${String(Date.now()).slice(-7)}`;
    await prisma.user.update({ where: { id: second.id }, data: { phone: takenPhone } });

    const changedEmail = await request(http)
      .put(`${API}/profile`)
      .set(auth(first.token))
      .send({ name: first.email, email: `other-${unique()}@example.com` })
      .expect(409);
    expect(changedEmail.body.code).toBe('PROFILE_EMAIL_IMMUTABLE');

    const changedPhone = await request(http)
      .put(`${API}/profile`)
      .set(auth(first.token))
      .send({ name: 'Tên Khác', phone: takenPhone.replace(/^0/, '+84') })
      .expect(409);
    expect(changedPhone.body.code).toBe('PROFILE_PHONE_TAKEN');
  });

  it('từ chối trường lạ và dữ liệu sai (zod .strict)', async () => {
    const customer = await registerCustomer();
    const unknown = await request(http)
      .put(`${API}/profile`)
      .set(auth(customer.token))
      .send({ name: 'Hợp Lệ', isAdmin: true })
      .expect(400);
    expect(unknown.body.code).toBe('VALIDATION_FAILED');

    const invalidAddress = await request(http)
      .post(`${API}/addresses`)
      .set(auth(customer.token))
      .send(addressBody({ lat: 200 }))
      .expect(400);
    expect(invalidAddress.body.code).toBe('VALIDATION_FAILED');

    const unknownAddressField = await request(http)
      .post(`${API}/addresses`)
      .set(auth(customer.token))
      .send({ ...addressBody(), userId: '00000000-0000-7000-8000-000000000000' })
      .expect(400);
    expect(unknownAddressField.body.code).toBe('VALIDATION_FAILED');
  });

  it('tạo địa chỉ có toạ độ: địa chỉ đầu tiên thành mặc định và hiện trong hồ sơ', async () => {
    const customer = await registerCustomer('Trần Hà Linh');
    const created = await request(http)
      .post(`${API}/addresses`)
      .set(auth(customer.token))
      .send(addressBody())
      .expect(201);
    const address = created.body as AddressView;
    expect(address).toMatchObject({
      label: 'Nhà',
      line1: '12 Nguyễn Văn Linh',
      ward: 'Tân Phú',
      district: 'Quận 7',
      city: 'TP.HCM',
      lat: 10.72961,
      lng: 106.7215,
      isDefault: true,
    });

    const profile = await request(http).get(`${API}/profile`).set(auth(customer.token)).expect(200);
    expect((profile.body as ProfileView).address).toBe(
      '12 Nguyễn Văn Linh, Tân Phú, Quận 7, TP.HCM',
    );

    const event = await prisma.outboxEvent.findFirst({
      where: { type: 'profile.address_created', aggregateId: address.id },
    });
    expect(event?.payload).toMatchObject({ userId: customer.id, addressId: address.id });
  });

  it('chỉ liệt kê và sửa địa chỉ của chính mình (IDOR trả 404)', async () => {
    const owner = await registerCustomer();
    const intruder = await registerCustomer();
    const created = await request(http)
      .post(`${API}/addresses`)
      .set(auth(owner.token))
      .send(addressBody())
      .expect(201);
    const address = created.body as AddressView;

    const intruderList = await request(http)
      .get(`${API}/addresses`)
      .set(auth(intruder.token))
      .expect(200);
    expect(intruderList.body).toEqual([]);

    const notFound = await request(http)
      .put(`${API}/addresses/${address.id}`)
      .set(auth(intruder.token))
      .send(addressBody({ label: 'Chiếm đoạt' }))
      .expect(404);
    expect(notFound.body.code).toBe('NOT_FOUND');

    await request(http)
      .put(`${API}/addresses/${address.id}/default`)
      .set(auth(intruder.token))
      .expect(404);
    await request(http)
      .delete(`${API}/addresses/${address.id}`)
      .set(auth(intruder.token))
      .expect(404);

    const ownerList = await request(http)
      .get(`${API}/addresses`)
      .set(auth(owner.token))
      .expect(200);
    expect(ownerList.body).toHaveLength(1);
  });

  it('cập nhật, đổi mặc định và xoá địa chỉ, luôn còn địa chỉ mặc định hợp lệ', async () => {
    const customer = await registerCustomer();
    const first = (
      await request(http).post(`${API}/addresses`).set(auth(customer.token)).send(addressBody())
    ).body as AddressView;
    const second = (
      await request(http)
        .post(`${API}/addresses`)
        .set(auth(customer.token))
        .send(addressBody({ label: 'Văn phòng', line1: '99 Lê Lợi', district: 'Quận 1' }))
    ).body as AddressView;
    expect(second.isDefault).toBe(false);

    const updated = await request(http)
      .put(`${API}/addresses/${second.id}`)
      .set(auth(customer.token))
      .send(
        addressBody({
          label: 'Văn phòng mới',
          line1: '100 Lê Lợi',
          ward: undefined,
          district: 'Quận 1',
        }),
      )
      .expect(200);
    expect(updated.body).toMatchObject({ id: second.id, label: 'Văn phòng mới', isDefault: false });

    const defaulted = await request(http)
      .put(`${API}/addresses/${second.id}/default`)
      .set(auth(customer.token))
      .expect(200);
    expect(defaulted.body).toMatchObject({ id: second.id, isDefault: true });

    const profile = await request(http).get(`${API}/profile`).set(auth(customer.token)).expect(200);
    expect((profile.body as ProfileView).address).toBe('100 Lê Lợi, Quận 1, TP.HCM');

    await request(http)
      .delete(`${API}/addresses/${second.id}`)
      .set(auth(customer.token))
      .expect(204);
    const afterDelete = await request(http)
      .get(`${API}/addresses`)
      .set(auth(customer.token))
      .expect(200);
    expect(afterDelete.body).toMatchObject([{ id: first.id, isDefault: true }]);

    await request(http)
      .delete(`${API}/addresses/${first.id}`)
      .set(auth(customer.token))
      .expect(204);
    const empty = await request(http).get(`${API}/profile`).set(auth(customer.token)).expect(200);
    expect((empty.body as ProfileView).address).toBeNull();
  });

  it('trả 403 khi kỹ thuật viên gọi API địa chỉ/thanh toán của khách', async () => {
    const technicianToken = await createTechnician();
    await request(http).get(`${API}/addresses`).set(auth(technicianToken)).expect(403);
    await request(http).get(`${API}/payment-methods`).set(auth(technicianToken)).expect(403);
    // Hồ sơ cá nhân thì vai trò nào cũng xem được.
    await request(http).get(`${API}/profile`).set(auth(technicianToken)).expect(200);
  });

  it('phương thức thanh toán dựng theo từng khách, không lộ dữ liệu tài khoản mẫu', async () => {
    const first = await registerCustomer('Nguyễn Minh Khang');
    const second = await registerCustomer('Trần Hà Linh');
    const firstMethods = (
      await request(http).get(`${API}/payment-methods`).set(auth(first.token)).expect(200)
    ).body as PaymentMethodView[];
    const secondMethods = (
      await request(http).get(`${API}/payment-methods`).set(auth(second.token)).expect(200)
    ).body as PaymentMethodView[];

    expect(firstMethods.map((method) => method.id)).toEqual(['card', 'wallet', 'bank', 'cash']);
    expect(firstMethods[0]).toMatchObject({
      name: 'Thẻ Visa/Mastercard',
      accountLabel: 'Nguyễn Minh Khang',
      fee: 0,
    });
    expect(secondMethods[0]?.accountLabel).toBe('Trần Hà Linh');
    expect(secondMethods[0]?.detail).not.toContain('Nguyễn Minh Khang');
  });

  it('profile-options trả đúng nhãn tùy chọn thông báo của mock', async () => {
    const customer = await registerCustomer();
    const res = await request(http)
      .get(`${API}/profile-options`)
      .set(auth(customer.token))
      .expect(200);
    expect(res.body.notificationOptions).toEqual([
      'Nhắc lịch trước khi kỹ thuật viên đến',
      'Báo giá sau khi kiểm tra',
      'Cảnh báo đến hạn bảo trì vật dụng',
    ]);
  });
});
