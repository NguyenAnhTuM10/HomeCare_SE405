/**
 * Dòng "Đã sửa trước khi đăng" trong phiếu kiểm định của người bán và người mua (spec mục 6.2, 11).
 * Chỉ có hạng mục và ngày. Không nhận số tiền để không thể lộ giá sửa cho người mua.
 */
import { Text, View } from 'react-native';

export type Repaired = { items: string[]; at: string; passed?: boolean };

// `passed === false` chỉ có ở màn người bán: ghi "Đã sửa nhưng chưa đạt, tiền sửa không tính vào hóa đơn".
export function RepairedNote({ repaired }: { repaired: Repaired | null }) {
  if (!repaired) return null;

  const failed = repaired.passed === false;
  // Mục 6.2: ngày sửa theo giờ Việt Nam để khớp ngày kiểm trên phiếu.
  const day = new Date(repaired.at).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  return (
    <View className={'gap-1 rounded-2xl p-3 ' + (failed ? 'bg-amber-50' : 'bg-emerald-50')}>
      <Text className={'font-semibold ' + (failed ? 'text-amber-800' : 'text-emerald-700')}>
        {failed
          ? 'Đã sửa nhưng chưa đạt, tiền sửa không tính vào hóa đơn'
          : 'Đã sửa trước khi đăng'}
      </Text>
      <Text className="text-sm text-slate-700">Ngày sửa · {day}</Text>
      {repaired.items.length > 0 && (
        <Text className="text-sm text-slate-700">{repaired.items.join(' · ')}</Text>
      )}
    </View>
  );
}
