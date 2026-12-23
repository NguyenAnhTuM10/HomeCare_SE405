import { redactMetadata } from './redact-metadata';

describe('redactMetadata (HC-69)', () => {
  it.each([
    [{ phone: '0912345678' }, { phone: '09***' }],
    [{ identifier: 'khang.nguyen@example.com' }, { identifier: 'kh***@example.com' }],
    [{ identifier: 'MatKhau@123' }, { identifier: 'Ma***' }],
    [
      { line1: '12 Nguyễn Văn Linh', district: 'Quận 7' },
      { line1: '12***', district: 'Quận 7' },
    ],
    [{ email: 'a@b' }, { email: '***' }],
    [{ addressSnapshot: { line1: '12 Lê Lợi' } }, { addressSnapshot: '***' }],
    [{ phone: null }, { phone: null }],
  ])('masks personal data in %j', (input, expected) => {
    expect(redactMetadata(input)).toEqual(expected);
  });

  it('masks nested values and keeps everything needed to investigate', () => {
    expect(
      redactMetadata({
        reason: 'Gian lận',
        amount: 50_000,
        items: [{ bookingId: 'b1', phone: '0912345678' }],
      }),
    ).toEqual({ reason: 'Gian lận', amount: 50_000, items: [{ bookingId: 'b1', phone: '09***' }] });
    expect(redactMetadata(null)).toBeNull();
  });
});
