/**
 * Khối phiếu kiểm định và khối máy, giấy tờ, dùng chung cho màn của người bán và người mua (spec mục 4.1, 4.2, 11).
 * Lỗi và mục chưa kiểm hiện trước, các mục đạt gom theo nhóm để mở khi cần.
 */
import type { ResaleListing, SellerInspection } from '@homecare/shared';
import { ClipboardCheck, FileText } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { BookingButton, BookingPanel } from '@/features/customer/booking/booking-controls';
import { canPublishGrade, categoryLabels, dayLabel, paperLabel } from './listing-state';
import { expiryLabel } from './my-listings';
import { RepairedNote, type Repaired } from './repaired-note';

export const grades = {
  GOOD: { label: 'Đạt', tone: 'text-emerald-700' },
  FAIR: { label: 'Đạt, có lỗi ngoại hình', tone: 'text-emerald-700' },
  FAILED: { label: 'Không đạt', tone: 'text-rose-700' },
  INCONCLUSIVE: { label: 'Chưa kết luận được', tone: 'text-amber-800' },
};

// Mục 6.2: năm tiền tố mã mục trong mẫu phiếu; tên nhóm giống màn phiếu của KTV.
const groupLabels: Record<string, string> = {
  safety: 'An toàn',
  operation: 'Vận hành',
  condition: 'Tình trạng bên ngoài',
  identity: 'Nhận dạng máy',
  papers: 'Giấy tờ',
};

export function InspectionReport({
  inspection,
  repaired = null,
}: {
  inspection: Pick<SellerInspection, 'grade' | 'expiresAt' | 'items'> | null;
  repaired?: Repaired | null;
}) {
  const [expanded, setExpanded] = useState<string[]>([]);
  if (!inspection?.grade) {
    return (
      <BookingPanel title="Phiếu kiểm định" icon={ClipboardCheck}>
        <Text className="text-sm text-slate-500">Chưa có kết luận kiểm định.</Text>
      </BookingPanel>
    );
  }

  // Mục 11: đưa các mục có lỗi hoặc chưa kiểm lên đầu, gom các mục đạt vào nhóm thu gọn.
  const issues = inspection.items.filter((item) => item.answer !== 'OK');
  const passed = new Map<string, SellerInspection['items']>();
  for (const item of inspection.items) {
    if (item.answer !== 'OK') continue;
    const group = groupLabels[item.code.split('.')[0] ?? ''] ?? 'Mục khác';
    const items = passed.get(group) ?? [];
    items.push(item);
    passed.set(group, items);
  }

  return (
    <BookingPanel title="Phiếu kiểm định" icon={ClipboardCheck}>
      <Text className={'text-base font-bold ' + grades[inspection.grade].tone}>
        {grades[inspection.grade].label}
      </Text>
      {/* Mục 4.1: máy không đạt thì nói rõ việc cần làm; hạn phiếu chỉ có nghĩa với máy đăng được. */}
      {!canPublishGrade(inspection.grade) && (
        <Text className="text-sm text-slate-600">
          Máy chưa được đăng bán. Bạn có thể sửa máy rồi đặt kiểm định lại.
        </Text>
      )}
      {canPublishGrade(inspection.grade) && inspection.expiresAt && (
        <Text className="text-sm text-slate-600">{expiryLabel(inspection.expiresAt)}</Text>
      )}
      <RepairedNote repaired={repaired} />
      {issues.map((item) => (
        <View
          key={item.code}
          className={
            'gap-1 rounded-2xl p-3 ' + (item.answer === 'DEFECT' ? 'bg-rose-50' : 'bg-amber-50')
          }
        >
          <Text className="font-semibold text-slate-950">
            {item.label} · {item.answer === 'DEFECT' ? 'Có lỗi' : 'Chưa kiểm được'}
          </Text>
          {item.note && <Text className="text-sm text-slate-700">{item.note}</Text>}
        </View>
      ))}
      {[...passed].map(([group, items]) => {
        const open = expanded.includes(group);
        return (
          <View key={group} className="gap-2">
            <BookingButton
              label={(open ? 'Thu gọn ' : 'Xem ') + group + ' · ' + items.length + ' mục đạt'}
              variant="secondary"
              onPress={() =>
                setExpanded((current) =>
                  open ? current.filter((value) => value !== group) : [...current, group],
                )
              }
            />
            {open &&
              items.map((item) => (
                <Text key={item.code} className="text-sm text-slate-700">
                  {item.label}
                  {item.note ? ' · ' + item.note : ''}
                </Text>
              ))}
          </View>
        );
      })}
    </BookingPanel>
  );
}

// Mục 6.3: hai nhãn đối chiếu do KTV xác nhận; năm mua luôn là lời khai của người bán.
export function ListingFacts({
  listing,
}: {
  listing: Pick<
    ResaleListing,
    | 'category'
    | 'purchaseYear'
    | 'warrantyUntil'
    | 'hasInvoice'
    | 'warrantyVerified'
    | 'invoiceVerified'
    | 'description'
  >;
}) {
  return (
    <BookingPanel title="Thông tin máy và giấy tờ" icon={FileText}>
      <Text className="text-sm text-slate-700">Loại máy · {categoryLabels[listing.category]}</Text>
      <Text className="text-sm text-slate-700">
        Năm mua · {listing.purchaseYear ?? 'Chưa cung cấp'} · {paperLabel(false)}
      </Text>
      <Text className="text-sm text-slate-700">
        Bảo hành ·{' '}
        {listing.warrantyUntil ? 'đến ' + dayLabel(listing.warrantyUntil) : 'Chưa cung cấp'} ·{' '}
        {paperLabel(listing.warrantyVerified)}
      </Text>
      <Text className="text-sm text-slate-700">
        Hóa đơn · {listing.hasInvoice ? 'Có' : 'Không'} · {paperLabel(listing.invoiceVerified)}
      </Text>
      {!!listing.description && (
        <View className="gap-1">
          <Text className="text-sm font-bold text-slate-950">Mô tả của người bán</Text>
          <Text className="text-sm leading-5 text-slate-700">{listing.description}</Text>
        </View>
      )}
    </BookingPanel>
  );
}
