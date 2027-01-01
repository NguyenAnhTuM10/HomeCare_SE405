import type { WithdrawalView } from '@homecare/shared';
import {
  amountOf,
  amountText,
  checkWithdrawal,
  emptyWithdrawal,
  withdrawBlocked,
} from './withdraw-form';

const draft = {
  amount: '150.000',
  bankCode: 'VCB' as const,
  accountNumber: '0123 456 789',
  accountName: ' NGUYEN MINH KHANG ',
  password: 'mat-khau',
};

describe('biểu mẫu rút tiền', () => {
  it('đọc số tiền dù gõ kiểu nào', () => {
    expect(amountOf('150 000 đ')).toBe(150_000);
    expect(amountText('0150000')).toBe('150.000');
    expect(amountText('abc')).toBe('');
  });

  it('gửi đúng dữ liệu đã làm sạch', () => {
    expect(checkWithdrawal(draft, 200_000)).toEqual({
      input: {
        amount: 150_000,
        bankCode: 'VCB',
        accountNumber: '0123456789',
        accountName: 'NGUYEN MINH KHANG',
        password: 'mat-khau',
      },
    });
  });

  it('báo lỗi từng ô, không gửi khi quá số dư hoặc quá ít', () => {
    expect(checkWithdrawal(emptyWithdrawal, 200_000)).toEqual({
      errors: {
        amount: expect.any(String),
        bankCode: expect.any(String),
        accountNumber: expect.any(String),
        accountName: expect.any(String),
        password: expect.any(String),
      },
    });
    expect(checkWithdrawal(draft, 149_999)).toEqual({ errors: { amount: expect.any(String) } });
    expect(checkWithdrawal({ ...draft, amount: '9.999' }, 200_000)).toEqual({
      errors: { amount: expect.any(String) },
    });
  });

  it('đang có yêu cầu chờ hoặc thiếu tiền thì chưa cho rút', () => {
    const waiting = [{ status: 'PENDING' }] as WithdrawalView[];
    const done = [{ status: 'PAID' }, { status: 'REJECTED' }] as WithdrawalView[];
    expect(withdrawBlocked(50_000, waiting)).toMatch(/chờ xử lý/);
    expect(withdrawBlocked(9_999, done)).toMatch(/ít nhất/);
    expect(withdrawBlocked(-30_000, [])).toMatch(/đang nợ phí trả hàng/);
    expect(withdrawBlocked(10_000, done)).toBeNull();
  });
});
