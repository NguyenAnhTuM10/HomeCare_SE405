/**
 * Luật của biểu mẫu rút tiền, tách khỏi màn hình để kiểm được bằng unit test. Server kiểm lại tất cả; ở đây chỉ để
 * báo lỗi ngay dưới ô nhập trước khi gửi.
 */
import {
  requestWithdrawalSchema,
  WITHDRAWAL_MIN_VND,
  type BankCode,
  type RequestWithdrawal,
  type WithdrawalView,
} from '@homecare/shared';
import { money } from './social-logic';

export interface WithdrawDraft {
  amount: string;
  bankCode: BankCode | null;
  accountNumber: string;
  accountName: string;
  password: string;
}
export const emptyWithdrawal: WithdrawDraft = {
  amount: '',
  bankCode: null,
  accountNumber: '',
  accountName: '',
  password: '',
};

/** "150.000" hay "150 000 đ" đều đọc thành 150000. */
export const amountOf = (text: string) => Number(text.replace(/\D/g, '') || 0);
/** Hiện số tiền có dấu chấm ngăn hàng nghìn trong lúc gõ. */
export const amountText = (text: string) => {
  const value = amountOf(text);
  return value ? value.toLocaleString('vi-VN') : '';
};

type Errors = Partial<Record<keyof WithdrawDraft, string>>;

export function checkWithdrawal(
  draft: WithdrawDraft,
  available: number,
): { input: RequestWithdrawal } | { errors: Errors } {
  const amount = amountOf(draft.amount);
  const errors: Errors = {};
  if (amount < WITHDRAWAL_MIN_VND) errors.amount = `Rút ít nhất ${money(WITHDRAWAL_MIN_VND)}`;
  else if (amount > available) errors.amount = `Bạn chỉ rút được tối đa ${money(available)}`;
  if (!draft.bankCode) errors.bankCode = 'Chọn ngân hàng nhận tiền';
  const accountNumber = draft.accountNumber.replace(/\s/g, '');
  if (!/^\d{6,19}$/.test(accountNumber)) errors.accountNumber = 'Số tài khoản gồm 6 đến 19 chữ số';
  if (draft.accountName.trim().length < 2) errors.accountName = 'Nhập tên chủ tài khoản';
  if (!draft.password) errors.password = 'Nhập mật khẩu đăng nhập để xác nhận';
  const parsed = requestWithdrawalSchema.safeParse({ ...draft, amount, accountNumber });
  if (Object.keys(errors).length || !parsed.success) return { errors };
  return { input: parsed.data };
}

/** Vì sao chưa bấm rút được; `null` là rút được. */
export function withdrawBlocked(available: number, withdrawals: WithdrawalView[]): string | null {
  if (withdrawals.some(({ status }) => status === 'PENDING'))
    return 'Bạn đang có một yêu cầu rút chờ xử lý.';
  if (available < 0) return 'Bạn đang nợ phí trả hàng nên chưa rút được.';
  if (available < WITHDRAWAL_MIN_VND) return `Cần ít nhất ${money(WITHDRAWAL_MIN_VND)} để rút.`;
  return null;
}

export const withdrawalStatusText = {
  PENDING: 'Đang chờ chuyển khoản',
  PAID: 'Đã chuyển',
  REJECTED: 'Bị từ chối, tiền đã trở lại Ví',
} as const;
