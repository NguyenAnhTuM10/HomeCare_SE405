/**
 * E2E rút tiền từ Ví (docs/specs/wallet.md mục 3) trên HTTP, PostgreSQL và Redis thật.
 * Trọng tâm: không rút quá số dư kể cả khi gửi cùng lúc, không trả hai lần, và ai được thấy số tài khoản.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  adminWithdrawalListSchema,
  adminWithdrawalSchema,
  orderWalletSchema,
  withdrawalViewSchema,
  type UserRole,
} from '@homecare/shared';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { SELLER_BALANCE, type SellerBalance } from '../src/common/market/seller-balance';

type Actor = { id: string; token: string };
const PASSWORD = 'mat-khau-thu-1';
const ACCOUNT = '0123456789';

describe('Rút tiền từ Ví (e2e)', () => {
  let app: NestExpressApplication, http: Server, db: PrismaService;
  let admin: Actor, otherAdmin: Actor, passwordHash: string;

  const actor = async (role: UserRole = 'CUSTOMER', fullName = 'Nguyễn Minh Khang') => {
    const { id } = await db.user.create({
      data: { email: `${randomUUID()}@example.org`, fullName, passwordHash, role },
    });
    return { id, token: await app.get(TokenService).signAccessToken({ id, role }, randomUUID()) };
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    db = app.get(PrismaService);
    passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
    [admin, otherAdmin] = await Promise.all([actor('ADMIN'), actor('ADMIN')]);
  });
  afterAll(async () => {
    await app?.close();
  });

  const call = (who: Actor, method: 'get' | 'post', path: string, key: string = randomUUID()) =>
    request(http)
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${who.token}`)
      .set('Idempotency-Key', key);
  const walletOf = async (who: Actor) =>
    orderWalletSchema.parse((await call(who, 'get', '/orders/wallet').expect(200)).body);
  const withdraw = (who: Actor, amount: number, extra: object = {}, key?: string) =>
    call(who, 'post', '/orders/wallet/withdrawals', key).send({
      amount,
      bankCode: 'VCB',
      accountNumber: ACCOUNT,
      accountName: 'NGUYEN MINH KHANG',
      password: PASSWORD,
      ...extra,
    });
  const decide = (who: Actor, id: string, action: string, body: object = {}) =>
    call(who, 'post', `/admin/wallet/withdrawals/${id}/${action}`).send(body);

  /** Khách có sẵn tiền hoàn trong ví. */
  const withMoney = async (amount: number) => {
    const who = await actor();
    await db.walletEntry.create({
      data: {
        ownerId: who.id,
        kind: 'REFUND',
        amount,
        title: 'Hoàn tiền lịch HC-1',
        sourceKey: `refund:${randomUUID()}`,
      },
    });
    return who;
  };
  const requested = async (amount: number, balance = amount) => {
    const who = await withMoney(balance);
    const { body } = await withdraw(who, amount).expect(201);
    return { who, id: withdrawalViewSchema.parse(body).id };
  };

  it('giữ tiền ngay, chủ ví chỉ thấy 4 số cuối, admin chuyển khoản xong thì đóng', async () => {
    const { who, id } = await requested(150_000, 200_000);
    const wallet = await walletOf(who);
    expect(wallet.available).toBe(50_000);
    expect(wallet.refunds.available).toBe(200_000);
    expect(wallet.withdrawals).toEqual([
      expect.objectContaining({ id, amount: 150_000, status: 'PENDING', accountLast4: '6789' }),
    ]);
    expect(wallet.entries[0]).toMatchObject({ kind: 'WITHDRAWAL', amount: -150_000 });
    expect(JSON.stringify(wallet)).not.toContain(ACCOUNT);

    // Chưa nhận xử lý thì admin cũng chỉ thấy 4 số cuối và chưa quyết định được.
    const listed = async (as: Actor) =>
      adminWithdrawalListSchema
        .parse((await call(as, 'get', '/admin/wallet/withdrawals').expect(200)).body)
        .find((row) => row.id === id)!;
    expect(await listed(admin)).toMatchObject({
      accountNumber: null,
      claim: null,
      ownerName: 'Nguyễn Minh Khang',
    });
    await decide(admin, id, 'pay', { reference: 'FT0001' }).expect(409);

    const claimed = adminWithdrawalSchema.parse(
      (await decide(admin, id, 'claim').expect(200)).body,
    );
    expect(claimed).toMatchObject({ accountNumber: ACCOUNT, claim: { adminId: admin.id } });
    expect((await listed(otherAdmin)).accountNumber).toBeNull();
    // Admin khác không nhận chồng, không trả tiền, không từ chối thay.
    await decide(otherAdmin, id, 'claim').expect(409);
    await decide(otherAdmin, id, 'pay', { reference: 'FT0002' }).expect(409);
    await decide(otherAdmin, id, 'reject', { note: 'Thử' }).expect(409);

    const reference = `FT-${randomUUID().slice(0, 8)}`;
    await decide(admin, id, 'pay', { reference }).expect(200);
    await decide(admin, id, 'pay', { reference }).expect(200);
    await decide(admin, id, 'reject', { note: 'Đổi ý' }).expect(409);

    const after = await walletOf(who);
    expect(after.available).toBe(50_000);
    expect(after.withdrawals[0]).toMatchObject({ status: 'PAID', reference });
    // Xong việc thì xóa số tài khoản đầy đủ; audit và sự kiện cũng không có.
    const row = await db.walletWithdrawal.findUniqueOrThrow({ where: { id } });
    expect(row.accountNumber).toBeNull();
    const [audits, events] = await Promise.all([
      db.auditLog.findMany({ where: { entityId: id } }),
      db.outboxEvent.findMany({ where: { aggregateId: id } }),
    ]);
    expect(audits.map(({ action }) => action).sort()).toEqual([
      'wallet.withdrawal_claimed',
      'wallet.withdrawal_paid',
      'wallet.withdrawal_requested',
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ ownerId: who.id, amount: 150_000, status: 'PAID' });
    expect(JSON.stringify([audits, events])).not.toContain(ACCOUNT);
  });

  it('gửi cùng lúc hay gửi trùng đều chỉ giữ tiền một lần, không rút quá số dư', async () => {
    const who = await withMoney(100_000);
    const race = await Promise.all([1, 2, 3].map(() => withdraw(who, 80_000)));
    expect(race.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
    expect((await walletOf(who)).available).toBe(20_000);

    const again = await withMoney(100_000);
    const key = randomUUID();
    const first = await withdraw(again, 100_000, {}, key).expect(201);
    const replay = await withdraw(again, 100_000, {}, key).expect(201);
    expect(replay.body.id).toBe(first.body.id);
    expect((await walletOf(again)).available).toBe(0);

    const poor = await withMoney(50_000);
    const tooMuch = await withdraw(poor, 50_001).expect(409);
    expect(tooMuch.body.code).toBe('WITHDRAWAL_INSUFFICIENT');
    await withdraw(poor, 9_999).expect(400);
    await withdraw(poor, 20_000, { accountNumber: '12ab' }).expect(400);
    await withdraw(poor, 20_000, { bankCode: 'XXX' }).expect(400);
    await withdraw(poor, 20_000, { ownerId: who.id }).expect(400);
    expect((await walletOf(poor)).available).toBe(50_000);
  });

  it('từ chối thì trả lại đúng một lần và rút tiếp được', async () => {
    const { who, id } = await requested(70_000);
    await decide(admin, id, 'claim').expect(200);
    const note = 'Sai tên chủ tài khoản';
    const both = await Promise.all([1, 2].map(() => decide(admin, id, 'reject', { note })));
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    const wallet = await walletOf(who);
    expect(wallet.available).toBe(70_000);
    expect(wallet.withdrawals[0]).toMatchObject({ status: 'REJECTED', note });
    expect(wallet.entries.map(({ amount }) => amount).sort((a, b) => a - b)).toEqual([
      -70_000, 70_000, 70_000,
    ]);
    await decide(admin, id, 'pay', { reference: 'FT-MUON' }).expect(409);
    await withdraw(who, 70_000).expect(201);
  });

  it('một mã giao dịch không dùng cho hai yêu cầu; bỏ nhận muộn không xóa lượt của người sau', async () => {
    const [a, b] = [await requested(20_000), await requested(20_000)];
    const reference = `FT-${randomUUID().slice(0, 8)}`;
    const first = (await decide(admin, a.id, 'claim').expect(200)).body;
    await decide(admin, a.id, 'pay', { reference }).expect(200);
    expect(first.accountNumber).toBe(ACCOUNT);

    const mine = (await decide(admin, b.id, 'claim').expect(200)).body.claim;
    await decide(admin, b.id, 'pay', { reference }).expect(409);
    const release = { note: 'Hết ca', claimedAt: mine.claimedAt };
    await decide(otherAdmin, b.id, 'release', release).expect(200);
    await decide(otherAdmin, b.id, 'claim').expect(200);
    await decide(admin, b.id, 'release', release).expect(409);
    const row = await db.walletWithdrawal.findUniqueOrThrow({ where: { id: b.id } });
    expect(row.claimedBy).toBe(otherAdmin.id);
  });

  it('sai mật khẩu không giữ tiền, sai 5 lần thì khóa tạm riêng người đó', async () => {
    const [who, other] = await Promise.all([withMoney(60_000), withMoney(60_000)]);
    for (let attempt = 0; attempt < 5; attempt++) {
      const { body } = await withdraw(who, 10_000, { password: 'sai' }).expect(400);
      expect(body.code).toBe('AUTH_CURRENT_PASSWORD_INVALID');
    }
    await withdraw(who, 10_000).expect(429);
    expect((await walletOf(who)).available).toBe(60_000);
    await withdraw(other, 10_000).expect(201);

    // Đoán hàng loạt cùng lúc cũng chỉ được kiểm 5 lượt.
    const target = await withMoney(60_000);
    const guesses = await Promise.all(
      Array.from({ length: 12 }, (_, i) => withdraw(target, 10_000, { password: `doan-${i}` })),
    );
    const statuses = guesses.map(({ status }) => status);
    expect(statuses.filter((status) => status === 400)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(7);
  });

  it('chặn sai vai trò và thiếu khóa chống gửi trùng', async () => {
    const { who, id } = await requested(10_000);
    await call(who, 'get', '/admin/wallet/withdrawals').expect(403);
    for (const action of ['claim', 'release', 'pay', 'reject'])
      await decide(who, id, action).expect(403);
    await withdraw(admin, 10_000).expect(403);
    await request(http).get('/api/v1/orders/wallet').expect(401);
    await request(http)
      .post('/api/v1/orders/wallet/withdrawals')
      .set('Authorization', `Bearer ${who.token}`)
      .send({})
      .expect(400);
    await decide(admin, randomUUID(), 'claim').expect(404);
  });

  it('người bán đã rút hết rồi phát sinh phí trả hàng thì tính là đang nợ', async () => {
    const seller = await actor();
    const order = await db.order.create({
      data: {
        buyerId: admin.id,
        total: 100_000,
        holdUntil: new Date(),
        idempotencyKey: randomUUID(),
        fingerprint: randomUUID(),
        address: {},
        orderPayment: {
          create: {
            amount: 100_000,
            status: 'SUCCEEDED',
            provider: 'mock-vnpay',
            txnRef: randomUUID(),
            expiresAt: new Date(),
            paymentUrl: 'https://example.org',
          },
        },
        sellerOrders: {
          create: {
            sellerId: seller.id,
            channel: 'SHOP',
            subtotal: 100_000,
            shipping: 0,
            protection: 0,
            platformFee: 0,
            sellerNet: 100_000,
            total: 100_000,
            status: 'COMPLETED',
          },
        },
      },
      include: { orderPayment: true, sellerOrders: true },
    });
    const post = (debit: 'ESCROW' | 'SELLER', credit: 'SELLER' | 'CARRIER', amount: number) =>
      db.orderLedgerEntry.create({
        data: {
          paymentId: order.orderPayment!.id,
          sellerOrderId: order.sellerOrders[0].id,
          sourceKey: randomUUID(),
          ownerId: seller.id,
          debit,
          credit,
          amount,
        },
      });
    const balance = () => app.get<SellerBalance>(SELLER_BALANCE).balanceOf(seller.id);
    await post('ESCROW', 'SELLER', 100_000);
    await withdraw(seller, 100_000).expect(201);
    expect(await balance()).toBe(0);
    await post('SELLER', 'CARRIER', 30_000);
    expect(await balance()).toBe(-30_000);
    expect((await walletOf(seller)).available).toBe(-30_000);
  });
});
