/**
 * Unit cho chế độ chat khi tin bị treo hoặc người tham gia bị khóa (spec §6.8).
 * Kiểm trực tiếp policy mà cả luồng đọc và ghi chat dùng chung.
 */
import type { ThreadRow } from '../repository/resale-chat.repository';
import { threadMode } from './resale-chat.service';

function hiddenThread(suspended: boolean, disputeOpen: boolean): ThreadRow {
  return {
    listing: { status: 'HIDDEN', suspended, currentInspection: { disputeOpen } },
  } as ThreadRow;
}

describe('resale thread mode', () => {
  it.each([
    [false, false, false, 'OPEN'],
    [true, false, false, 'READ_ONLY'],
    [false, true, false, 'READ_ONLY'],
    [false, false, true, 'READ_ONLY'],
  ] as const)(
    'with suspended=%s, disputeOpen=%s and participantBlocked=%s returns %s',
    (suspended, disputeOpen, participantBlocked, expected) => {
      expect(threadMode(hiddenThread(suspended, disputeOpen), participantBlocked)).toBe(expected);
    },
  );
});
