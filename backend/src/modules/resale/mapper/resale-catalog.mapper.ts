/** Dựng tin đồ cũ thành thẻ món của chợ chung. */
import { isInspectedCategory, type MarketQuery } from '@homecare/shared';
import type { MarketEntry } from '../../../common/market/market-page';
import { modelKey } from '../../../common/market/model-key';
import type { ResaleListing } from '../../../generated/prisma/client';
import { USED_COMMISSION_PERCENT } from '../../../common/market/commission';
import { photoIdOf } from './resale.mapper';

function availabilityOf(row: ResaleListing, now: Date) {
  if (row.soldAt) return 'SOLD';
  return row.heldUntil && row.heldUntil > now ? 'HELD' : 'AVAILABLE';
}

function sortValue(row: ResaleListing, sort: MarketQuery['sort']) {
  if (sort === 'NEWEST') return row.publishedAt!.getTime();
  return sort === 'COMMISSION_DESC' ? USED_COMMISSION_PERCENT : row.askingPrice!;
}

export function listingEntry(
  row: ResaleListing,
  viewerId: string | null,
  sort: MarketQuery['sort'],
  now: Date,
): MarketEntry {
  const ref = { kind: 'LISTING' as const, id: row.id };
  const photo = row.photoKeys[0];
  return {
    ref,
    value: sortValue(row, sort),
    ownerId: row.sellerId,
    modelKey: row.modelKey ?? modelKey(row.brand, row.model),
    // Đồ cũ một mức cố định nên không bao giờ có lần hạ.
    commissionCuts: [],
    card: {
      ref,
      availability: availabilityOf(row, now),
      title: row.title ?? [row.brand, row.model].join(' '),
      category: row.category,
      price: row.askingPrice,
      priceMax: null,
      photoPath: photo ? `/resale/media/listing/${row.id}/${photoIdOf(photo)}` : null,
      badge: isInspectedCategory(row.category) ? 'INSPECTED' : 'SELF_DECLARED',
      // Module market điền tên tự đặt và publicId; ở đây không trả họ tên thật.
      seller: null,
      district: row.district,
      commissionPercent: USED_COMMISSION_PERCENT,
      soldCount: row.soldAt ? 1 : 0,
      isMine: row.sellerId === viewerId,
    },
  };
}
