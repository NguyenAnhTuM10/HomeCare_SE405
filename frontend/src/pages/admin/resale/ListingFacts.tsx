/**
 * Dữ kiện của một tin để admin đối chiếu, dùng chung cho tab Tin đăng và tab Báo cáo.
 * Thứ tự: tình trạng tin → ảnh đang hiện cạnh ảnh chụp lúc kiểm định → phiếu, serial, ảnh nhãn → lịch sử.
 */
import {
  HOME_CATEGORY_LABELS,
  type AdminResaleListingDetail,
  type ResaleCategory,
} from '@homecare/shared';
import { useState } from 'react';
import { date, Modal, Photo } from '../support/ui';
import { answerLabels, gradeLabels, listingLabel, statusLabels } from './resale';

const categoryLabels: Record<ResaleCategory, string> = HOME_CATEGORY_LABELS;
// Lý do trong lịch sử là mã của server; chữ admin tự gõ (khóa, mở khóa người bán) thì hiện nguyên văn.
const historyLabels: Record<string, string> = {
  listing_created: 'Tạo tin',
  listing_updated: 'Sửa hồ sơ máy',
  inspection_booked: 'Đặt kiểm định',
  inspection_cancelled: 'Hủy lịch kiểm định',
  inspection_issued: 'Phát hành phiếu',
  inspection_invalidated: 'Vô hiệu phiếu',
  listing_expired: 'Hết hạn phiếu',
  listing_published: 'Đăng tin',
  listing_hidden: 'Ẩn tin',
};

export const price = (value: number | null) =>
  value === null ? 'Chưa đặt giá' : `${value.toLocaleString('vi-VN')}đ`;

const isExpired = (expiresAt: string | null) =>
  expiresAt !== null && Date.parse(expiresAt) <= Date.now();

// Chỉ phiếu đã nộp, chưa hết hạn, chưa bị vô hiệu mới còn gì để vô hiệu (mục 5).
export const reportInForce = ({ inspection }: AdminResaleListingDetail) =>
  !!inspection?.submittedAt && !inspection.invalidated && !isExpired(inspection.expiresAt);

