/**
 * Layer mapper: chọn từng trường công khai theo spec §6.5, §7.
 * Service truyền nhãn theo phiên bản checklist và thông tin liên hệ từ identity.
 */
import type { InspectionResult, ResaleMarketCard, ResaleMarketDetail } from '@homecare/shared';
import type { AccountContact } from '../../identity';
import type { ResaleRepository } from '../repository/resale.repository';
import { inspectionResults, photoIdOf, readItemSnapshot, repairSummary } from './resale.mapper';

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

// Số Việt Nam bắt đầu bằng 0, 84, +84 hoặc 0084, kể cả "+84 (0)912…", chen được khoảng trắng, chấm, gạch, ngoặc.
// Số cố định đầu 02 dài thêm một chữ số; giữ số đo đứng ngay sau số di động.
const phonePattern =
  /\(?(?<![\d+])(?:(?:\+|00)?84(?:\s*\(0\))?|0)(?:[\s\p{Pd}.()]*2)?(?:[\s\p{Pd}.()]*\d){9}(?!\d)/gu;

// §6.5: KTV gõ ghi chú tự do nên có thể chép cả serial, tên hay số trên giấy tờ. Bỏ ghi chú của mục nhận dạng và giấy
// tờ, che serial và số điện thoại ở các mục còn lại để người mua vẫn đọc được tình trạng máy.
export function publicNote({ code, note }: InspectionResult, serial: string | null): string | null {
  if (!note || code.startsWith('identity.') || code.startsWith('papers.')) return null;
  // Chỉ so chữ và số, để "301-KW" hay "3 0 1 K W" cũng bị che.
  const characters = serial?.match(/[\p{L}\p{N}]/gu);
  // Che serial trước: serial có thể chứa dãy giống số điện thoại, che số trước thì phần còn lại của serial bị lộ.
  const withoutSerial = characters
    ? note.replace(new RegExp(characters.join('[^\\p{L}\\p{N}]*'), 'giu'), '•••••')
    : note;
  return withoutSerial.replace(phonePattern, '•••••');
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
  const warrantyUntil = row.warrantyUntil?.toISOString().slice(0, 10) ?? null;
  // §5, §6.3: người bán sửa lời khai sau kiểm định thì kết quả đối chiếu giấy tờ cũ không còn đúng với tin.
  const declared = readItemSnapshot(report);
  const papersCurrent =
    (declared.purchaseYear ?? null) === row.purchaseYear &&
    (declared.warrantyUntil ?? null) === warrantyUntil &&
    declared.hasInvoice === row.hasInvoice;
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
    seller: { name: seller.fullName, phoneMasked },
    report: {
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
    },
  };
}
