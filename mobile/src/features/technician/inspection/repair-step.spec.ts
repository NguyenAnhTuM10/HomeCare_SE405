// Test bước kiểm định của KTV theo spec resale §4.1 và §6.2.
// Màn phiếu và màn Báo cáo dùng cùng luật để khóa thao tác hoàn thành.
import type { InspectionGrade, Onsite, TechnicianInspection } from '@homecare/shared';
import { completionBlocker, repairStep, type RepairStep } from './repair-step';

const at = '2026-12-22T08:00:00Z';
const photoId = '04fdb045-0be5-4bb0-a50f-b166440f6152';
const rechecked: NonNullable<TechnicianInspection['recheck']> = {
  results: [{ code: 'safety.wiring', answer: 'OK' }],
  photos: [photoId],
  grade: 'GOOD',
  at,
};

const approvalStates = ['none', 'pending', 'approved', 'declined'] as const;
const grades: (InspectionGrade | null)[] = [null, 'GOOD', 'FAIR', 'FAILED', 'INCONCLUSIVE'];

describe('repairStep', () => {
  // Mỗi cột ứng với không có báo giá, chờ duyệt, đã duyệt và đã từ chối.
  const scenarios = grades.flatMap((grade) => {
    const withoutRecheck: RepairStep[] = !grade
      ? ['report', 'report', 'report', 'report']
      : ['done', 'waiting', 'recheck', 'declined'];
    return [false, true].flatMap((canQuote) =>
      [false, true].flatMap((hasRecheck) =>
        approvalStates.map((state, index) => ({
          grade,
          canQuote,
          hasRecheck,
          state,
          expected:
            grade && hasRecheck
              ? 'done'
              : grade === 'FAILED' && canQuote && state === 'none'
                ? 'offer'
                : withoutRecheck[index],
        })),
      ),
    );
  });

  it.each(scenarios)(
    '$grade, canQuote=$canQuote, báo giá=$state, đã kiểm lại=$hasRecheck → $expected',
    ({ grade, canQuote, hasRecheck, state, expected }) => {
      const report: TechnicianInspection['report'] = grade && {
        results: [],
        serial: null,
        labelPhoto: photoId,
        grade,
        submittedAt: at,
        expiresAt: '2027-01-21T08:00:00Z',
      };
      const quote: Onsite['quote'] =
        state === 'none'
          ? null
          : {
              id: photoId,
              amount: 120000,
              approved: state === 'pending' ? null : state === 'approved',
            };

      expect(repairStep({ report, canQuote, recheck: hasRecheck ? rechecked : null }, quote)).toBe(
        expected,
      );
    },
  );
});

describe('completionBlocker', () => {
  const blocked: RepairStep[] = ['report', 'waiting', 'recheck'];
  const open: RepairStep[] = ['offer', 'declined', 'done'];

  it.each(blocked)('ở bước %s có lý do khóa báo xong', (step) => {
    expect(completionBlocker(step)).toMatch(/\S/);
  });

  it.each(open)('ở bước %s được báo xong', (step) => {
    expect(completionBlocker(step)).toBeNull();
  });
});