export function ListingFacts({ listing }: { listing: AdminResaleListingDetail }) {
  const { inspection, seller } = listing;
  return (
    <div className="min-w-0 space-y-4 break-words">
      <header className="space-y-1 pr-8">
        <p className="font-semibold text-sky-700">{listingLabel(listing)}</p>
        <h2 className="text-lg font-bold">
          {listing.brand} {listing.model}
        </h2>
        <p className="text-slate-600">
          {categoryLabels[listing.category]} · {price(listing.askingPrice)}
        </p>
        <p>
          Người bán: {seller.name}
          {seller.blocked && <strong className="text-rose-700"> (đang bị khóa)</strong>}
        </p>
        <p className="text-slate-500">
          Tạo lúc {date(listing.createdAt)} · {listing.openReports} báo cáo đang chờ
        </p>
        {listing.suspended && listing.suspendReason && (
          <p className="whitespace-pre-wrap rounded-lg bg-rose-50 p-3 text-rose-800">
            Lý do treo: {listing.suspendReason}
          </p>
        )}
      </header>

      <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <Gallery
          title="Ảnh đang hiện trên tin"
          paths={listing.photos.map((id) => `/resale/media/listing/${listing.id}/${id}`)}
        />
        {inspection && (
          <Gallery
            title="Ảnh chụp lúc kiểm định"
            paths={inspection.snapshotPhotos.map(
              (id) => `/resale/media/inspection/${inspection.bookingId}/${id}`,
            )}
          />
        )}
      </div>

      {inspection ? (
        <Inspection inspection={inspection} />
      ) : (
        <p className="border-t pt-4 text-slate-500">Chưa có phiếu kiểm định.</p>
      )}

      <section className="space-y-2 border-t pt-4">
        <h3 className="font-bold">Lịch sử tin</h3>
        {listing.history.length === 0 && <p className="text-slate-500">Chưa có lịch sử.</p>}
        <ul className="space-y-2">
          {listing.history.map((entry, i) => (
            <li key={i}>
              <p className="text-xs text-slate-500">{date(entry.createdAt)}</p>
              <p>
                {entry.from ? `${statusLabels[entry.from]} → ` : ''}
                {statusLabels[entry.to]} · {historyLabels[entry.reason] ?? entry.reason}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Inspection({
  inspection,
}: {
  inspection: NonNullable<AdminResaleListingDetail['inspection']>;
}) {
  // Mục có lỗi, chưa kiểm được phải đập vào mắt trước; mục đạt gom lại.
  const problems = inspection.items.filter((item) => item.answer !== 'OK');
  const passed = inspection.items.filter((item) => item.answer === 'OK');
  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="font-bold">Phiếu kiểm định</h3>
      <p className="font-semibold">
        {inspection.submittedAt
          ? `Kết luận: ${inspection.grade ? gradeLabels[inspection.grade] : 'Chưa có'}`
          : 'Kỹ thuật viên chưa nộp phiếu.'}
      </p>
      <InspectionRepair inspection={inspection} />
      {/* Ba tình trạng này làm phiếu không còn đáng tin để hiện tin, nên ghi bằng chữ (mục 5, 6.1). */}
      {inspection.invalidated && <Warning>Phiếu đã vô hiệu.</Warning>}
      {inspection.underDispute && <Warning>Lịch kiểm định đang bị khiếu nại.</Warning>}
      {isExpired(inspection.expiresAt) && <Warning>Phiếu đã hết hạn.</Warning>}
      <div className="space-y-1 text-slate-600">
        <p className="break-all">Mã lịch {inspection.bookingId}</p>
        <p>Kỹ thuật viên: {inspection.technician?.name ?? 'Chưa gán'}</p>
        {inspection.submittedAt && <p>Nộp lúc {date(inspection.submittedAt)}</p>}
        {inspection.expiresAt && <p>Hạn đến {date(inspection.expiresAt)}</p>}
        <p className="break-all">Serial: {inspection.serial ?? 'Không có'}</p>
      </div>
      {inspection.labelPhoto && (
        <Gallery
          title="Ảnh nhãn máy"
          paths={[`/resale/media/inspection/${inspection.bookingId}/${inspection.labelPhoto}`]}
        />
      )}
      {problems.length > 0 && (
        <ul className="space-y-2">
          {problems.map((item) => (
            <li key={item.code} className="rounded-lg bg-amber-50 p-3">
              <p className="font-semibold">
                {item.label}: {answerLabels[item.answer]}
              </p>
              {item.note && <p className="whitespace-pre-wrap">{item.note}</p>}
            </li>
          ))}
        </ul>
      )}
      {passed.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">{passed.length} mục đạt</summary>
          <ul className="mt-2 space-y-1">
            {passed.map((item) => (
              <li key={item.code}>
                {item.label}
                {item.note && <span className="text-slate-500"> — {item.note}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function InspectionRepair({
  inspection: { repair, firstItems, items, bookingId, recheckPhotos },
}: {
  inspection: NonNullable<AdminResaleListingDetail['inspection']>;
}) {
  if (!repair) return null;

  // Mục 6.2: ghép theo mã mục để admin thấy ngay kết quả đổi và phát hiện báo lỗi khống.
  const firstByCode = new Map(firstItems?.map((item) => [item.code, item]));
  const changed = items.flatMap((after) => {
    const before = firstByCode.get(after.code);
    return before && before.answer !== after.answer ? [{ before, after }] : [];
  });

  return (
    <section className="min-w-0 space-y-2 rounded-lg border p-3 [overflow-wrap:anywhere]">
      <h4 className="font-bold">Sửa trong lượt kiểm định</h4>
      <p>Hạng mục: {repair.items.join(', ')}</p>
      <p className="text-slate-600">Kiểm lại lúc {date(repair.at)}</p>
      {repair.passed ? (
        <p className="font-semibold">Kiểm lại: đạt</p>
      ) : (
        <Warning>Kiểm lại: chưa đạt, tiền sửa không được tính</Warning>
      )}
      {changed.length > 0 && (
        <ul className="space-y-2">
          {changed.map(({ before, after }) => (
            <li key={after.code} className="space-y-1 rounded-lg bg-amber-50 p-3">
              <p className="font-semibold">{after.label}</p>
              <p className="whitespace-pre-wrap">
                Lần đầu: {answerLabels[before.answer]}
                {before.note && ` — ${before.note}`}
              </p>
              <p className="whitespace-pre-wrap">
                <span aria-hidden="true">→ </span>Kiểm lại: {answerLabels[after.answer]}
                {after.note && ` — ${after.note}`}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Gallery
        title="Ảnh sau sửa"
        paths={recheckPhotos.map((id) => `/resale/media/inspection/${bookingId}/${id}`)}
      />
    </section>
  );
}

function Warning({ children }: { children: string }) {
  return <p className="rounded-lg bg-rose-50 p-3 font-semibold text-rose-800">{children}</p>;
}

// Ảnh thu nhỏ, bấm (hoặc Enter) thì mở to. `Photo` tải ảnh kèm token nên chỉ nhận đường dẫn API.
export function Gallery({ title, paths }: { title: string; paths: string[] }) {
  const [open, setOpen] = useState<{ path: string; alt: string }>();
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="font-bold">{title}</h3>
      {paths.length === 0 && <p className="text-slate-500">Không có ảnh.</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">
        {paths.map((path, i) => {
          const alt = `${title} ${i + 1}`;
          return (
            <button key={path} type="button" onClick={() => setOpen({ path, alt })}>
              <Photo
                className="aspect-square w-full rounded-lg border object-cover"
                alt={alt}
                path={path}
              />
            </button>
          );
        })}
      </div>
      {open && (
        <Modal title={title} close={() => setOpen(undefined)}>
          <Photo className="max-h-[72vh] w-full object-contain" alt={open.alt} path={open.path} />
        </Modal>
      )}
    </div>
  );
}
