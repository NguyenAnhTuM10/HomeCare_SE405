// Bảng trạng thái cuộc trò chuyện riêng và cuộc của gian hàng (market.md mục 4.2).
import { isHiddenFromViewer, sendRefusal, threadState, type ThreadFacts } from './direct-policy';

const facts = (patch: Partial<ThreadFacts>): ThreadFacts => ({
  shopOpen: null,
  relation: 'NONE',
  request: null,
  declined: false,
  sent: 0,
  ...patch,
});

describe('threadState', () => {
  it.each<[string, Partial<ThreadFacts>, string, number | null, boolean]>([
    ['bạn bè', { relation: 'FRIENDS' }, 'OPEN', null, true],
    [
      'bạn bè dù lời mời cũ từng bị từ chối',
      { relation: 'FRIENDS', request: 'THEIRS', declined: true },
      'OPEN',
      null,
      true,
    ],
    ['theo dõi, chưa gửi tin nào', { relation: 'FOLLOWING' }, 'REQUEST_SENT', 3, true],
    [
      'lời mời đã gửi 2 tin',
      { relation: 'FOLLOWING', request: 'MINE', sent: 2 },
      'REQUEST_SENT',
      1,
      true,
    ],
    [
      'lời mời đủ 3 tin',
      { relation: 'FOLLOWING', request: 'MINE', sent: 3 },
      'REQUEST_SENT',
      0,
      false,
    ],
    [
      'bị từ chối vẫn thấy đang chờ',
      { relation: 'FOLLOWING', request: 'MINE', declined: true, sent: 1 },
      'REQUEST_SENT',
      2,
      true,
    ],
    [
      'lời mời cũ của người kia không tính vào mình',
      { relation: 'FOLLOWING', request: 'THEIRS', sent: 3 },
      'REQUEST_SENT',
      3,
      true,
    ],
    [
      'nhận lời mời',
      { relation: 'FOLLOWS_ME', request: 'THEIRS' },
      'REQUEST_RECEIVED',
      null,
      false,
    ],
    [
      'đã từ chối',
      { relation: 'FOLLOWS_ME', request: 'THEIRS', declined: true },
      'READ_ONLY',
      null,
      false,
    ],
    ['hết là bạn, người kia chưa gửi lại', { relation: 'FOLLOWS_ME' }, 'READ_ONLY', null, false],
    [
      'không theo dõi, lời mời của mình còn lại',
      { relation: 'FOLLOWS_ME', request: 'MINE', sent: 1 },
      'READ_ONLY',
      null,
      false,
    ],
    ['người gửi đã bỏ theo dõi', { relation: 'NONE', request: 'THEIRS' }, 'READ_ONLY', null, false],
    ['người lạ', {}, 'READ_ONLY', null, false],
    ['gian hàng mở, không cần theo dõi', { shopOpen: true }, 'OPEN', null, true],
    [
      'gian hàng đóng, dù là bạn',
      { shopOpen: false, relation: 'FRIENDS' },
      'READ_ONLY',
      null,
      false,
    ],
  ])('%s', (_, patch, status, requestLeft, canSend) => {
    expect(threadState(facts(patch))).toEqual({ status, requestLeft, canSend });
  });
});

describe('sendRefusal', () => {
  it.each<[Partial<ThreadFacts>, string | undefined]>([
    [{ relation: 'FRIENDS' }, undefined],
    [{ relation: 'FOLLOWING', request: 'MINE', sent: 2 }, undefined],
    [{ relation: 'FOLLOWING', request: 'MINE', sent: 3 }, 'SOCIAL_REQUEST_LIMIT'],
    [{ relation: 'FOLLOWS_ME', request: 'THEIRS' }, 'SOCIAL_REQUEST_PENDING'],
    [{ relation: 'NONE' }, 'SOCIAL_NOT_FRIENDS'],
  ])('%o', (patch, code) => {
    expect(sendRefusal(threadState(facts(patch)))?.code).toBe(code);
  });
});

describe('isHiddenFromViewer', () => {
  it('ẩn lời mời đã từ chối và cuộc chưa có tin mà mình không gửi được', () => {
    const declined = facts({ relation: 'FOLLOWS_ME', request: 'THEIRS', declined: true });
    expect(isHiddenFromViewer(declined, true)).toBe(true);
    expect(isHiddenFromViewer(facts({ relation: 'FOLLOWS_ME' }), false)).toBe(true);
    expect(isHiddenFromViewer(facts({ relation: 'FOLLOWS_ME' }), true)).toBe(false);
    expect(isHiddenFromViewer(facts({ relation: 'FOLLOWING' }), false)).toBe(false);
    expect(isHiddenFromViewer(facts({ shopOpen: false }), false)).toBe(false);
  });
});
