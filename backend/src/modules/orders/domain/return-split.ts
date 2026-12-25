/**
 * Chia tiền khi hủy hoặc trả hàng (docs/specs/market.md mục 6, bảng "Lý do trả"): mỗi lý do là một luật riêng.
 * [GoF: Strategy] Bốn cách chia có cùng đầu vào, đầu ra; tách ra để từng luật đọc khớp một dòng của bảng và kiểm riêng
 * được. Thêm lý do mới mà quên luật thì TypeScript báo lỗi ngay ở `returnSplits`.
 * Hàm thuần: không đụng database, `OrderMoneyService` ghi các bút toán trả về trong cùng giao dịch.
 */
import type { ReturnReason } from '@homecare/shared';
import type { OrderAccount } from '../../../generated/prisma/client';

export type SplitReason = ReturnReason | 'CANCEL';
export type SplitOrder = {
  sellerId: string;
  subtotal: number;
  shipping: number;
  protection: number;
  total: number;
};
export type Posting = {
  debit: OrderAccount;
  credit: OrderAccount;
  amount: number;
  ownerId?: string;
};
export type Split = {
  /** Số tiền trả lại người mua. */
  refund: number;
  postings: Posting[];
};
/** `covered`: phần phí mà quỹ bảo vệ trả được, đã khóa và tính trước; chỉ lý do hỏng khi giao dùng tới. */
type SplitStrategy = (order: SplitOrder, covered: number) => Split;

/** Phí giao hai chiều: chở đi và chở về. */
export const roundTrip = ({ shipping }: Pick<SplitOrder, 'shipping'>) => shipping * 2;

const cancelled: SplitStrategy = ({ total }) => ({ refund: total, postings: [] });

/** Người mua chịu phí giao hai chiều và phí bảo vệ; tiền hàng không đủ phí về thì hoàn 0 đồng, không âm. */
const changedMind: SplitStrategy = ({ subtotal, shipping, protection }) => {
  const back = Math.min(subtotal, shipping);
  return {
    refund: subtotal - back,
    postings: [
      { debit: 'ESCROW', credit: 'CARRIER', amount: shipping + back },
      { debit: 'ESCROW', credit: 'FUND', amount: protection },
    ],
  };
};

/** Không giới hạn theo số dư: người bán có thể âm và bù bằng lần bán tiếp theo. */
const sellerFault: SplitStrategy = (order) => ({
  refund: order.total,
  postings: [
    { debit: 'SELLER', credit: 'CARRIER', amount: roundTrip(order), ownerId: order.sellerId },
  ],
});

/** Hãng đền giá hàng cho người bán. Phí hai chiều do quỹ trả trong phần còn dư, thiếu thì sàn bù. */
const damagedInTransit: SplitStrategy = (order, covered) => ({
  refund: order.total,
  postings: [
    {
      debit: 'CARRIER_RECEIVABLE',
      credit: 'SELLER',
      amount: order.subtotal,
      ownerId: order.sellerId,
    },
    { debit: 'FUND', credit: 'CARRIER', amount: covered },
    { debit: 'PLATFORM_EXPENSE', credit: 'CARRIER', amount: roundTrip(order) - covered },
  ],
});

export const returnSplits: Record<SplitReason, SplitStrategy> = {
  CANCEL: cancelled,
  CHANGE_OF_MIND: changedMind,
  WRONG_ITEM: sellerFault,
  COUNTERFEIT: sellerFault,
  DEFECT: sellerFault,
  DAMAGED_IN_TRANSIT: damagedInTransit,
};
