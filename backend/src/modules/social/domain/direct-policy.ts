/** Domain (thuần): người xem được làm gì trong một cuộc trò chuyện (docs/specs/market.md mục 4.2). */
import { MESSAGE_REQUEST_MAX, type DirectThreadStatus, type Relation } from '@homecare/shared';

export type ThreadFacts = {
  /** `null` là cuộc riêng; có giá trị là cuộc của gian hàng, gian hàng đang mở hay đóng. */
  shopOpen: boolean | null;
  relation: Relation;
  /** Ai gửi lời mời chưa được chấp nhận. */
  request: 'MINE' | 'THEIRS' | null;
  declined: boolean;
  /** Số tin người xem đã gửi trong lời mời của chính mình. */
  sent: number;
};

export type ThreadState = {
  status: DirectThreadStatus;
  requestLeft: number | null;
  canSend: boolean;
};

const state = (status: DirectThreadStatus, requestLeft: number | null = null): ThreadState => ({
  status,
  requestLeft,
  canSend: status === 'OPEN' || (status === 'REQUEST_SENT' && !!requestLeft),
});

export function threadState({
  shopOpen,
  relation,
  request,
  declined,
  sent,
}: ThreadFacts): ThreadState {
  // Gian hàng không dính tới theo dõi: chỉ cần còn mở.
  if (shopOpen !== null) return state(shopOpen ? 'OPEN' : 'READ_ONLY');
  if (relation === 'FRIENDS') return state('OPEN');
  // Bị từ chối cũng vẫn là "đang chờ" để người gửi không biết.
  if (relation === 'FOLLOWING')
    return state(
      'REQUEST_SENT',
      Math.max(0, MESSAGE_REQUEST_MAX - (request === 'MINE' ? sent : 0)),
    );
  if (relation === 'FOLLOWS_ME' && request === 'THEIRS' && !declined)
    return state('REQUEST_RECEIVED');
  return state('READ_ONLY');
}

/** Lý do không gửi được, `undefined` là gửi được. */
export function sendRefusal({ status, canSend }: ThreadState) {
  if (canSend) return undefined;
  if (status === 'REQUEST_SENT')
    return {
      code: 'SOCIAL_REQUEST_LIMIT' as const,
      message: `Bạn chỉ gửi được ${MESSAGE_REQUEST_MAX} tin khi chưa được chấp nhận`,
    };
  if (status === 'REQUEST_RECEIVED')
    return {
      code: 'SOCIAL_REQUEST_PENDING' as const,
      message: 'Hãy chấp nhận lời mời trước khi trả lời',
    };
  return { code: 'SOCIAL_NOT_FRIENDS' as const, message: 'Hãy theo dõi trước khi nhắn tin' };
}

/** Danh sách bỏ cuộc riêng đã từ chối, và cuộc chưa có tin mà người xem cũng không gửi được. */
export function isHiddenFromViewer(facts: ThreadFacts, hasMessages: boolean): boolean {
  if (facts.shopOpen !== null || threadState(facts).status !== 'READ_ONLY') return false;
  return !hasMessages || (facts.request === 'THEIRS' && facts.declined);
}
