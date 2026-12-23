/**
 * Tab Tin đăng: hàng đợi theo trạng thái và chi tiết một tin (docs/specs/resale.md mục 6.6, 11).
 */
import type { AdminResaleListing, AdminResaleListingDetail } from '@homecare/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api-client';
import { Failure, Queue } from '../support/ui';
import { Decisions } from './Decisions';
import { ListingFacts, price, reportInForce } from './ListingFacts';
import { listingDecisions, listingFilters, listingLabel } from './resale';

export function Listings() {
  return (
    <Queue<AdminResaleListing>
      path="/admin/resale/listings"
      labels={listingFilters}
      initial="ALL"
      noun="tin"
      prompt="tin để xem phiếu và lịch sử"
      summary={(listing) => <Summary listing={listing} />}
      detail={(id) => <Detail id={id} />}
    />
  );
}

// Hãng model, người bán (kèm "đang bị khóa"), giá, nhãn `listingLabel`, số báo cáo đang chờ.
function Summary({ listing }: { listing: AdminResaleListing }) {
  return (
    <span className="block min-w-0 space-y-1 break-words">
      <span className="block font-semibold">
        {listing.brand} {listing.model}
      </span>
      <span className="block text-slate-600">
        {listing.seller.name}
        {listing.seller.blocked && <strong className="text-rose-700"> (đang bị khóa)</strong>}
      </span>
      <span className="block text-slate-600">{price(listing.askingPrice)}</span>
      <span className="block text-xs text-slate-500">
        {listingLabel(listing)} · {listing.openReports} báo cáo đang chờ
      </span>
    </span>
  );
}

// Tải `/admin/resale/listings/:id`, hiện `ListingFacts` rồi `Decisions`.
function Detail({ id }: { id: string }) {
  const url = `/admin/resale/listings/${id}`;
  const detail = useQuery({
    queryKey: [url],
    queryFn: () => api<AdminResaleListingDetail>(url),
    staleTime: 0,
  });
  const listing = detail.data;
  if (!listing)
    return detail.isPending ? (
      <p>Đang tải tin…</p>
    ) : (
      <Failure error={detail.error} retry={() => detail.refetch()} />
    );
  return (
    <div className="space-y-4">
      <ListingFacts listing={listing} />
      <Failure error={detail.error} retry={() => detail.refetch()} />
      <Decisions
        kinds={listingDecisions(listing)}
        target={{ listingId: listing.id, sellerId: listing.seller.id }}
        invalidatable={reportInForce(listing)}
      />
    </div>
  );
}
