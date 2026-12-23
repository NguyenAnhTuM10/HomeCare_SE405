// Test lớp biểu mẫu KTV, bảo vệ điều kiện nộp phiếu theo spec resale §6.2.
// Màn phiếu gọi cùng bộ kiểm tra và đọc bản nháp khi mở lại công việc.
import {
  buildInspectionReport,
  getInspectionDraft,
  groupInspectionItems,
  inspectionItemState,
  reportBlocker,
  saveInspectionDraft,
  type InspectionDraft,
} from './report-draft';

const serialItem = { code: 'identity.serial', label: 'Đọc serial', required: true, sortOrder: 1 };
const papersItem = { code: 'papers.invoice', label: 'Hóa đơn', required: false, sortOrder: 2 };
const items = [serialItem, papersItem];
const complete: InspectionDraft = {
  answers: { 'identity.serial': { answer: 'OK' }, 'papers.invoice': { answer: 'NOT_TESTED' } },
  serial: ' ABC ',
  labelPhotoUri: 'file://label.jpg',
};

// §6.2: mỗi mục chỉ báo phần còn thiếu, bỏ qua lý do chưa kiểm được ở nhóm giấy tờ.
it.each([
  [serialItem.code, undefined, '', 'answer'],
  [serialItem.code, { answer: 'DEFECT', note: ' ' }, '', 'description'],
  [serialItem.code, { answer: 'NOT_TESTED' }, '', 'reason'],
  [serialItem.code, { answer: 'NOT_TESTED', note: ' Nhãn mờ ' }, '', null],
  [serialItem.code, { answer: 'OK' }, ' ', 'serial'],
  [serialItem.code, { answer: 'OK' }, ' ABC ', null],
  [papersItem.code, { answer: 'NOT_TESTED' }, '', null],
  [papersItem.code, { answer: 'DEFECT' }, '', 'description'],
] as const)(
  'trả trạng thái mục %s với câu trả lời %j và serial %j',
  (code, answer, serial, missing) => {
    expect(inspectionItemState(code, { ...complete, answers: { [code]: answer }, serial })).toBe(
      missing,
    );
  },
);

it('yêu cầu trả lời cả mục giấy tờ tùy chọn trong mẫu', () => {
  const draft = { ...complete, answers: { 'identity.serial': complete.answers[serialItem.code] } };
  expect(reportBlocker(items, draft)).toContain('Hóa đơn');
});

// Mục §6.2 yêu cầu ghi rõ lỗi hoặc lý do, chỉ miễn lý do cho giấy tờ.
it.each([
  ['DEFECT', 'mô tả'],
  ['NOT_TESTED', 'lý do'],
] as const)('yêu cầu ghi chú khi kết quả là %s', (answer, required) => {
  const draft = {
    ...complete,
    answers: { ...complete.answers, 'identity.serial': { answer, note: ' ' } },
  };
  expect(reportBlocker(items, draft)).toContain(required);
  expect(reportBlocker(items, { ...draft, labelPhotoUri: '' })).toContain('ảnh nhãn');
});

it('yêu cầu serial khi đọc được và luôn yêu cầu ảnh nhãn', () => {
  expect(reportBlocker(items, { ...complete, serial: ' ' })).toContain('serial');
  expect(reportBlocker(items, { ...complete, labelPhotoUri: '' })).toContain('ảnh nhãn');
  expect(reportBlocker(items, complete)).toBeNull();
});

it('chỉ gửi serial khi đọc được và gửi đúng các mục của mẫu', () => {
  expect(buildInspectionReport(items, complete, 'label-key').serial).toBe('ABC');
  const draft: InspectionDraft = {
    ...complete,
    answers: {
      ...complete.answers,
      'identity.serial': { answer: 'NOT_TESTED', note: ' Nhãn bị mờ ' },
      extra: { answer: 'OK' },
    },
  };
  expect(buildInspectionReport(items, draft, 'label-key')).toStrictEqual({
    results: [
      { code: 'identity.serial', answer: 'NOT_TESTED', note: 'Nhãn bị mờ' },
      { code: 'papers.invoice', answer: 'NOT_TESTED' },
    ],
    labelPhotoKey: 'label-key',
  });
});

it('mở lại cùng việc giữ câu trả lời và tách công việc, tài khoản', () => {
  saveInspectionDraft('owner', 'job', complete);
  expect(getInspectionDraft('owner', 'job')).toEqual(complete);
  expect(getInspectionDraft('owner', 'other-job').answers).toEqual({});
  expect(getInspectionDraft('other-owner', 'job').answers).toEqual({});
});

// Spec resale §6.2: nhóm được suy ra từ mã trong mẫu đã chốt.
it('chia đủ năm nhóm và xếp mục theo thứ tự trong mẫu', () => {
  const grouped = groupInspectionItems([
    { ...items[0], code: 'identity.model', sortOrder: 2 },
    ...items,
  ]);
  expect(grouped.map(({ prefix }) => prefix)).toEqual([
    'identity.',
    'safety.',
    'operation.',
    'condition.',
    'papers.',
  ]);
  expect(grouped[0].items.map(({ code }) => code)).toEqual(['identity.serial', 'identity.model']);
  expect(grouped[4].items).toEqual([papersItem]);
});
