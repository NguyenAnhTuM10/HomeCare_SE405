/**
 * Shared kernel HC-127/HC-128: giao thức VNPay 2.1.0 cho hai lệnh máy chủ gọi máy chủ querydr và refund
 * (ADR-0003). Provider của backend và payment-sandbox cùng dùng để hai phía ký và đọc giống nhau.
 */
import { z } from 'zod';
import { hmacVnpData, matchesVnpHash, type VnpParams } from './vnpay';

// Một đường dẫn và phương thức POST JSON cho cả hai lệnh, phân biệt bằng vnp_Command.
export const VNPAY_TRANSACTION_PATH = '/merchant_webapi/api/transaction';
export const VNP_VERSION = '2.1.0';

// Khác URL thanh toán: chữ ký ở đây tính trên giá trị nối bằng '|' theo ĐÚNG thứ tự tài liệu VNPay, mỗi lệnh
// và mỗi chiều một thứ tự riêng. Trường không có trong danh sách (vd vnp_TransactionNo của querydr) không ký.
export const VNP_QUERYDR_REQUEST_FIELDS = [
  'vnp_RequestId',
  'vnp_Version',
  'vnp_Command',
  'vnp_TmnCode',
  'vnp_TxnRef',
  'vnp_TransactionDate',
  'vnp_CreateDate',
  'vnp_IpAddr',
  'vnp_OrderInfo',
] as const;

export const VNP_REFUND_REQUEST_FIELDS = [
  'vnp_RequestId',
  'vnp_Version',
  'vnp_Command',
  'vnp_TmnCode',
  'vnp_TransactionType',
  'vnp_TxnRef',
  'vnp_Amount',
  'vnp_TransactionNo',
  'vnp_TransactionDate',
  'vnp_CreateBy',
  'vnp_CreateDate',
  'vnp_IpAddr',
  'vnp_OrderInfo',
] as const;

export const VNP_REFUND_RESPONSE_FIELDS = [
  'vnp_ResponseId',
  'vnp_Command',
  'vnp_ResponseCode',
  'vnp_Message',
  'vnp_TmnCode',
  'vnp_TxnRef',
  'vnp_Amount',
  'vnp_BankCode',
  'vnp_PayDate',
  'vnp_TransactionNo',
  'vnp_TransactionType',
  'vnp_TransactionStatus',
  'vnp_OrderInfo',
] as const;

export const VNP_QUERYDR_RESPONSE_FIELDS = [
  ...VNP_REFUND_RESPONSE_FIELDS,
  'vnp_PromotionCode',
  'vnp_PromotionAmount',
] as const;

// Trường tùy chọn vắng mặt ký thành chuỗi rỗng, không bao giờ thành chữ "undefined".
export function signVnpFields(
  params: VnpParams,
  fields: readonly string[],
  secret: string,
): string {
  return hmacVnpData(fields.map((field) => params[field] ?? '').join('|'), secret);
}

export function verifyVnpFields(
  params: VnpParams,
  fields: readonly string[],
  secret: string,
): boolean {
  return matchesVnpHash(params.vnp_SecureHash, signVnpFields(params, fields, secret));
}

// VNPay dùng giờ Việt Nam dạng yyyyMMddHHmmss cho mọi mốc thời gian.
export function formatVnpDate(date: Date): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
    .format(date)
    .replace(/\D/g, '');
}

// Phản hồi do cổng quyết định: trường vắng mặt hoặc null thành chuỗi rỗng, số được đổi ra chuỗi. Không strict
// vì trường lạ không nằm trong chuỗi ký nên bị bỏ đi, không làm hỏng một phản hồi hợp lệ.
const responseText = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((value) => String(value ?? ''));

export const vnpayTransactionResponseSchema = z.object({
  vnp_ResponseId: responseText,
  vnp_Command: responseText,
  vnp_ResponseCode: responseText,
  vnp_Message: responseText,
  vnp_TmnCode: responseText,
  vnp_TxnRef: responseText,
  vnp_Amount: responseText,
  vnp_BankCode: responseText,
  vnp_PayDate: responseText,
  vnp_TransactionNo: responseText,
  vnp_TransactionType: responseText,
  vnp_TransactionStatus: responseText,
  vnp_OrderInfo: responseText,
  vnp_PromotionCode: responseText,
  vnp_PromotionAmount: responseText,
  vnp_SecureHash: responseText,
});

export type VnpayTransactionResponse = z.output<typeof vnpayTransactionResponseSchema>;

// Phía nhận yêu cầu (payment-sandbox) kiểm chặt theo độ dài và kiểu trong tài liệu.
const vnpDateText = z.string().regex(/^\d{14}$/);
const requestFields = {
  vnp_RequestId: z.string().regex(/^[A-Za-z0-9]{1,32}$/),
  vnp_Version: z.literal(VNP_VERSION),
  vnp_TmnCode: z.string().regex(/^[A-Za-z0-9]{8}$/),
  vnp_TxnRef: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  vnp_OrderInfo: z.string().min(1).max(255),
  vnp_TransactionNo: z
    .string()
    .regex(/^\d{1,15}$/)
    .optional(),
  vnp_TransactionDate: vnpDateText,
  vnp_CreateDate: vnpDateText,
  vnp_IpAddr: z.string().min(7).max(45),
  vnp_SecureHash: z.string().regex(/^[0-9a-f]{128}$/i),
};

export const vnpayTransactionRequestSchema = z.discriminatedUnion('vnp_Command', [
  z.object({ ...requestFields, vnp_Command: z.literal('querydr') }).strict(),
  z
    .object({
      ...requestFields,
      vnp_Command: z.literal('refund'),
      // 02 hoàn toàn phần, 03 hoàn một phần.
      vnp_TransactionType: z.enum(['02', '03']),
      // VND × 100 (PAY-7).
      vnp_Amount: z.string().regex(/^[1-9]\d{0,9}00$/),
      vnp_CreateBy: z.string().regex(/^[A-Za-z0-9]{1,245}$/),
    })
    .strict(),
]);

export type VnpayTransactionRequest = z.output<typeof vnpayTransactionRequestSchema>;
