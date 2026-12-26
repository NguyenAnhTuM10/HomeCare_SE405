import { z } from 'zod';

/**
 * Hợp đồng rút tiền từ Ví (docs/specs/wallet.md mục 3). Client chỉ gửi số tiền muốn rút và tài khoản nhận; số dư,
 * trạng thái và người xử lý do server quyết định.
 */
export const WITHDRAWAL_MIN_VND = 10_000;

/** Ngân hàng nhận tiền. Chỉ gửi mã, tên lấy từ bảng này ở mọi nơi. */
export const banks = {
  VCB: 'Vietcombank',
  CTG: 'VietinBank',
  BIDV: 'BIDV',
  AGR: 'Agribank',
  TCB: 'Techcombank',
  MB: 'MB Bank',
  ACB: 'ACB',
  VPB: 'VPBank',
  TPB: 'TPBank',
  STB: 'Sacombank',
} as const;
export type BankCode = keyof typeof banks;
export const bankCodes = Object.keys(banks) as [BankCode, ...BankCode[]];

const time = z.iso.datetime();
const note = z.string().trim().min(1).max(500);

export const requestWithdrawalSchema = z.strictObject({
  amount: z.number().int().min(WITHDRAWAL_MIN_VND).max(2_000_000_000),
  bankCode: z.enum(bankCodes),
  accountNumber: z.string().regex(/^\d{6,19}$/),
  accountName: z.string().trim().min(2).max(80),
  /** Mật khẩu đăng nhập, nhập lại để người cầm máy đang mở không rút được tiền. */
  password: z.string().min(1).max(128),
});
export type RequestWithdrawal = z.output<typeof requestWithdrawalSchema>;

export const withdrawalStatusSchema = z.enum(['PENDING', 'PAID', 'REJECTED']);
export type WithdrawalStatus = z.infer<typeof withdrawalStatusSchema>;

/** Chủ ví thấy: chỉ 4 số cuối của tài khoản. */
export const withdrawalViewSchema = z.strictObject({
  id: z.uuid(),
  amount: z.number().int().positive(),
  bankCode: z.enum(bankCodes),
  accountLast4: z.string(),
  status: withdrawalStatusSchema,
  /** Mã giao dịch chuyển khoản khi đã trả. */
  reference: z.string().nullable(),
  /** Lý do khi bị từ chối. */
  note: z.string().nullable(),
  createdAt: time,
  decidedAt: time.nullable(),
});
export type WithdrawalView = z.infer<typeof withdrawalViewSchema>;

/** Admin thấy thêm chủ tài khoản. Số đầy đủ chỉ có với admin đang nhận xử lý, và chỉ khi yêu cầu còn chờ. */
export const adminWithdrawalSchema = withdrawalViewSchema.extend({
  ownerName: z.string(),
  accountName: z.string(),
  accountNumber: z.string().nullable(),
  claim: z.strictObject({ adminId: z.uuid(), claimedAt: time }).nullable(),
});
export type AdminWithdrawal = z.infer<typeof adminWithdrawalSchema>;
export const adminWithdrawalListSchema = z.array(adminWithdrawalSchema);

export const adminWithdrawalQuerySchema = z.strictObject({
  status: withdrawalStatusSchema.default('PENDING'),
});
export type AdminWithdrawalQuery = z.output<typeof adminWithdrawalQuerySchema>;

export const payWithdrawalSchema = z.strictObject({
  reference: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{4,64}$/),
});
export type PayWithdrawal = z.output<typeof payWithdrawalSchema>;

export const rejectWithdrawalSchema = z.strictObject({ note });
export type RejectWithdrawal = z.output<typeof rejectWithdrawalSchema>;

/**
 * Bỏ nhận xử lý. `claimedAt` là giờ nhận admin đang thấy: lệnh gửi lại muộn không được xóa lượt nhận của người đến
 * sau, vì người đó có thể đang chuyển khoản.
 */
export const releaseWithdrawalSchema = z.strictObject({ note, claimedAt: time });
export type ReleaseWithdrawal = z.output<typeof releaseWithdrawalSchema>;

export const WITHDRAWAL_DECIDED_EVENT = 'wallet.withdrawal_decided';
export const withdrawalDecidedSchema = z.strictObject({
  withdrawalId: z.uuid(),
  ownerId: z.uuid(),
  amount: z.number().int().positive(),
  status: z.enum(['PAID', 'REJECTED']),
});
export type WithdrawalDecided = z.infer<typeof withdrawalDecidedSchema>;
