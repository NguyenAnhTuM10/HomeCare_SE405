/**
 * Kiểm thử hợp đồng HC-127/HC-128: provider của backend nói chuyện với đúng máy chủ payment-sandbox
 * qua HTTP thật, để hai phía không lệch giao thức querydr và refund (ADR-0003).
 */
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { loadConfig } from '../../../../../payment-sandbox/src/config';
import { createSandboxServer } from '../../../../../payment-sandbox/src/http/server';
import type { AppConfig } from '../../../common/config/app-config';
import { MockVnpayProvider } from './mock-vnpay.provider';
import { GatewayRefundRejectedError } from './payment-provider';

const SECRET = 'contract-test-vnpay-secret';

describe('Backend provider against the mock gateway', () => {
  let directory: string;
  let sandbox: Server;
  let origin: string;
  let provider: MockVnpayProvider;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    directory = mkdtempSync(join(tmpdir(), 'hc-contract-'));
    sandbox = createSandboxServer(
      loadConfig({ SANDBOX_HASH_SECRET: SECRET, SANDBOX_REFUND_DIRECTORY: directory }),
      () => undefined,
    );
    const listening = once(sandbox, 'listening');
    sandbox.listen(0, '127.0.0.1');
    await listening;
    origin = `http://127.0.0.1:${(sandbox.address() as { port: number }).port}`;
    // Không đặt VNPAY_REFUND_URL: provider phải tự suy ra địa chỉ API từ URL thanh toán.
    const values: Record<string, string> = {
      VNPAY_HASH_SECRET: SECRET,
      VNPAY_TMN_CODE: 'HCDEMO01',
      VNPAY_PAYMENT_URL: `${origin}/paymentv2/vpcpay.html`,
    };
    provider = new MockVnpayProvider({ get: (key: string) => values[key] } as unknown as AppConfig);
  });

  afterAll(async () => {
    sandbox.closeAllConnections();
    await new Promise((resolve) => sandbox.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });

  it('pays, queries and refunds with the same protocol on both sides', async () => {
    const payment = {
      txnRef: randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase(),
      amount: 195_000,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 900_000),
      bookingCode: 'HC-CONTRACT',
    };
    const query = { txnRef: payment.txnRef, createdAt: payment.createdAt };
    await expect(provider.queryTransaction(query)).resolves.toEqual({
      outcome: 'not_paid',
      code: '91',
    });

    const page = await fetch(
      provider.createPaymentUrl(payment, 'http://localhost:3020/', '127.0.0.1'),
    );
    const checkout = /action="(\/checkout\/[^"]+)"/.exec(await page.text())![1]!;
    await expect(provider.queryTransaction(query)).resolves.toEqual({
      outcome: 'not_paid',
      code: '00',
    });
    // Kịch bản không gửi IPN: chỉ còn querydr cho biết kết quả (HC-128).
    const finished = await fetch(origin + checkout, {
      method: 'POST',
      redirect: 'manual',
      body: new URLSearchParams({ action: 'qr-paid', scenario: 'none' }),
    });
    expect(finished.status).toBe(302);

    const result = await provider.queryTransaction(query);
    expect(result).toMatchObject({ outcome: 'paid', amount: 195_000, code: '00' });
    const providerTxnNo = (result as { providerTxnNo: string }).providerTxnNo;

    const refund = {
      refundId: randomUUID(),
      txnRef: payment.txnRef,
      providerTxnNo,
      amount: 50_000,
      paidAmount: payment.amount,
      transactionDate: payment.createdAt,
      createBy: randomUUID(),
    };
    const first = await provider.refund(refund);
    expect(first).toMatch(/^\d{1,15}$/);
    await expect(provider.refund(refund)).resolves.toBe(first);
    await expect(
      provider.refund({ ...refund, refundId: randomUUID(), amount: 145_100 }),
    ).rejects.toBeInstanceOf(GatewayRefundRejectedError);
    await expect(
      provider.refund({ ...refund, refundId: randomUUID(), amount: 145_000 }),
    ).resolves.not.toBe(first);
  });
});
