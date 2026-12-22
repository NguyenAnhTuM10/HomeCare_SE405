/**
 * Layer domain: luật trả giá (spec §6.9), hàm thuần, test không cần DB.
 * Service gọi sau khi đã khóa tin và đọc lại giá đăng.
 */
import { minResaleOffer, RESALE_OFFER_MAX_PER_DAY, type ResaleOfferStatus } from '@homecare/shared';
import { AppException } from '../../../common/http/app.exception';

export const OFFER_WINDOW_MS = 24 * 3_600_000;

// Từ `minResaleOffer` tới dưới giá đăng. Ngoài khung thì RESALE_OFFER_TOO_LOW (400).
export function assertOfferAmount(amount: number, askingPrice: number): void {
  if (!Number.isInteger(amount) || amount < minResaleOffer(askingPrice) || amount >= askingPrice)
    throw new AppException('RESALE_OFFER_TOO_LOW', 'Giá đề nghị nằm ngoài khoảng cho phép', 400);
}

// `recent` là số đề nghị của người mua cho tin này trong 24 giờ trượt. Đủ 3 thì RESALE_OFFER_LIMIT (429).
export function assertOfferQuota(recent: number): void {
  if (recent >= RESALE_OFFER_MAX_PER_DAY)
    throw new AppException(
      'RESALE_OFFER_LIMIT',
      'Bạn đã trả giá đủ 3 lần cho tin này trong 24 giờ',
      429,
    );
}

// Chỉ trả lời được đề nghị PENDING, tin còn hiện và giá đăng chưa đổi; còn lại RESALE_OFFER_INVALID (409).
export function assertAnswerable(
  offer: { status: ResaleOfferStatus; listingPrice: number },
  listing: { visible: boolean; askingPrice: number | null },
): void {
  if (offer.status !== 'PENDING' || !listing.visible || offer.listingPrice !== listing.askingPrice)
    throw AppException.conflict('RESALE_OFFER_INVALID', 'Đề nghị trả giá không còn hiệu lực');
}
