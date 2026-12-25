/**
 * Layer mapper: chọn từng trường công khai theo spec §6.5, §7.
 * Service truyền nhãn theo phiên bản checklist và thông tin liên hệ từ identity.
 * Spring: như lớp chuyển Entity → DTO, nhưng là hàm thường, không cần inject. Service gọi trước khi trả kết quả.
 */
import {
  isInspectedCategory,
  type InspectionResult,
  type ResaleMarketCard,
  type ResaleMarketDetail,
} from '@homecare/shared';
import {
  findPhoneSpans,
  normalizeContactText,
  replaceMergedSpans,
  type Span,
} from '../../../common/text/phone-spans';
import type { AccountContact } from '../../identity';
import type { ResaleRepository } from '../repository/resale.repository';
import { inspectionResults, photoIdOf, readItemSnapshot, repairSummary } from './resale.mapper';

type MarketRow = Awaited<ReturnType<ResaleRepository['listMarket']>>[number];

function marketFields(row: MarketRow, buyerId: string) {
  const { currentInspection: report, publishedAt, askingPrice } = row;
  const grade = report?.grade === 'GOOD' || report?.grade === 'FAIR' ? report.grade : null;
  // §5: repository chỉ trả tin có phiếu đạt, giá và thời điểm đăng.
  if ((isInspectedCategory(row.category) && grade === null) || !publishedAt || askingPrice === null)
    throw new Error('Tin đang hiện thiếu thông tin đăng bán');
  return {
    id: row.id,
    category: row.category,
    brand: row.brand,
    model: row.model,
    askingPrice,
    grade,
    ...(row.title ? { title: row.title } : {}),
    ...(row.condition ? { condition: row.condition } : {}),
    ward: row.ward,
    district: row.district,
    city: row.city,
    publishedAt: publishedAt.toISOString(),
    isMine: buyerId === row.sellerId,
  };
}

function findSerialSpans(text: string, serial: string | null): Span[] {
  if (!serial) return [];
  // Chỉ so chữ và số, để "301-KW" hay "3 0 1 K W" cũng bị che.
  const characters = normalizeContactText(serial).match(/[\p{L}\p{N}]/gu);
  if (!characters || characters.length > text.length) return [];
  const pattern = new RegExp(characters.join('[^\\p{L}\\p{N}]*'), 'giu');
  return [...text.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length]);
}

// §6.5: dùng cùng khoảng đã chuẩn hóa để che cả phần giao giữa serial và số điện thoại.
export function redactInspectionText(input: string, ...serials: (string | null)[]): string {
  const text = normalizeContactText(input);
  const spans = [
    ...findPhoneSpans(text, 'inspection'),
    ...serials.flatMap((serial) => findSerialSpans(text, serial)),
  ];
  return replaceMergedSpans(text, spans, '•••••');
}

// §6.5: KTV gõ ghi chú tự do nên có thể chép cả serial, tên hay số trên giấy tờ. Bỏ ghi chú của mục nhận dạng và giấy
// tờ, che serial và số điện thoại ở các mục còn lại để người mua vẫn đọc được tình trạng máy.
export function publicNote({ code, note }: InspectionResult, serial: string | null): string | null {
  if (!note || code.startsWith('identity.') || code.startsWith('papers.')) return null;
  return redactInspectionText(note, serial);
}

// §6.5: mô tả là chữ người bán gõ tự do nên che số điện thoại và serial trên phiếu trước khi người mua đọc.
export function publicDescription(text: string | null, serial: string | null): string | null {
  return text ? redactInspectionText(text, serial) : null;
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
  if (isInspectedCategory(row.category) && (!report?.submittedAt || !report.expiresAt))
    throw new Error('Phiếu thiếu thời điểm kiểm định');
  const warrantyUntil = row.warrantyUntil?.toISOString().slice(0, 10) ?? null;
  // §5, §6.3: người bán sửa lời khai sau kiểm định thì kết quả đối chiếu giấy tờ cũ không còn đúng với tin.
  const declared = report ? readItemSnapshot(report) : null;
  const papersCurrent =
    (declared?.purchaseYear ?? null) === row.purchaseYear &&
    (declared?.warrantyUntil ?? null) === warrantyUntil &&
    declared?.hasInvoice === row.hasInvoice;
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
    warrantyUntil,
    hasInvoice: row.hasInvoice,
    warrantyVerified: row.warrantyVerified,
    invoiceVerified: row.invoiceVerified,
    description: publicDescription(row.description, report?.serial ?? null),
    seller: { name: seller.fullName, phoneMasked },
    report:
      report?.submittedAt && report.expiresAt
        ? {
            inspectedAt: report.submittedAt.toISOString(),
            expiresAt: report.expiresAt.toISOString(),
            serialTail: report.serial && report.serial.length > 5 ? report.serial.slice(-5) : null,
            repaired: repairSummary(report),
            items: inspectionResults(report)
              .filter(({ code }) => papersCurrent || !code.startsWith('papers.'))
              .map((result) => ({
                code: result.code,
                label: labels.get(result.code) ?? result.code,
                answer: result.answer,
                note: publicNote(result, report.serial),
              })),
          }
        : null,
  };
}
