/**
 * Unit test luật kiểm lại ở layer domain (spec resale §6.2).
 * Kiểm đủ mục sau sửa và giữ lại các phát hiện ngoài phạm vi sửa.
 */
import type { InspectionResult } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';
import { gradeInspection } from './inspection-grade';
import { assertRecheckResults, isRecheckItem, mergeRecheck } from './recheck';

const first: InspectionResult[] = [
  { code: 'identity.serial', answer: 'OK' },
  { code: 'safety.leak', answer: 'DEFECT', note: 'Rò điện' },
  { code: 'operation.spin', answer: 'NOT_TESTED', note: 'Chưa an toàn' },
  { code: 'condition.case', answer: 'DEFECT', note: 'Vỏ bị xước' },
  { code: 'papers.invoice', answer: 'NOT_TESTED' },
];
const second: InspectionResult[] = [
  { code: 'operation.spin', answer: 'OK' },
  { code: 'safety.leak', answer: 'OK' },
];

describe('resale recheck', () => {
  it.each([
    ['safety.leak', true],
    ['operation.spin', true],
    ['condition.case', false],
    ['identity.serial', false],
    ['papers.invoice', false],
    ['safety', false],
    ['other.operation.spin', false],
  ])('phân loại mục %s', (code, expected) => {
    expect(isRecheckItem(code)).toBe(expected);
  });

  it.each<{ name: string; results: InspectionResult[] }>([
    { name: 'thiếu mục vận hành', results: [second[1]] },
    { name: 'thừa mục ngoại hình', results: [...second, first[3]] },
    { name: 'trùng mục an toàn', results: [...second, second[1]] },
    {
      name: 'lỗi thiếu mô tả',
      results: [second[0], { code: 'safety.leak', answer: 'DEFECT' }],
    },
    {
      name: 'chưa thử thiếu lý do',
      results: [{ code: 'operation.spin', answer: 'NOT_TESTED' }, second[1]],
    },
  ])('từ chối $name', ({ results }) => {
    expect(() => assertRecheckResults(first, results)).toThrow(AppException);
  });

  it('kiểm đủ mục sau khi sửa rò điện, giữ ngoại hình và chấm lại FAIR', () => {
    expect(gradeInspection(first)).toBe('FAILED');
    expect(() => assertRecheckResults(first, second)).not.toThrow();
    const merged = mergeRecheck(first, second);
    expect(merged).toEqual([first[0], second[1], second[0], first[3], first[4]]);
    expect(gradeInspection(merged)).toBe('FAIR');
    expect(first[1].answer).toBe('DEFECT');
    expect(first[2].answer).toBe('NOT_TESTED');
  });
});
