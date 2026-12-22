/**
 * Luật biểu mẫu báo cáo tin (spec mục 6.6). Viết từ spec trước khi có thân hàm.
 */
import { createResaleReportSchema, RESALE_REPORT_REASONS } from '@homecare/shared';
import { reportError, reportInput, reportProblem, reportReasons } from './report-state';

const apiError = (code: string) =>
  Object.assign(new Error('Lỗi từ máy chủ'), { name: 'ApiError', code });
const draft = { reason: 'FRAUD', description: 'Đòi chuyển khoản trước', photoCount: 0 } as const;

it('có nhãn cho mọi lý do', () => {
  expect(Object.keys(reportReasons).sort()).toEqual([...RESALE_REPORT_REASONS].sort());
});

it('nói đúng phần còn thiếu theo thứ tự', () => {
  expect(reportProblem({ description: '', photoCount: 0 })).toContain('lý do');
  expect(reportProblem({ ...draft, description: '  ngắn quá ' })).toContain('10 ký tự');
  expect(reportProblem({ ...draft, description: 'a'.repeat(1001) })).toContain('1000');
  expect(reportProblem({ ...draft, reason: 'NOT_AS_REPORTED' })).toContain('ảnh');
  expect(reportProblem({ ...draft, reason: 'NOT_AS_REPORTED', photoCount: 1 })).toBeNull();
  expect(reportProblem(draft)).toBeNull();
});

it.each(RESALE_REPORT_REASONS)('nội dung gửi với lý do %s qua được schema của server', (reason) => {
  const input = reportInput({ reason, description: '  Máy khác ảnh trên phiếu  ', photoCount: 1 }, [
    'k',
  ]);
  expect(createResaleReportSchema.parse(input)).toEqual({
    reason,
    description: 'Máy khác ảnh trên phiếu',
    photoKeys: ['k'],
  });
});

it('nhận ra tin đã báo và dịch các lỗi khác', () => {
  expect(reportError(apiError('CONFLICT'))).toEqual({
    message: 'Bạn đã báo cáo tin này.',
    alreadyReported: true,
  });
  expect(reportError(apiError('RESALE_OWN_LISTING'))).toMatchObject({ alreadyReported: false });
  expect(reportError(apiError('RESALE_BLOCKED_USER')).message).toContain('khóa');
  expect(reportError(apiError('NOT_FOUND')).message).toContain('không còn');
  expect(reportError(new Error('x'))).toEqual({
    message: 'Có lỗi xảy ra. Vui lòng thử lại.',
    alreadyReported: false,
  });
});
