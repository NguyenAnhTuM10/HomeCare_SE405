import { sandboxRefundRequestSchema, signVnpParams, verifyVnpSignature } from '@homecare/shared';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import type { SandboxConfig } from '../config';
import { RefundStore } from './refund-store';
import { readForm } from './request';

function send(response: ServerResponse, status: number, body: Record<string, string>): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

export function refundHandler(config: SandboxConfig) {
  const store = new RefundStore(config.refundDirectory ?? '.sandbox-refunds');
  return async (request: IncomingMessage, response: ServerResponse) => {
    const form = await readForm(request);
    if (!form || new Set(form.keys()).size !== form.size) {
      return send(response, 400, { vnp_ResponseCode: '99' });
    }
    const { data } = sandboxRefundRequestSchema.safeParse(Object.fromEntries(form));
    if (!data) return send(response, 400, { vnp_ResponseCode: '99' });
    if (data.vnp_TmnCode !== config.tmnCode || !verifyVnpSignature(data, config.hashSecret)) {
      return send(response, 403, { vnp_ResponseCode: '97' });
    }

    // Cổng thử nhận thông tin giao dịch gốc có chữ ký sau khi merchant đối soát IPN.
    // Lưu kết quả theo giao dịch kể cả khi phiên checkout hết hạn hoặc tiến trình khởi động lại.
    const {
      vnp_TmnCode,
      vnp_TxnRef,
      vnp_TransactionNo,
      vnp_PaidAmount,
      vnp_Amount,
      vnp_RequestId,
    } = data;
    const recorded = store.record({
      merchant: vnp_TmnCode,
      txnRef: vnp_TxnRef,
      transactionNo: vnp_TransactionNo,
      paidAmount: Number(vnp_PaidAmount),
      refundAmount: Number(vnp_Amount),
      refundId: vnp_RequestId,
    });
    if (!recorded) return send(response, 409, { vnp_ResponseCode: '04' });
    const result = {
      vnp_ResponseCode: '00',
      vnp_TxnRef,
      vnp_RequestId,
      vnp_Amount,
      vnp_RefundRef: vnp_RequestId,
    };
    return send(response, 200, {
      ...result,
      vnp_SecureHash: signVnpParams(result, config.hashSecret),
    });
  };
}
