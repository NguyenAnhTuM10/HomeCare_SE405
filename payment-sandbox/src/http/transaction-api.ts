/**
 * Lớp HTTP HC-127/HC-128 của cổng mock: /merchant_webapi/api/transaction theo VNPay 2.1.0 (ADR-0003).
 * Router gọi cho cả querydr và refund; mọi câu trả lời đều có chữ ký.
 */
import {
  formatVnpDate,
  signVnpFields,
  verifyVnpFields,
  VNP_QUERYDR_REQUEST_FIELDS,
  VNP_QUERYDR_RESPONSE_FIELDS,
  VNP_REFUND_REQUEST_FIELDS,
  VNP_REFUND_RESPONSE_FIELDS,
  vnpayTransactionRequestSchema,
  type VnpayTransactionRequest,
} from '@homecare/shared';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SandboxConfig } from '../config';
import { readJson } from './request';
import type { SessionStore } from './session-store';
import type { TransactionStore } from './transaction-store';

const MESSAGES = {
  '00': 'Success',
  '02': 'Invalid merchant code',
  '03': 'Invalid data format',
  '04': 'Full refund is not allowed after a partial refund',
  '91': 'Transaction not found',
  '93': 'Invalid refund amount',
  '94': 'Duplicate request',
  '95': 'Transaction was not successful',
  '97': 'Invalid checksum',
} as const;

type Code = keyof typeof MESSAGES;
type RefundRequest = Extract<VnpayTransactionRequest, { vnp_Command: 'refund' }>;
type QueryRequest = Extract<VnpayTransactionRequest, { vnp_Command: 'querydr' }>;

export function transactionHandler(
  config: SandboxConfig,
  store: TransactionStore,
  sessions: SessionStore,
  nextTransactionNo: () => string,
) {
  // Ký theo thứ tự trường của đúng lệnh: querydr có thêm hai trường khuyến mại.
  function answer(
    command: string,
    request: { vnp_TmnCode?: unknown; vnp_TxnRef?: unknown },
    code: Code,
    fields: Record<string, string> = {},
  ): Record<string, string> {
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    const body = {
      vnp_ResponseId: randomUUID().replaceAll('-', ''),
      vnp_Command: command,
      vnp_ResponseCode: code,
      vnp_Message: MESSAGES[code],
      vnp_TmnCode: text(request.vnp_TmnCode),
      vnp_TxnRef: text(request.vnp_TxnRef),
      ...fields,
    };
    const order = command === 'refund' ? VNP_REFUND_RESPONSE_FIELDS : VNP_QUERYDR_RESPONSE_FIELDS;
    return { ...body, vnp_SecureHash: signVnpFields(body, order, config.hashSecret) };
  }

  function queryAnswer(request: QueryRequest): Record<string, string> {
    const found = store.find(config.tmnCode, request.vnp_TxnRef);
    if (found) {
      const { callback, createDate } = found;
      const matches =
        createDate === request.vnp_TransactionDate &&
        (!request.vnp_TransactionNo || request.vnp_TransactionNo === callback.vnp_TransactionNo);
      if (!matches) return answer('querydr', request, '91');
      return answer('querydr', request, '00', {
        vnp_Amount: callback.vnp_Amount!,
        vnp_BankCode: callback.vnp_BankCode!,
        vnp_PayDate: callback.vnp_PayDate!,
        vnp_TransactionNo: callback.vnp_TransactionNo!,
        vnp_TransactionType: '01',
        vnp_TransactionStatus: callback.vnp_TransactionStatus!,
        vnp_OrderInfo: callback.vnp_OrderInfo!,
      });
    }
    // Đã mở checkout nhưng chưa chốt: VNPay trả yêu cầu thành công với trạng thái 01 chưa hoàn tất.
    const payment = sessions.findByTxnRef(request.vnp_TxnRef)?.payment;
    if (!payment || payment.createDate !== request.vnp_TransactionDate) {
      return answer('querydr', request, '91');
    }
    return answer('querydr', request, '00', {
      vnp_Amount: payment.vnpAmount,
      vnp_TransactionType: '01',
      vnp_TransactionStatus: '01',
      vnp_OrderInfo: payment.orderInfo,
    });
  }

  function refundAnswer(request: RefundRequest): Record<string, string> {
    const found = store.find(config.tmnCode, request.vnp_TxnRef);
    if (
      !found ||
      found.createDate !== request.vnp_TransactionDate ||
      (request.vnp_TransactionNo && request.vnp_TransactionNo !== found.callback.vnp_TransactionNo)
    ) {
      return answer('refund', request, '91');
    }
    if (found.callback.vnp_TransactionStatus !== '00') return answer('refund', request, '95');

    // Gửi lại cùng mã yêu cầu trả đúng câu trả lời cũ, không hoàn thêm (backend thử lại sau timeout).
    const { vnp_RequestId: requestId, vnp_TransactionType: type, vnp_Amount: amount } = request;
    const replay = found.refunds.find((refund) => refund.requestId === requestId);
    if (replay) {
      return replay.type === type && replay.amount === amount
        ? replay.answer
        : answer('refund', request, '94');
    }

    const paid = Number(found.callback.vnp_Amount);
    const refunded = found.refunds.reduce((total, refund) => total + Number(refund.amount), 0);
    if (type === '02' && refunded > 0) return answer('refund', request, '04');
    // Hạn mức cộng dồn: tổng các lần hoàn không vượt số đã thu; hoàn toàn phần phải đúng số đã thu.
    if (Number(amount) > paid - refunded || (type === '02' && Number(amount) !== paid)) {
      return answer('refund', request, '93');
    }
    const result = answer('refund', request, '00', {
      vnp_Amount: amount,
      vnp_BankCode: found.callback.vnp_BankCode!,
      vnp_PayDate: formatVnpDate(new Date()),
      vnp_TransactionNo: nextTransactionNo(),
      vnp_TransactionType: type,
      vnp_TransactionStatus: '00',
      vnp_OrderInfo: request.vnp_OrderInfo,
    });
    // Ghi trước khi trả lời để phản hồi thất lạc không làm hoàn lần hai.
    found.refunds.push({ requestId, type, amount, answer: result });
    store.save(found);
    return result;
  }

  function handle(body: unknown): Record<string, string> {
    const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const command = raw.vnp_Command === 'refund' ? 'refund' : 'querydr';
    const { data } = vnpayTransactionRequestSchema.safeParse(body);
    if (!data) return answer(command, raw, '03');
    if (data.vnp_TmnCode !== config.tmnCode) return answer(command, data, '02');
    const fields =
      data.vnp_Command === 'refund' ? VNP_REFUND_REQUEST_FIELDS : VNP_QUERYDR_REQUEST_FIELDS;
    if (!verifyVnpFields(data, fields, config.hashSecret)) return answer(command, data, '97');
    return data.vnp_Command === 'refund' ? refundAnswer(data) : queryAnswer(data);
  }

  return async (request: IncomingMessage, response: ServerResponse) => {
    const result = handle(await readJson(request));
    // Như VNPay: lỗi nghiệp vụ nằm trong vnp_ResponseCode, HTTP vẫn 200.
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(result));
  };
}
