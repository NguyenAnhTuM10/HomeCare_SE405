/**
 * Tab Báo cáo: mô tả và ảnh của người báo đặt cạnh phiếu để admin đối chiếu (docs/specs/resale.md mục 6.6).
 */
import type { AdminResaleReport, AdminResaleReportDetail } from '@homecare/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api-client';
import { date, Failure, Queue } from '../support/ui';
import { Decisions } from './Decisions';
import { Gallery, ListingFacts, reportInForce } from './ListingFacts';
import { reasonLabels, reportDecisions, reportFilters, sellerDecision } from './resale';

export function Reports() {
  return (
    <Queue<AdminResaleReport>
      path="/admin/resale/reports"
      labels={reportFilters}
      initial="OPEN"
      noun="báo cáo"
      prompt="báo cáo để đối chiếu với phiếu"
      summary={(report) => <Summary report={report} />}
      detail={(id) => <Detail id={id} />}
    />
  );
}

// Lý do, máy, hai dòng mô tả, giờ gửi.
function Summary({ report }: { report: AdminResaleReport }) {
  return (
    <span className="block min-w-0 space-y-1 break-words">
      <span className="block font-semibold">{reasonLabels[report.reason]}</span>
      <span className="block text-slate-600">
        {report.listing.brand} {report.listing.model}
      </span>
      <span className="line-clamp-2 text-slate-600">{report.description}</span>
      <span className="block text-xs text-slate-500">{date(report.createdAt)}</span>
    </span>
  );
}

/**
 * Tải `/admin/resale/reports/:id`. Phần trên: lý do, người báo, mô tả, ảnh báo cáo; đã xử lý thì hiện quyết định.
 * Phần dưới: `ListingFacts` của `listingDetail` (phiếu lúc bị báo). Cuối: `Decisions` của báo cáo.
 */
function Detail({ id }: { id: string }) {
  const url = `/admin/resale/reports/${id}`;
  const detail = useQuery({
    queryKey: [url],
    queryFn: () => api<AdminResaleReportDetail>(url),
    staleTime: 0,
  });
  const report = detail.data;
  if (!report)
    return detail.isPending ? (
      <p>Đang tải báo cáo…</p>
    ) : (
      <Failure error={detail.error} retry={() => detail.refetch()} />
    );
  const { listingDetail } = report;
  return (
    <div className="space-y-4">
      {/* Mục 6.6: từ `lg` lời người báo nằm cạnh phiếu để đối chiếu; màn hẹp thì báo cáo ở trên. */}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <section className="min-w-0 space-y-3 break-words">
          <header className="space-y-1 pr-8 lg:pr-0">
            <h2 className="text-lg font-bold">{reasonLabels[report.reason]}</h2>
            <p className="font-semibold text-sky-700">{reportFilters[report.status]}</p>
            <p className="text-slate-600">
              {report.reporter.name} báo lúc {date(report.createdAt)}
            </p>
          </header>
          <p className="whitespace-pre-wrap">{report.description}</p>
          <Gallery
            title="Ảnh người báo gửi"
            paths={report.photos.map((photo) => `/resale/media/report/${report.id}/${photo}`)}
          />
          {report.status !== 'OPEN' && (
            <div className="space-y-1 rounded-lg bg-slate-50 p-4">
              <strong>Quyết định: {reportFilters[report.status]}</strong>
              {report.resolution && <p className="whitespace-pre-wrap">{report.resolution}</p>}
              {report.resolvedAt && <p>{date(report.resolvedAt)}</p>}
            </div>
          )}
        </section>
        <div className="min-w-0 space-y-2">
          <p className="pr-8 text-xs text-slate-500">
            Phiếu kiểm định bên dưới là phiếu lúc bị báo.
          </p>
          <ListingFacts listing={listingDetail} />
        </div>
      </div>
      <Failure error={detail.error} retry={() => detail.refetch()} />
      <Decisions
        kinds={[...reportDecisions(report), sellerDecision(listingDetail.seller)]}
        target={{
          listingId: report.listing.id,
          sellerId: listingDetail.seller.id,
          reportId: report.id,
        }}
        invalidatable={reportInForce(listingDetail)}
      />
    </div>
  );
}
