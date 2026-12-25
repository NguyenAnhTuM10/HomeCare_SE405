// Unit test (domain resale): luật chấm phiếu kiểm định ở docs/specs/resale.md mục 6.2 (AC5, AC18).
// Danh mục dưới đây là mã mục của máy giặt cộng hai mục riêng của tủ lạnh, đủ năm nhóm tiền tố.
import type { InspectionAnswer, InspectionResult } from '@homecare/shared';
import { assertInspectionResults, canPublish, gradeInspection } from './inspection-grade';

const template = [
  'identity.serial',
  'identity.model',
  'safety.leakage-current',
  'safety.power-cord',
  'safety.water-leak',
  'operation.fill',
  'operation.wash',
  'operation.spin',
  'operation.drain',
  'condition.body',
  'condition.rust',
  'condition.replaced-parts',
  'papers.warranty',
  'papers.invoice',
].map((code) => ({ code }));

// Mọi mục là OK, trừ những mục được ghi đè.
const answers = (overrides: Record<string, InspectionAnswer> = {}): InspectionResult[] =>
  template.map(({ code }) => {
    const answer = overrides[code] ?? 'OK';
    return answer === 'OK' ? { code, answer } : { code, answer, note: 'Ghi chú' };
  });
const grade = (overrides: Record<string, InspectionAnswer>) => gradeInspection(answers(overrides));

describe('gradeInspection', () => {
  it('không đọc được serial thì INCONCLUSIVE, kể cả khi rò điện', () => {
    expect(grade({ 'identity.serial': 'NOT_TESTED', 'safety.leakage-current': 'DEFECT' })).toBe(
      'INCONCLUSIVE',
    );
  });
  it('model không khớp thì INCONCLUSIVE', () => {
    expect(grade({ 'identity.model': 'DEFECT' })).toBe('INCONCLUSIVE');
  });
  it('rò điện mà chưa thử vận hành thì FAILED (AC18)', () => {
    expect(grade({ 'safety.leakage-current': 'DEFECT', 'operation.wash': 'NOT_TESTED' })).toBe(
      'FAILED',
    );
  });
  it('lỗi vận hành thì FAILED', () => {
    expect(grade({ 'operation.spin': 'DEFECT' })).toBe('FAILED');
  });
  it('chưa thử được vận hành thì INCONCLUSIVE', () => {
    expect(grade({ 'operation.spin': 'NOT_TESTED' })).toBe('INCONCLUSIVE');
  });
  it('chưa kiểm ngoại hình thì INCONCLUSIVE', () => {
    expect(grade({ 'condition.body': 'NOT_TESTED' })).toBe('INCONCLUSIVE');
  });
  it('chỉ lỗi ngoại hình thì FAIR', () => {
    expect(grade({ 'condition.body': 'DEFECT' })).toBe('FAIR');
  });
  it('giấy tờ không tham gia xếp loại', () => {
    expect(grade({ 'papers.invoice': 'DEFECT', 'papers.warranty': 'NOT_TESTED' })).toBe('GOOD');
  });
  it('mọi mục OK thì GOOD', () => {
    expect(grade({})).toBe('GOOD');
  });
});

describe('canPublish', () => {
  it.each([
    ['GOOD', true],
    ['FAIR', true],
    ['FAILED', false],
    ['INCONCLUSIVE', false],
  ] as const)('%s -> %s', (value, expected) => {
    expect(canPublish(value)).toBe(expected);
  });
});

describe('assertInspectionResults', () => {
  const rejects = (results: InspectionResult[]) =>
    expect(() => assertInspectionResults(template, results)).toThrow(
      expect.objectContaining({ code: 'VALIDATION_FAILED' }),
    );
  const replace = (code: string, result: InspectionResult) =>
    answers().map((item) => (item.code === code ? result : item));

  it('đủ mỗi mục đúng một câu trả lời thì qua', () => {
    expect(() => assertInspectionResults(template, answers())).not.toThrow();
  });
  it('thiếu mục', () => {
    rejects(answers().slice(1));
  });
  it('thừa mục', () => {
    rejects([...answers(), { code: 'operation.unknown', answer: 'OK' }]);
  });
  it('trùng mã', () => {
    rejects([...answers(), { code: 'identity.serial', answer: 'OK' }]);
  });
  it('trùng mã thay cho mục còn thiếu', () => {
    rejects([...answers().slice(1), { code: 'identity.model', answer: 'OK' }]);
  });
  it.each(['condition.body', 'papers.invoice'])('DEFECT thiếu mô tả ở %s', (code) => {
    rejects(replace(code, { code, answer: 'DEFECT' }));
    rejects(replace(code, { code, answer: 'DEFECT', note: '   ' }));
  });
  it('NOT_TESTED thiếu lý do', () => {
    rejects(replace('operation.spin', { code: 'operation.spin', answer: 'NOT_TESTED' }));
  });
  it('NOT_TESTED ở papers. không cần lý do', () => {
    const results = replace('papers.invoice', { code: 'papers.invoice', answer: 'NOT_TESTED' });
    expect(() => assertInspectionResults(template, results)).not.toThrow();
  });
});

it('máy lạnh chưa đo độ lạnh không được đăng bán', () => {
  const grade = gradeInspection([
    { code: 'operation.cooling', answer: 'NOT_TESTED', note: 'Chưa đo được' },
  ]);
  expect(grade).toBe('INCONCLUSIVE');
});
