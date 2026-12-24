/** Tính tiền lúc đặt hàng: tách giỏ thành đơn con, phí, hoa hồng và tiền người bán nhận. Hàm thuần, chỉ dùng giá server. */
import {
  itemRefKey,
  type ItemRef,
  type MarketItemCard,
  type OrderChannel,
  type OrderLineView,
  type SellerQuote,
} from '@homecare/shared';
import { USED_COMMISSION_PERCENT } from '../../../common/market/commission';
import { fees } from './fees';

export const MAX_COMMISSION_PERCENT = 20;

export type QuotedLine = OrderLineView & {
  sellerId: string;
  seller: NonNullable<MarketItemCard['seller']>;
  district: string;
  photoKey: string | null;
};
export type Attribution = {
  ref: ItemRef;
  clickId: string;
  referrerId: string;
  ratePercent: number;
};
export type QuotedGroup = {
  sellerId: string;
  platformFee: number;
  view: SellerQuote;
  lines: QuotedLine[];
};

const viewOf = (line: QuotedLine): OrderLineView => ({
  ref: line.ref,
  variantId: line.variantId,
  qty: line.qty,
  title: line.title,
  variantLabel: line.variantLabel,
  category: line.category,
  photoPath: line.photoPath,
  unitPrice: line.unitPrice,
});

function quote(lines: QuotedLine[], district: string): QuotedGroup {
  const { seller, sellerId, ref } = lines[0];
  const channel: OrderChannel = ref.kind === 'LISTING' ? 'RESALE' : 'SHOP';
  const { platformFee, ...amounts } = fees(channel, lines, district);
  return {
    sellerId,
    platformFee,
    view: { channel, seller, items: lines.map(viewOf), ...amounts },
    lines,
  };
}

/** Mỗi đơn con là một người bán và một loại hàng, vì đồ mới và đồ cũ khác phí và khác hạn trả. */
export function quoteGroups(lines: QuotedLine[], district: string): QuotedGroup[] {
  const groups = new Map<string, QuotedLine[]>();
  for (const line of lines) {
    const key = line.sellerId + line.ref.kind;
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  return [...groups.values()].map((group) => quote(group, district));
}

/** Hoa hồng tính trên tiền hàng thực trả của từng dòng, làm tròn xuống; `undefined` khi không ai được hưởng. */
export function commissionOf(line: QuotedLine, buyerId: string, clicks: Attribution[]) {
  const click = clicks.find(({ ref }) => itemRefKey(ref) === itemRefKey(line.ref));
  if (!click || [buyerId, line.sellerId].includes(click.referrerId)) return undefined;
  const ratePercent = line.ref.kind === 'LISTING' ? USED_COMMISSION_PERCENT : click.ratePercent;
  if (ratePercent <= 0 || ratePercent > MAX_COMMISSION_PERCENT) return undefined;
  const amount = Math.floor((line.qty * line.unitPrice * ratePercent) / 100);
  return { referrerId: click.referrerId, clickId: click.clickId, ratePercent, amount };
}

/** Shop trả hoa hồng từ tiền bán; đồ cũ thì sàn trả nên người bán không bị trừ thêm. */
export function sellerNetOf({ view, platformFee }: QuotedGroup, rewards: { amount: number }[]) {
  const paidBySeller =
    view.channel === 'SHOP' ? rewards.reduce((sum, { amount }) => sum + amount, 0) : 0;
  return view.subtotal - platformFee - paidBySeller;
}
