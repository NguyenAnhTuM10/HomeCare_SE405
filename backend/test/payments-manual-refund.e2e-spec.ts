/**
 * E2E HC-127: kiểm hai đường hoàn tiền qua HTTP và PostgreSQL thật.
 * Giả lập cổng ở ranh giới provider để điều khiển khi nào lệnh hoàn trả kết quả.
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { pendingRefundSchema, signVnpParams, type UserRole } from '@homecare/shared';
import { HttpStatus } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { AppConfig } from '../src/common/config/app-config';
import { AppException } from '../src/common/http/app.exception';
import { OutboxService } from '../src/common/outbox/outbox.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenService } from '../src/modules/identity';
import { MockVnpayProvider } from '../src/modules/payments/provider/mock-vnpay.provider';
import { GatewayRefundRejectedError } from '../src/modules/payments/provider/payment-provider';
import { RefundRepository } from '../src/modules/payments/repository/refund.repository';
import { RefundService } from '../src/modules/payments/service/refund.service';

const PATH = '/api/v1/payments/refunds';
const TOTAL = 215_000;
const EARNING = 160_000;
const NOTE = 'Đã chuyển khoản trả khách';
const REASON = 'Hoàn khoản đã thu của khách';
const ago = (ms: number) => new Date(Date.now() - ms);
const transfer = () => ({ reference: `FT-${randomUUID()}`, note: NOTE });
type Actor = { id: string; token: string };

describe('Manual refund (HC-127)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let prisma: PrismaService;
  let serviceId: string;
  let admin: Actor;
  let otherAdmin: Actor;
  let customer: Actor;
  let technician: Actor;
  let slot = Date.now() - 3_600_000;
  let transactionNo = 127_000_000;

  // Tạo token thật để kiểm quyền qua guard, đồng thời dùng chính ID đó trong audit.
  const actor = async (role: UserRole): Promise<Actor> => {
    const { id } = await prisma.user.create({
      data: {
        email: `hc127-${randomUUID()}@example.com`,
        fullName: 'HC127 test',
        passwordHash: 'unused',
        role,
      },
    });
    return { id, token: await app.get(TokenService).signAccessToken({ id, role }, randomUUID()) };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    http = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    admin = await actor('ADMIN');
    otherAdmin = await actor('ADMIN');
    customer = await actor('CUSTOMER');
    technician = await actor('TECHNICIAN');
    await prisma.technicianProfile.create({
      data: { userId: technician.id, skills: ['CLEANING'], serviceAreas: [] },
    });
    const service = await prisma.service.create({
      data: {
        code: `hc127-${randomUUID()}`,
        domain: 'CLEANING',
        title: 'Vệ sinh',
        description: 'Kiểm hoàn thủ công',
        basePrice: 200_000,
        durationMin: 60,
      },
    });
    serviceId = service.id;
  });

  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    await app?.close();
  });

  // Seed khoản đã thu và (khi cần) thu nhập đã giải ngân để kiểm bút toán thu hồi.
  const paidBooking = async ({ cash = false, earning = false } = {}) => {
    const scheduledEnd = new Date(slot);
    slot -= 3_600_000;
    const booking = await prisma.booking.create({
      data: {
        code: `HC127-${randomUUID()}`,
        customerId: customer.id,
        technicianId: technician.id,
        serviceId,
        addressSnapshot: {},
        lat: 10.78,
        lng: 106.7,
        scheduledStart: new Date(slot),
        scheduledEnd,
        subtotal: 200_000,
        platformFee: 15_000,
        total: TOTAL,
        status: 'COMPLETED',
        paymentStatus: 'PAID',
      },
    });
    const payment = await prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount: TOTAL,
        method: cash ? 'CASH' : 'GATEWAY',
        provider: cash ? 'cash' : 'mock-vnpay',
        status: 'SUCCEEDED',
        txnRef: `HC127${randomUUID().replaceAll('-', '').slice(0, 20)}`,
        providerTxnNo: cash ? null : String(++transactionNo),
        paidAt: scheduledEnd,
        expiresAt: new Date(slot + 15 * 60_000),
      },
    });
    if (earning) {
      await prisma.technicianLedgerEntry.create({
        data: {
          bookingId: booking.id,
          paymentId: payment.id,
          technicianId: technician.id,
          sourceKey: `payment.succeeded:${payment.id}`,
          kind: 'EARNING',
          status: 'AVAILABLE',
          amount: EARNING,
          availableAt: scheduledEnd,
          releasedAt: scheduledEnd,
        },
      });
    }
    return { booking, payment };
  };

  // Tuổi được đặt trực tiếp để kiểm cửa sổ nhận mà không chờ đồng hồ thật.
  const pending = async ({
    cash = false,
    earning = false,
    status = 'PENDING',
    createdAt = ago(300_000),
  }: {
    cash?: boolean;
    earning?: boolean;
    status?: 'PENDING' | 'FAILED' | 'SUCCEEDED';
    createdAt?: Date;
  } = {}) => {
    const context = await paidBooking({ cash, earning });
    const refund = await prisma.refund.create({
      data: {
        paymentId: context.payment.id,
        amount: TOTAL,
        reason: REASON,
        status,
        createdAt,
        recoverTechnician: earning,
        succeededAt: status === 'SUCCEEDED' ? new Date() : null,
      },
    });
    return { ...context, refund };
  };

  // Chỉ xác nhận và gửi lệnh qua cổng cần khóa idempotency.
  const manual = (
    id: string,
    action: 'claim' | 'release' | 'confirm',
    who: Actor | null,
    body?: object,
  ) => {
    const suffix = action === 'confirm' ? '' : `/${action}`;
    const call = request(http).post(`${PATH}/${id}/manual${suffix}`);
    if (who) call.auth(who.token, { type: 'bearer' });
    if (action === 'confirm') call.set('Idempotency-Key', randomUUID());
    if (body) call.send(body);
    return call;
  };
  const claim = (id: string, who = admin) => manual(id, 'claim', who);
  const confirm = (id: string, body: object = transfer(), who = admin) =>
    manual(id, 'confirm', who, body);
  // Người bỏ nhận gửi kèm giờ nhận họ đang thấy; đọc trước để ca chạy đua gửi hai lệnh cùng lúc.
  const seenClaim = async (id: string) =>
    ((await saved(id)).manualClaimedAt ?? new Date(0)).toISOString();
  const releaseSeen = (id: string, claimedAt: string, note: string, who = otherAdmin) =>
    manual(id, 'release', who, { note, claimedAt });
  const release = async (id: string, { note }: { note: string }, who = otherAdmin) =>
    releaseSeen(id, await seenClaim(id), note, who);
  const sendToGateway = (bookingId: string, key: string) =>
    request(http)
      .post(PATH)
      .auth(admin.token, { type: 'bearer' })
      .set('Idempotency-Key', key)
      .send({ bookingId, amount: TOTAL, reason: REASON });
  const options = [
    ['claim', undefined],
    ['release', { note: 'Bỏ nhận để xử lý lại', claimedAt: new Date(0).toISOString() }],
    ['confirm', transfer()],
  ] as const;

  const saved = (id: string) => prisma.refund.findUniqueOrThrow({ where: { id } });
  const paymentRow = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });
  const audits = (id: string, action?: string) =>
    prisma.auditLog.findMany({ where: { entityId: id, action } });
  const successEvents = (id: string) =>
    prisma.outboxEvent.findMany({ where: { aggregateId: id, type: 'refund.succeeded' } });
  const recoveries = (paymentId: string) =>
    prisma.technicianLedgerEntry.findMany({ where: { paymentId, kind: 'REFUND_RECOVERY' } });
  const assertError = (response: Response, status: number, code: string) => {
    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({ code });
  };

  // Provider không ném lỗi mạng thô mà đổi thành 503 (chưa rõ kết quả), nên giả lập đúng lỗi đó.
  const timedOut = async () => {
    const context = await paidBooking();
    const key = randomUUID();
    const gateway = jest
      .spyOn(app.get(MockVnpayProvider), 'refund')
      .mockRejectedValueOnce(
        new AppException(
          'DEPENDENCY_UNAVAILABLE',
          'Cổng không trả lời',
          HttpStatus.SERVICE_UNAVAILABLE,
        ),
      )
      .mockResolvedValue('gateway-refund-ok');
    assertError(await sendToGateway(context.booking.id, key), 503, 'DEPENDENCY_UNAVAILABLE');
    expect(gateway).toHaveBeenCalledTimes(1);
    const refund = await prisma.refund.findFirstOrThrow({
      where: { paymentId: context.payment.id },
    });
    expect(refund.status).toBe('PENDING');
    await prisma.refund.update({
      where: { id: refund.id },
      data: { gatewayRequestedAt: ago(300_000) },
    });
    gateway.mockClear();
    return { ...context, key, refund, gateway };
  };

  // Sau khi nhận, cùng khóa cũ phải báo chưa chốt và giữ quyền xử lý của admin.
  it('A1 blocks a gateway retry after a manual claim', async () => {
    const { booking, refund, key, gateway } = await timedOut();
    await claim(refund.id).expect(200);
    const before = await saved(refund.id);
    assertError(await sendToGateway(booking.id, key), 503, 'DEPENDENCY_UNAVAILABLE');
    expect(before).toMatchObject({ status: 'PENDING', manualClaimedBy: admin.id });
    expect(await saved(refund.id)).toEqual(before);
    expect(gateway).not.toHaveBeenCalled();
  });

  // Hai phía của mốc một phút cho biết tuổi lần gửi được dùng khi nhận.
  it('A3 refuses a gateway request aged 59 seconds and accepts one aged 61 seconds', async () => {
    const { refund } = await pending();
    const where = { id: refund.id };
    await prisma.refund.update({ where, data: { gatewayRequestedAt: ago(59_000) } });
    assertError(await claim(refund.id), 409, 'CONFLICT');
    expect(await saved(refund.id)).toMatchObject({ manualClaimedBy: null, manualClaimedAt: null });
    expect(await audits(refund.id)).toEqual([]);

    await prisma.refund.update({ where, data: { gatewayRequestedAt: ago(61_000) } });
    await claim(refund.id).expect(200);
    expect(await saved(refund.id)).toMatchObject({ manualClaimedBy: admin.id });
  });

  // Khoản cũ vừa gửi lại vẫn phải chờ; khi chưa gửi thì lấy tuổi lúc tạo khoản.
  it('A4 prefers the latest gateway request and falls back to the refund creation time', async () => {
    const { refund } = await pending();
    const where = { id: refund.id };
    await prisma.refund.update({ where, data: { gatewayRequestedAt: new Date() } });
    assertError(await claim(refund.id), 409, 'CONFLICT');
    await prisma.refund.update({
      where,
      data: { gatewayRequestedAt: null, createdAt: new Date() },
    });
    assertError(await claim(refund.id), 409, 'CONFLICT');
    expect(await audits(refund.id)).toEqual([]);
    await prisma.refund.update({ where, data: { createdAt: ago(300_000) } });
    await claim(refund.id).expect(200);
  });

  // Promise báo khi đã vào cổng; chỉ trả kết quả sau khi HTTP nhận xử lý đã phản hồi.
  it('A5 rejects a claim while the gateway request is in flight', async () => {
    const { booking, refund, key, gateway } = await timedOut();
    let notifyEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      notifyEntered = resolve;
    });
    let finishGateway!: (reference: string) => void;
    const answer = new Promise<string>((resolve) => {
      finishGateway = resolve;
    });
    gateway.mockImplementationOnce(() => {
      notifyEntered();
      return answer;
    });
    const retry = sendToGateway(booking.id, key).then((response) => response);
    try {
      // Nếu retry trả sớm, test thất bại ngay thay vì đợi promise báo vào cổng vô hạn.
      expect(await Promise.race([entered, retry])).toBeUndefined();
      assertError(await claim(refund.id).timeout({ deadline: 5000 }), 409, 'CONFLICT');
      expect(await saved(refund.id)).toMatchObject({ status: 'PENDING', manualClaimedBy: null });
    } finally {
      finishGateway('gateway-refund-ok');
      await retry;
    }
    const response = await retry;
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ destination: 'GATEWAY' });
    expect(await saved(refund.id)).toMatchObject({ status: 'SUCCEEDED' });
    expect(gateway).toHaveBeenCalledTimes(1);
  });

  // Lặp cuộc đua trên năm khoản khác nhau để không dùng lại khóa hoặc kết quả.
  it('A6 keeps claiming and gateway retry mutually exclusive in five races', async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const { booking, refund, key, gateway } = await timedOut();
      try {
        const [claimed, retried] = await Promise.all([
          claim(refund.id),
          sendToGateway(booking.id, key),
        ]);
        if (claimed.status === 200) {
          assertError(retried, 503, 'DEPENDENCY_UNAVAILABLE');
          expect(gateway).not.toHaveBeenCalled();
          expect(await saved(refund.id)).toMatchObject({
            status: 'PENDING',
            manualClaimedBy: admin.id,
          });
        } else {
          expect(claimed.status).toBe(409);
          expect(retried.status).toBe(201);
          expect(gateway).toHaveBeenCalledTimes(1);
          expect(await saved(refund.id)).toMatchObject({
            status: 'SUCCEEDED',
            manualClaimedBy: null,
          });
        }
      } finally {
        gateway.mockRestore();
      }
    }
  });

  // Hai admin tranh cùng một khoản; người thắng gửi lại không ghi đè thời điểm đã lưu.
  it('A7 gives a racing claim to one admin and replays it without another audit', async () => {
    const { refund } = await pending();
    const results = await Promise.all([claim(refund.id), claim(refund.id, otherAdmin)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const winnerIndex = results.findIndex(({ status }) => status === 200);
    const winner = [admin, otherAdmin][winnerIndex];
    assertError(results[1 - winnerIndex], 409, 'CONFLICT');
    const first = pendingRefundSchema.parse(results[winnerIndex].body);
    expect(first.manualClaim).toEqual({ adminId: winner.id, claimedAt: expect.any(String) });
    // Người đang giữ gọi lại vẫn được dù mốc gửi còn mới: luật người nhận xét trước luật một phút.
    await prisma.refund.update({
      where: { id: refund.id },
      data: { gatewayRequestedAt: new Date() },
    });
    const replay = pendingRefundSchema.parse((await claim(refund.id, winner).expect(200)).body);
    expect(replay.manualClaim).toEqual(first.manualClaim);
    expect(await saved(refund.id)).toMatchObject({
      manualClaimedBy: winner.id,
      manualClaimedAt: new Date(first.manualClaim!.claimedAt),
    });
    expect(await audits(refund.id, 'refund.manual_claimed')).toMatchObject([
      { actorId: winner.id },
    ]);
  });

  // So ảnh chụp DB của từng lần bị từ chối để phát hiện ghi tiền hoặc thay chủ nhận.
  it('A8 refuses confirmation without a claim or by another admin without changing data', async () => {
    const { payment, refund } = await pending({ earning: true });
    const unclaimed = await saved(refund.id);
    assertError(await confirm(refund.id), 409, 'REFUND_NOT_ALLOWED');
    expect(await saved(refund.id)).toEqual(unclaimed);
    expect(await audits(refund.id)).toEqual([]);
    await claim(refund.id).expect(200);
    const claimed = await saved(refund.id);
    assertError(await confirm(refund.id, transfer(), otherAdmin), 409, 'CONFLICT');
    expect(await saved(refund.id)).toEqual(claimed);
    expect(await paymentRow(payment.id)).toEqual(payment);
    expect(await recoveries(payment.id)).toEqual([]);
    expect(await successEvents(refund.id)).toEqual([]);
    expect(await audits(refund.id, 'refund.manually_confirmed')).toEqual([]);
  });

  // Body không được điều khiển số tiền, và hoàn đủ đi cùng bút toán, audit và outbox.
  it('A9 confirms the stored amount by bank transfer and records recovery and outbox', async () => {
    const { payment, refund } = await pending({ earning: true });
    const gateway = jest
      .spyOn(app.get(MockVnpayProvider), 'refund')
      .mockResolvedValue('unexpected-gateway-refund');
    await claim(refund.id).expect(200);
    const claimed = await saved(refund.id);
    const body = transfer();
    assertError(await confirm(refund.id, { ...body, amount: 1 }), 400, 'VALIDATION_FAILED');
    expect(await saved(refund.id)).toEqual(claimed);

    expect((await confirm(refund.id, body).expect(201)).body).toMatchObject({
      refundId: refund.id,
      amount: TOTAL,
      destination: 'BANK_TRANSFER',
    });
    expect(await saved(refund.id)).toMatchObject({
      status: 'SUCCEEDED',
      manualClaimedBy: admin.id,
      manualClaimedAt: claimed.manualClaimedAt,
    });
    expect(await paymentRow(payment.id)).toMatchObject({ status: 'REFUNDED' });
    expect(await recoveries(payment.id)).toMatchObject([{ amount: -EARNING, status: 'AVAILABLE' }]);
    expect(await audits(refund.id, 'refund.manually_confirmed')).toMatchObject([
      { actorId: admin.id, metadata: body },
    ]);
    expect(await successEvents(refund.id)).toMatchObject([
      { payload: { refundId: refund.id, amount: TOTAL } },
    ]);
    expect(gateway).not.toHaveBeenCalled();
  });

  // Lỗi ở lúc ghi outbox phải rollback mọi ghi trước đó, kể cả bút toán thu hồi.
  it('A10 rolls back the manual confirmation when success outbox writing fails', async () => {
    const { payment, refund } = await pending({ earning: true });
    await claim(refund.id).expect(200);
    const before = await saved(refund.id);
    const ledger = () =>
      prisma.technicianLedgerEntry.findMany({ where: { paymentId: payment.id } });
    const originalLedger = await ledger();
    const outbox = app.get(OutboxService);
    const enqueue = outbox.enqueue.bind(outbox);
    const failure = jest.spyOn(outbox, 'enqueue').mockImplementation((tx, event) => {
      if (event.aggregateId === refund.id && event.type === 'refund.succeeded') {
        return Promise.reject(new Error('Outbox write failed'));
      }
      return enqueue(tx, event);
    });
    await confirm(refund.id).expect(500);
    expect(failure).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ aggregateId: refund.id, type: 'refund.succeeded' }),
    );
    expect(await saved(refund.id)).toEqual(before);
    expect(await paymentRow(payment.id)).toEqual(payment);
    expect(await ledger()).toEqual(originalLedger);
    expect(await audits(refund.id, 'refund.manually_confirmed')).toEqual([]);
    expect(await successEvents(refund.id)).toEqual([]);
  });

  // Hai khoản khác nhau xác nhận cùng mã để kiểm ràng buộc duy nhất xuyên khoản.
  it('A11 commits only one of two concurrent confirmations with the same reference', async () => {
    const first = await pending({ earning: true });
    const second = await pending({ earning: true });
    await claim(first.refund.id).expect(200);
    await claim(second.refund.id, otherAdmin).expect(200);
    const body = transfer();
    const results = await Promise.all([
      confirm(first.refund.id, body),
      confirm(second.refund.id, body, otherAdmin),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const loserIndex = results.findIndex(({ status }) => status === 409);
    assertError(results[loserIndex], 409, 'CONFLICT');
    const loser = [first, second][loserIndex];
    const winner = [first, second][1 - loserIndex];
    expect(await saved(loser.refund.id)).toMatchObject({ status: 'PENDING' });
    expect(await paymentRow(loser.payment.id)).toEqual(loser.payment);
    expect(await recoveries(loser.payment.id)).toEqual([]);
    expect(await successEvents(loser.refund.id)).toEqual([]);
    expect(await saved(winner.refund.id)).toMatchObject({ status: 'SUCCEEDED' });
    expect(await recoveries(winner.payment.id)).toHaveLength(1);
  });

  // Dùng khóa mới để kiểm idempotency theo mã chuyển khoản, kể cả với admin khác.
  it('A12 replays the transfer reference across admins and rejects a different reference', async () => {
    const { refund } = await pending();
    await claim(refund.id).expect(200);
    const body = transfer();
    const original = await confirm(refund.id, body).expect(201);
    const before = await saved(refund.id);
    const auditCount = () => prisma.auditLog.count({ where: { entityId: refund.id } });
    const eventCount = () => prisma.outboxEvent.count({ where: { aggregateId: refund.id } });
    const counts = await Promise.all([auditCount(), eventCount()]);
    const replay = await confirm(
      refund.id,
      { ...body, note: 'Ghi chú gửi lại' },
      otherAdmin,
    ).expect(201);
    expect(replay.body).toEqual(original.body);
    assertError(await confirm(refund.id, transfer(), otherAdmin), 409, 'REFUND_NOT_ALLOWED');
    expect(await saved(refund.id)).toEqual(before);
    expect(await Promise.all([auditCount(), eventCount()])).toEqual(counts);
    expect(await audits(refund.id, 'refund.manually_confirmed')).toHaveLength(1);
    expect(await successEvents(refund.id)).toHaveLength(1);
  });

  // Bỏ nhận không cần đúng chủ nhận và phải mở lại đường retry bằng khóa ban đầu.
  it('A13 releases another admin’s claim and reopens the gateway retry', async () => {
    const { booking, refund, key, gateway } = await timedOut();
    await claim(refund.id).expect(200);
    const note = 'Đã kiểm tra chưa chuyển khoản';
    const released = await release(refund.id, { note });
    expect(released.status).toBe(200);
    expect(released.body).toMatchObject({ manualClaim: null });
    expect(await saved(refund.id)).toMatchObject({ manualClaimedBy: null, manualClaimedAt: null });
    expect(await audits(refund.id, 'refund.manual_released')).toMatchObject([
      { actorId: otherAdmin.id, metadata: { note } },
    ]);
    assertError(await confirm(refund.id), 409, 'REFUND_NOT_ALLOWED');
    expect(gateway).not.toHaveBeenCalled();
    await sendToGateway(booking.id, key).expect(201);
    expect(gateway).toHaveBeenCalledTimes(1);
  });

  // Kiểm trạng thái chưa nhận và bộ body sai riêng để lỗi nghiệp vụ không che lỗi validation.
  it('A14 rejects release without a claim and validates the release note', async () => {
    const { refund } = await pending();
    assertError(await release(refund.id, { note: NOTE }), 409, 'REFUND_NOT_ALLOWED');
    expect(await audits(refund.id)).toEqual([]);
    await claim(refund.id).expect(200);
    const claimedAt = await seenClaim(refund.id);
    for (const body of [
      {},
      { note: NOTE },
      { claimedAt },
      { note: '   ', claimedAt },
      { note: 'x'.repeat(501), claimedAt },
      { note: NOTE, claimedAt: 'hôm qua' },
      { note: NOTE, claimedAt, extra: true },
    ]) {
      assertError(await manual(refund.id, 'release', otherAdmin, body), 400, 'VALIDATION_FAILED');
    }
    expect(await saved(refund.id)).toMatchObject({ status: 'PENDING', manualClaimedBy: admin.id });
    expect(await audits(refund.id, 'refund.manual_released')).toEqual([]);
  });

  // Mỗi nhánh thắng phải có cặp HTTP và dữ liệu DB tương ứng sau khi hai lệnh cùng kết thúc.
  it('A15 serializes release against confirmation', async () => {
    const { refund } = await pending();
    await claim(refund.id).expect(200);
    const claimedAt = await seenClaim(refund.id);
    const [released, confirmed] = await Promise.all([
      releaseSeen(refund.id, claimedAt, 'Đã kiểm tra chưa chuyển khoản'),
      confirm(refund.id),
    ]);
    if (released.status === 200) {
      assertError(confirmed, 409, 'REFUND_NOT_ALLOWED');
      expect(await saved(refund.id)).toMatchObject({ status: 'PENDING', manualClaimedBy: null });
      expect(await successEvents(refund.id)).toEqual([]);
    } else {
      assertError(released, 409, 'REFUND_NOT_ALLOWED');
      expect(confirmed.status).toBe(201);
      expect(await saved(refund.id)).toMatchObject({
        status: 'SUCCEEDED',
        manualClaimedBy: admin.id,
      });
      expect(await successEvents(refund.id)).toHaveLength(1);
    }
  });

  // Cả ba route phải từ chối trạng thái cuối, tiền mặt và ID không tồn tại.
  it('A16 rejects manual actions for closed or cash refunds and unknown ids', async () => {
    const cases = await Promise.all([
      pending({ status: 'SUCCEEDED' }),
      pending({ status: 'FAILED' }),
      pending({ cash: true }),
    ]);
    // Có người nhận hợp lệ thì lỗi chỉ còn do trạng thái hoặc phương thức, không phải do chưa ai nhận.
    await prisma.refund.updateMany({
      where: { id: { in: cases.map(({ refund }) => refund.id) } },
      data: { manualClaimedBy: admin.id, manualClaimedAt: new Date(0) },
    });
    for (const [action, body] of options) {
      for (const { refund } of cases) {
        assertError(await manual(refund.id, action, admin, body), 409, 'REFUND_NOT_ALLOWED');
      }
      assertError(await manual(randomUUID(), action, admin, body), 404, 'NOT_FOUND');
    }
  });

  // Giữ body hợp lệ để xác thực chặn trước mọi thay đổi ở cả ba route.
  it('A17 requires an admin token on all manual refund routes', async () => {
    const { refund } = await pending();
    for (const [action, body] of options) {
      assertError(await manual(refund.id, action, null, body), 401, 'UNAUTHENTICATED');
      for (const who of [customer, technician]) {
        assertError(await manual(refund.id, action, who, body), 403, 'FORBIDDEN');
      }
    }
    expect(await saved(refund.id)).toEqual(refund);
  });

  // Hai mốc cách nhau rõ ràng và query danh sách thật để kiểm hình dạng claim và thứ tự trả về.
  it('A18 lists pending refunds oldest first with a claim or explicit null', async () => {
    const { refund: newer } = await pending({ createdAt: new Date('2020-01-02T00:00:00Z') });
    const { refund: older } = await pending({ createdAt: new Date('2020-01-01T00:00:00Z') });
    const claimed = pendingRefundSchema.parse((await claim(older.id).expect(200)).body);
    expect(claimed.manualClaim).toEqual({ adminId: admin.id, claimedAt: expect.any(String) });
    const result = await request(http)
      .get(`${PATH}/pending`)
      .auth(admin.token, { type: 'bearer' })
      .expect(200);
    const rows = pendingRefundSchema.array().parse(result.body);
    expect(rows.filter(({ refundId }) => [older.id, newer.id].includes(refundId))).toMatchObject([
      { refundId: older.id, manualClaim: claimed.manualClaim },
      { refundId: newer.id, manualClaim: null },
    ]);
  });

  // --- Kịch bản bổ sung của phiên chính sau khi đọc code ---

  const amountOf = async (id: string) => (await saved(id)).amount;
  const refundOf = (bookingId: string, amount: number, key: string = randomUUID()) =>
    request(http)
      .post(PATH)
      .auth(admin.token, { type: 'bearer' })
      .set('Idempotency-Key', key)
      .send({ bookingId, amount, reason: REASON });
  const confirmWithKey = (id: string, body: object, key: string) =>
    request(http)
      .post(`${PATH}/${id}/manual`)
      .auth(admin.token, { type: 'bearer' })
      .set('Idempotency-Key', key)
      .send(body);

  // Lệnh cổng đang treo nhưng mốc gửi đã quá một phút, như khi tiến trình bị dừng lâu.
  const stalledGateway = async () => {
    const context = await timedOut();
    let settle!: { resolve: (reference: string) => void; reject: (error: Error) => void };
    const entered = new Promise<void>((notify) => {
      context.gateway.mockImplementationOnce(() => {
        notify();
        return new Promise<string>((resolve, reject) => (settle = { resolve, reject }));
      });
    });
    const retry = sendToGateway(context.booking.id, context.key).then((response) => response);
    await Promise.race([entered, retry]);
    await prisma.refund.update({
      where: { id: context.refund.id },
      data: { gatewayRequestedAt: ago(300_000) },
    });
    await claim(context.refund.id).expect(200);
    return { ...context, retry, settle };
  };

  it('A20 records a late gateway success on a claimed refund once and refuses the transfer', async () => {
    const { refund, retry, settle } = await stalledGateway();
    settle.resolve('gateway-late');
    expect((await retry).body).toMatchObject({ destination: 'GATEWAY' });
    assertError(await confirm(refund.id), 409, 'REFUND_NOT_ALLOWED');
    expect(await saved(refund.id)).toMatchObject({
      status: 'SUCCEEDED',
      providerRefundRef: 'gateway-late',
    });
    expect(await successEvents(refund.id)).toHaveLength(1);
  });

  // Đóng FAILED ở đây sẽ làm admin đã chuyển khoản không còn chỗ xác nhận và nhả hạn mức.
  it('A21 keeps a claimed refund open when the gateway refuses it late', async () => {
    const { booking, refund, retry, settle } = await stalledGateway();
    settle.reject(new GatewayRefundRejectedError());
    assertError(await retry, 503, 'DEPENDENCY_UNAVAILABLE');
    expect(await saved(refund.id)).toMatchObject({ status: 'PENDING', manualClaimedBy: admin.id });
    expect(await audits(refund.id, 'refund.failed')).toEqual([]);
    assertError(await refundOf(booking.id, 1_000), 409, 'REFUND_AMOUNT_EXCEEDED');
    expect((await confirm(refund.id).expect(201)).body).toMatchObject({
      destination: 'BANK_TRANSFER',
    });
  });

  it('A22 replays one Idempotency-Key and refuses it for a different body', async () => {
    const { refund } = await pending();
    await claim(refund.id).expect(200);
    const key = randomUUID();
    const body = transfer();
    const first = await confirmWithKey(refund.id, body, key).expect(201);
    const replay = await confirmWithKey(refund.id, body, key).expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(first.body);
    assertError(await confirmWithKey(refund.id, transfer(), key), 409, 'IDEMPOTENCY_KEY_REUSED');
    expect(await successEvents(refund.id)).toHaveLength(1);
  });

  // Hoàn tay một phần rồi hoàn nốt qua cổng: tổng thu hồi của thợ phải đúng bằng thu nhập, không lệch làm tròn.
  it('A23 mixes a manual partial refund with a gateway refund of the rest', async () => {
    const { booking, payment } = await paidBooking({ earning: true });
    const gateway = jest
      .spyOn(app.get(MockVnpayProvider), 'refund')
      .mockRejectedValueOnce(
        new AppException(
          'DEPENDENCY_UNAVAILABLE',
          'Cổng không trả lời',
          HttpStatus.SERVICE_UNAVAILABLE,
        ),
      )
      .mockResolvedValue(`gateway-rest-${randomUUID()}`);
    const part = 100_000;
    await refundOf(booking.id, part).expect(503);
    const first = await prisma.refund.findFirstOrThrow({ where: { paymentId: payment.id } });
    await prisma.refund.update({
      where: { id: first.id },
      data: { gatewayRequestedAt: ago(300_000) },
    });
    await claim(first.id).expect(200);
    // Khoản đang nhận vẫn chiếm hạn mức nên không ai hoàn được phần đó lần nữa.
    assertError(await refundOf(booking.id, TOTAL - part + 1), 409, 'REFUND_AMOUNT_EXCEEDED');
    await confirm(first.id).expect(201);
    expect(await paymentRow(payment.id)).toMatchObject({ status: 'SUCCEEDED' });
    expect(await amountOf(first.id)).toBe(part);

    await refundOf(booking.id, TOTAL - part).expect(201);
    expect(gateway).toHaveBeenCalledTimes(2);
    expect(await paymentRow(payment.id)).toMatchObject({ status: 'REFUNDED' });
    const recovered = await recoveries(payment.id);
    expect(recovered).toHaveLength(2);
    expect(recovered.reduce((sum, { amount }) => sum + amount, 0)).toBe(-EARNING);
  });

  it('A24 lets only the latest claimant confirm after a release', async () => {
    const { refund } = await pending();
    await claim(refund.id).expect(200);
    const claimedAt = await seenClaim(refund.id);
    const releases = await Promise.all([
      releaseSeen(refund.id, claimedAt, 'Bỏ nhận lần một'),
      releaseSeen(refund.id, claimedAt, 'Bỏ nhận lần hai', admin),
    ]);
    expect(releases.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await audits(refund.id, 'refund.manual_released')).toHaveLength(1);
    await claim(refund.id, otherAdmin).expect(200);
    assertError(await confirm(refund.id), 409, 'CONFLICT');
    await confirm(refund.id, transfer(), otherAdmin).expect(201);
  });

  it('A25 keeps one transfer when the claimant confirms twice at once', async () => {
    const { refund } = await pending();
    await claim(refund.id).expect(200);
    const bodies = [transfer(), transfer()];
    const results = await Promise.all(bodies.map((body) => confirm(refund.id, body)));
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    const winner = results.findIndex(({ status }) => status === 201);
    assertError(results[1 - winner], 409, 'REFUND_NOT_ALLOWED');
    expect((await saved(refund.id)).providerRefundRef).toBe(`manual:${bodies[winner].reference}`);
    expect(await successEvents(refund.id)).toHaveLength(1);
  });

  it('A26 caps the pending list at 100 refunds', async () => {
    const { payment } = await paidBooking();
    const rows = Array.from({ length: 101 }, (_, index) => ({
      paymentId: payment.id,
      amount: 1,
      reason: REASON,
      createdAt: new Date(Date.UTC(2019, 0, 1) + index),
    }));
    await prisma.refund.createMany({ data: rows });
    try {
      const { body } = await request(http)
        .get(`${PATH}/pending`)
        .auth(admin.token, { type: 'bearer' })
        .expect(200);
      expect(body).toHaveLength(100);
      expect(body[0].createdAt).toBe(rows[0].createdAt.toISOString());
    } finally {
      // Các bộ test khác dùng chung danh sách chờ này.
      await prisma.refund.deleteMany({ where: { paymentId: payment.id } });
    }
  });

  // Đi trọn đường của khách: trả qua cổng, hoàn bị treo, admin chuyển khoản, khách và báo cáo thấy đúng.
  it('A27 shows the customer and the finance summary a refund closed by bank transfer', async () => {
    const { booking } = await paidBooking();
    await prisma.payment.deleteMany({ where: { bookingId: booking.id } });
    await prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'WORK_DONE', paymentStatus: 'UNPAID' },
    });
    const from = new Date(Date.now() - 1000).toISOString();
    const checkout = await request(http)
      .post('/api/v1/payments')
      .auth(customer.token, { type: 'bearer' })
      .set('Idempotency-Key', randomUUID())
      .send({ bookingId: booking.id })
      .expect(201);
    const url = new URL(checkout.body.paymentUrl as string).searchParams;
    const params = {
      vnp_TmnCode: url.get('vnp_TmnCode')!,
      vnp_TxnRef: url.get('vnp_TxnRef')!,
      vnp_Amount: url.get('vnp_Amount')!,
      vnp_TransactionNo: String(++transactionNo),
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
    };
    const secret = app.get(AppConfig).get('VNPAY_HASH_SECRET');
    const ipn = await request(http)
      .get('/api/v1/payments/vnpay/ipn')
      .query({ ...params, vnp_SecureHash: signVnpParams(params, secret) })
      .expect(200);
    expect(ipn.body.RspCode).toBe('00');

    jest
      .spyOn(app.get(MockVnpayProvider), 'refund')
      .mockRejectedValue(
        new AppException(
          'DEPENDENCY_UNAVAILABLE',
          'Cổng không trả lời',
          HttpStatus.SERVICE_UNAVAILABLE,
        ),
      );
    await sendToGateway(booking.id, randomUUID()).expect(503);
    const refund = await prisma.refund.findFirstOrThrow({
      where: { paymentId: checkout.body.paymentId },
    });
    await prisma.refund.update({
      where: { id: refund.id },
      data: { gatewayRequestedAt: ago(300_000) },
    });
    const summary = async () =>
      (
        await request(http)
          .get('/api/v1/payments/finance/summary')
          .query({ from, to: new Date(Date.now() + 60_000).toISOString() })
          .auth(admin.token, { type: 'bearer' })
          .expect(200)
      ).body.refunded.total as number;
    const before = await summary();
    await claim(refund.id).expect(200);
    await confirm(refund.id).expect(201);
    expect((await summary()) - before).toBe(TOTAL);
    const seen = await request(http)
      .get(`/api/v1/payments/${checkout.body.paymentId}`)
      .auth(customer.token, { type: 'bearer' })
      .expect(200);
    expect(seen.body).toMatchObject({ status: 'REFUNDED', amount: TOTAL });
  });

  // --- Từ lượt soát độc lập ---

  // Tiến trình dừng giữa lúc ghi mốc và lúc gửi. Khi chạy lại thì admin có thể đã nhận và chuyển khoản xong.
  it('A28 does not send a gateway request that waited too long after being prepared', async () => {
    const { booking, refund, key, gateway } = await timedOut();
    const refunds = app.get(RefundRepository, { strict: false });
    const mark = refunds.markGatewayRequested.bind(refunds);
    const realNow = Date.now.bind(Date);
    jest.spyOn(refunds, 'markGatewayRequested').mockImplementation((...args) => {
      const row = mark(...args);
      jest.spyOn(Date, 'now').mockImplementation(() => realNow() + 45_000);
      return row;
    });
    assertError(await sendToGateway(booking.id, key), 503, 'DEPENDENCY_UNAVAILABLE');
    expect(gateway).not.toHaveBeenCalled();
    expect(await saved(refund.id)).toMatchObject({ status: 'PENDING' });
  });

  // Yêu cầu bỏ nhận bị gửi lại muộn không được xóa lượt nhận của người đến sau.
  it('A29 keeps a newer claim when an old release is replayed', async () => {
    const { refund } = await pending();
    await claim(refund.id).expect(200);
    const old = await seenClaim(refund.id);
    await releaseSeen(refund.id, old, NOTE).expect(200);
    await claim(refund.id, otherAdmin).expect(200);
    const current = await saved(refund.id);
    assertError(await releaseSeen(refund.id, old, NOTE), 409, 'CONFLICT');
    expect(await saved(refund.id)).toEqual(current);
    expect(await audits(refund.id, 'refund.manual_released')).toHaveLength(1);
    await confirm(refund.id, transfer(), otherAdmin).expect(201);
  });

  // Lượt gửi cũ bị từ chối muộn, trong khi một lượt gửi mới đang chờ cổng.
  it('A30 ignores a refusal that belongs to an older gateway request', async () => {
    const { booking, refund, key, gateway, retry, settle } = await stalledGateway();
    const released = await release(refund.id, { note: NOTE });
    expect(released.status).toBe(200);
    let finish!: (reference: string) => void;
    const entered = new Promise<void>((notify) => {
      gateway.mockImplementationOnce(() => {
        notify();
        return new Promise<string>((resolve) => (finish = resolve));
      });
    });
    // Khóa HTTP của lượt cũ còn đang chạy nên lượt mới đi thẳng qua service, như từ module khiếu nại.
    const newer = app.get(RefundService, { strict: false }).refund({
      bookingId: booking.id,
      amount: TOTAL,
      reason: REASON,
      actor: { id: admin.id, role: 'ADMIN' },
      idempotencyKey: key,
    });
    await entered;
    settle.reject(new GatewayRefundRejectedError());
    assertError(await retry, 503, 'DEPENDENCY_UNAVAILABLE');
    expect(await saved(refund.id)).toMatchObject({ status: 'PENDING' });
    finish('gateway-newer');
    expect(await newer).toMatchObject({ destination: 'GATEWAY' });
    expect(await saved(refund.id)).toMatchObject({
      status: 'SUCCEEDED',
      providerRefundRef: 'gateway-newer',
    });
  });

  // Hai đường đều đã trả tiền: không sửa được nữa nhưng phải để lại dấu vết cho admin đòi lại.
  it('A31 records an audit when the gateway confirms after a finished bank transfer', async () => {
    const { refund, retry, settle } = await stalledGateway();
    await confirm(refund.id).expect(201);
    settle.resolve('gateway-too-late');
    expect((await retry).body).toMatchObject({ destination: 'BANK_TRANSFER' });
    expect(await audits(refund.id, 'refund.gateway_conflict')).toMatchObject([
      { metadata: { amount: TOTAL, providerRefundRef: 'gateway-too-late' } },
    ]);
    expect(await successEvents(refund.id)).toHaveLength(1);
  });
});
