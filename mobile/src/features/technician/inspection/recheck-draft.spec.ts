// Test nháp phiếu kiểm lại của KTV theo spec resale §6.2.
// Màn phiếu dùng các kiểm tra này trước khi tải ảnh và nộp kết quả.
import { RECHECK_PHOTOS_MAX, recheckInspectionSchema } from '@homecare/shared';
import {
  buildRecheck,
  clearRecheckDraft,
  clearRecheckDrafts,
  getRecheckDraft,
  recheckBlocker,
  recheckItems,
  saveRecheckDraft,
  type RecheckDraft,
} from './recheck-draft';

const safety = { code: 'safety.wiring', label: 'Dây điện', required: true, sortOrder: 5 };
const operation = { code: 'operation.drain', label: 'Thoát nước', required: false, sortOrder: 2 };
const items = [operation, safety];
const complete: RecheckDraft = {
  answers: {
    [safety.code]: { answer: 'OK' },
    [operation.code]: { answer: 'OK' },
  },
  photoUris: ['file://after.jpg'],
};

it('chỉ lấy mục an toàn và vận hành rồi xếp chung theo sortOrder', () => {
  expect(
    recheckItems([
      safety,
      { ...safety, code: 'identity.serial' },
      { ...safety, code: 'condition.case' },
      { ...safety, code: 'papers.invoice' },
      { ...safety, code: 'safety_backup.wiring' },
      operation,
    ]),
  ).toEqual(items);
});

it('bắt buộc trả lời cả mục vận hành có required=false', () => {
  const draft = {
    ...complete,
    answers: { [safety.code]: { answer: 'OK' } },
  } satisfies RecheckDraft;
  expect(recheckBlocker(items, draft)).toMatch(/^Còn thiếu:.*Thoát nước/);
});

it.each([
  ['DEFECT', 'mô tả'],
  ['NOT_TESTED', 'lý do'],
] as const)('yêu cầu ghi %s có nội dung', (answer, missing) => {
  const draft: RecheckDraft = {
    ...complete,
    answers: { ...complete.answers, [safety.code]: { answer, note: '  ' } },
  };
  expect(recheckBlocker(items, draft)).toContain(missing);
});

it('yêu cầu ảnh sau sửa và cho nộp khi đủ câu trả lời và ảnh', () => {
  expect(recheckBlocker(items, { ...complete, photoUris: [] })).toContain('ảnh');
  expect(recheckBlocker(items, complete)).toBeNull();
});

it('bỏ ghi chú cũ khi đổi sang Đạt và tạo đúng dữ liệu theo schema', () => {
  const draft: RecheckDraft = {
    ...complete,
    answers: {
      [operation.code]: { answer: 'DEFECT', note: '  Còn đọng nước  ' },
      [safety.code]: { answer: 'OK', note: 'Vỏ dây bị nứt' },
      'identity.serial': { answer: 'OK' },
    },
  };

  const payload = buildRecheck(items, draft, ['after-key']);

  expect(payload).toStrictEqual({
    results: [
      { code: operation.code, answer: 'DEFECT', note: 'Còn đọng nước' },
      { code: safety.code, answer: 'OK' },
    ],
    photoKeys: ['after-key'],
  });
  expect(recheckInspectionSchema.safeParse(payload).success).toBe(true);
});

it('nhận đúng giới hạn ảnh và từ chối khi vượt một ảnh', () => {
  const keys = Array.from({ length: RECHECK_PHOTOS_MAX }, (_, index) => 'after-' + index);
  const tooManyKeys = [...keys, 'over-limit'];

  const atLimit = { ...complete, photoUris: keys.map((key) => 'file://' + key) };
  const overLimit = { ...atLimit, photoUris: [...atLimit.photoUris, 'file://over-limit'] };

  expect(buildRecheck(items, atLimit, keys).photoKeys).toEqual(keys);
  expect(() => buildRecheck(items, overLimit, tooManyKeys)).toThrow();
});

it('giữ nháp cùng tài khoản và lịch, tách cả hai khóa', () => {
  saveRecheckDraft('owner', 'job', complete);
  try {
    expect(getRecheckDraft('owner', 'job')).toEqual(complete);
    expect(getRecheckDraft('owner', 'other-job')).toEqual({ answers: {}, photoUris: [] });
    expect(getRecheckDraft('other-owner', 'job')).toEqual({ answers: {}, photoUris: [] });
  } finally {
    clearRecheckDrafts();
  }
});

it('xóa một lịch và xóa mọi nháp khi phiên đăng nhập kết thúc', () => {
  const pairs = [
    ['owner', 'job'],
    ['owner', 'other-job'],
    ['other-owner', 'job'],
  ] as const;
  for (const [ownerId, bookingId] of pairs) saveRecheckDraft(ownerId, bookingId, complete);

  clearRecheckDraft('owner', 'job');
  expect(getRecheckDraft('owner', 'job')).toEqual({ answers: {}, photoUris: [] });
  expect(getRecheckDraft('owner', 'other-job')).toEqual(complete);
  expect(getRecheckDraft('other-owner', 'job')).toEqual(complete);

  clearRecheckDrafts();
  for (const [ownerId, bookingId] of pairs) {
    expect(getRecheckDraft(ownerId, bookingId)).toEqual({ answers: {}, photoUris: [] });
  }
});
