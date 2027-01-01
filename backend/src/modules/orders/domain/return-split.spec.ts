/** Từng luật chia tiền theo bảng "Lý do trả" của market.md, số thật của hai ví dụ trong tài liệu. */
import { returnReasonSchema, sellerReturnFee } from '@homecare/shared';
import { returnSplits, type SplitOrder } from './return-split';

const used: SplitOrder = {
  sellerId: 'nguoi-ban',
  subtotal: 3_500_000,
  shipping: 120_000,
  protection: 70_000,
  total: 3_690_000,
};

describe('chia tiền khi trả hàng', () => {
  it('hủy trước khi giao: hoàn đủ, không ai chịu gì', () => {
    expect(returnSplits.CANCEL(used, 0)).toEqual({ refund: 3_690_000, postings: [] });
  });

  it.each(['WRONG_ITEM', 'COUNTERFEIT', 'DEFECT'] as const)(
    '%s: hoàn đủ, người bán chịu phí giao hai chiều',
    (reason) => {
      expect(returnSplits[reason](used, 0)).toEqual({
        refund: 3_690_000,
        postings: [{ debit: 'SELLER', credit: 'CARRIER', amount: 240_000, ownerId: 'nguoi-ban' }],
      });
    },
  );

  // App báo trước phí bằng sellerReturnFee, sổ trừ bằng returnSplits: hai nơi phải ra cùng một số.
  it.each(returnReasonSchema.options)('%s: phí báo trước khớp phí bị trừ', (reason) => {
    const cost = returnSplits[reason](used, 0).postings.find(({ debit }) => debit === 'SELLER');
    expect(sellerReturnFee(reason, used.shipping)).toBe(cost?.amount ?? 0);
  });

  it('hỏng khi giao: hãng đền người bán, quỹ trả trước, thiếu thì sàn bù', () => {
    expect(returnSplits.DAMAGED_IN_TRANSIT(used, 70_000)).toEqual({
      refund: 3_690_000,
      postings: [
        {
          debit: 'CARRIER_RECEIVABLE',
          credit: 'SELLER',
          amount: 3_500_000,
          ownerId: 'nguoi-ban',
        },
        { debit: 'FUND', credit: 'CARRIER', amount: 70_000 },
        { debit: 'PLATFORM_EXPENSE', credit: 'CARRIER', amount: 170_000 },
      ],
    });
  });

  it('đổi ý: người mua chịu phí, tiền ra khỏi phần sàn giữ vừa đủ tổng đã trả', () => {
    const { refund, postings } = returnSplits.CHANGE_OF_MIND(used, 0);
    expect(refund).toBe(3_380_000);
    expect(refund + postings.reduce((sum, { amount }) => sum + amount, 0)).toBe(used.total);
  });

  it('đổi ý với món rẻ hơn phí về thì hoàn 0 đồng, không âm', () => {
    const cheap = { ...used, subtotal: 20_000, protection: 3_000, total: 143_000 };
    const { refund, postings } = returnSplits.CHANGE_OF_MIND(cheap, 0);
    expect(refund).toBe(0);
    expect(postings.reduce((sum, { amount }) => sum + amount, 0)).toBe(cheap.total);
  });
});
