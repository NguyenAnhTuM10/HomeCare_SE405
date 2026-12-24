/**
 * Unit test hợp đồng mapper phiếu resale (spec §6.2, §7).
 * Kiểm góc nhìn của người bán, KTV và người mua trên cùng lượt kiểm định.
 */
import {
  resaleListingSchema,
  resaleMarketDetailSchema,
  technicianInspectionSchema,
} from '@homecare/shared';
import type { ResaleInspection, ResaleListing } from '../../../generated/prisma/client';
import { toMarketDetail } from './resale-market.mapper';
import { inspectionResults, toListing, toTechnicianInspection } from './resale.mapper';

const id = 'a26723b4-a132-490f-b48a-a253102110ec';
const photo = '3ba20cab-b21e-4519-b762-86752f99e1ae';
const submittedAt = new Date('2026-12-22T10:00:00.000Z');
const recheckedAt = new Date('2026-12-23T10:00:00.000Z');
const expiresAt = new Date('2027-01-22T10:00:00.000Z');
const item = {
  category: 'WASHER' as const,
  brand: 'LG',
  model: 'M1',
  purchaseYear: null,
  warrantyUntil: null,
  hasInvoice: false,
  photoKeys: [`resale/listings/${id}/${photo}.jpg`],
};
const report: ResaleInspection = {
  id,
  listingId: id,
  bookingId: id,
  technicianId: id,
  itemSnapshot: item,
  addressSnapshot: {},
  checklistTemplateId: id,
  results: [
    { code: 'safety.leak', answer: 'DEFECT', note: 'Rò điện' },
    { code: 'condition.case', answer: 'DEFECT', note: 'Vỏ bị xước' },
  ],
  serial: 'AB123456',
  labelPhotoKey: `resale/inspections/${id}/${id}.jpg`,
  grade: 'FAIR',
  listingFee: 10_000,
  submittedAt,
  issuedAt: recheckedAt,
  expiresAt,
  invalidatedAt: null,
  recheckResults: [{ code: 'safety.leak', answer: 'OK' }],
  recheckPhotoKeys: [`resale/inspections/${id}/${photo}.jpg`],
  recheckedAt,
  repairQuoteId: id,
  repairedItems: ['Thay dây nguồn'],
  disputeId: null,
  disputeOpen: false,
};
const listing: ResaleListing & { currentInspection: ResaleInspection } = {
  ...item,
  id,
  sellerId: id,
  title: null,
  condition: null,
  modelKey: null,
  heldUntil: null,
  soldAt: null,
  description: null,
  warrantyVerified: false,
  invoiceVerified: false,
  askingPrice: 1_200_000,
  publishedAt: recheckedAt,
  ward: null,
  district: null,
  city: null,
  status: 'PUBLISHED',
  hiddenReason: null,
  suspended: false,
  suspendReason: null,
  currentInspectionId: id,
  serialKey: 'LG:AB123456',
  version: 1,
  createdAt: submittedAt,
  updatedAt: recheckedAt,
  currentInspection: report,
};
const labels = new Map([['condition.case', 'Vỏ máy']]);

describe('mapper phiếu kiểm định resale', () => {
  it('giữ phiếu lần một và trả riêng kết quả kiểm lại cho KTV', () => {
    const result = technicianInspectionSchema.parse(toTechnicianInspection(report, []));
    expect(result.canQuote).toBe(false);
    expect(result.report).toMatchObject({ grade: 'FAILED', results: report.results });
    expect(result.recheck).toEqual({
      grade: 'FAIR',
      results: report.recheckResults,
      photos: [photo],
      at: recheckedAt.toISOString(),
    });
  });

  it('cho KTV báo giá khi lần một không đạt và chưa sửa', () => {
    const first = {
      ...report,
      grade: 'FAILED' as const,
      recheckResults: null,
      recheckedAt: null,
      repairQuoteId: null,
    };
    expect(toTechnicianInspection(first, [])).toMatchObject({ canQuote: true, recheck: null });
    expect(inspectionResults(first)).toEqual(first.results);
  });

  it('trả kết quả cuối và sửa không đạt cho người bán', () => {
    const currentInspection = { ...report, grade: 'FAILED' as const, listingFee: 0 };
    const result = resaleListingSchema.parse(toListing({ ...listing, currentInspection }, labels));
    expect(result.inspection?.repair).toEqual({
      items: ['Thay dây nguồn'],
      at: recheckedAt.toISOString(),
      passed: false,
    });
    expect(result.inspection?.items).toEqual([
      { code: 'safety.leak', label: 'safety.leak', answer: 'OK', note: null },
      { code: 'condition.case', label: 'Vỏ máy', answer: 'DEFECT', note: 'Vỏ bị xước' },
    ]);
  });

  it('cho người mua thấy vết xước và hạng mục sửa, không lộ tiền hoặc ảnh kiểm lại', () => {
    const row = { ...listing, currentInspection: { ...report, repairAmount: 300_000 } };
    const seller = { id, fullName: 'Người bán', phone: '0900000101' } as Parameters<
      typeof toMarketDetail
    >[2];
    const result = resaleMarketDetailSchema.parse(toMarketDetail(row, photo, seller, labels));
    expect(result.grade).toBe('FAIR');
    expect(result.report!.items).toEqual(toListing(listing, labels).inspection?.items);
    expect(result.report!.repaired).toEqual({
      items: ['Thay dây nguồn'],
      at: recheckedAt.toISOString(),
    });
    expect(JSON.stringify(result)).not.toMatch(/300000|repairAmount|recheckPhotoKeys/);
  });
});
