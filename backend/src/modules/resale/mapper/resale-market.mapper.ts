/**
 * Layer mapper: chọn từng trường công khai theo spec §6.5, §7.
 * Service truyền nhãn theo phiên bản checklist và thông tin liên hệ từ identity.
 */
import type { ResaleMarketCard, ResaleMarketDetail } from '@homecare/shared';
import type { AccountContact } from '../../identity';
import type { ResaleRepository } from '../repository/resale.repository';
import { inspectionResults, photoIdOf } from './resale.mapper';

type MarketRow = Awaited<ReturnType<ResaleRepository['listMarket']>>[number];

function marketFields(row: MarketRow, buyerId: string) {
  const { currentInspection: report, publishedAt, askingPrice } = row;
  const grade = report?.grade;
  // §5: repository chỉ trả tin có phiếu đạt, giá và thời điểm đăng.
  if ((grade !== 'GOOD' && grade !== 'FAIR') || !publishedAt || askingPrice === null)
    throw new Error('Tin đang hiện thiếu thông tin đăng bán');
  return {
    id: row.id,
    category: row.category,
    brand: row.brand,
    model: row.model,
    askingPrice,
    grade,
    ward: row.ward,
    district: row.district,
    city: row.city,
    publishedAt: publishedAt.toISOString(),
    isMine: buyerId === row.sellerId,
  };
}

export function toMarketCard(row: MarketRow, buyerId: string): ResaleMarketCard {
  return { ...marketFields(row, buyerId), photo: photoIdOf(row.photoKeys[0]) };
}

export function toMarketDetail(
  row: MarketRow,
  buyerId: string,
  seller: AccountContact,
  labels: ReadonlyMap<string, string>,
): ResaleMarketDetail {
  const report = row.currentInspection;
  if (!report?.submittedAt || !report.expiresAt) throw new Error('Phiếu thiếu thời điểm kiểm định');
  const phone = seller.phone?.trim() ?? '';
  // §6.5: giữ phần đầu và cuối; với dữ liệu cũ quá ngắn không hiện toàn bộ số hoặc serial.
  const phoneMasked =
    phone.length > 6
      ? phone.slice(0, 3) + '•'.repeat(phone.length - 6) + phone.slice(-3)
      : '•'.repeat(phone.length);
  return {
    ...marketFields(row, buyerId),
    photos: row.photoKeys.map(photoIdOf),
    purchaseYear: row.purchaseYear,
    warrantyUntil: row.warrantyUntil?.toISOString().slice(0, 10) ?? null,
    hasInvoice: row.hasInvoice,
    warrantyVerified: row.warrantyVerified,
    invoiceVerified: row.invoiceVerified,
    seller: { name: seller.fullName, phoneMasked },
    report: {
      inspectedAt: report.submittedAt.toISOString(),
      expiresAt: report.expiresAt.toISOString(),
      serialTail: report.serial && report.serial.length > 5 ? report.serial.slice(-5) : null,
      items: inspectionResults(report).map(({ code, answer, note }) => ({
        code,
        label: labels.get(code) ?? code,
        answer,
        note: note ?? null,
      })),
    },
  };
}
