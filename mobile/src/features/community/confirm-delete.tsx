/**
 * Xác nhận xóa bài hoặc bình luận Cộng đồng (spec §2).
 * Hộp thoại dùng được trên cả app và web, trước khi gọi thao tác xóa.
 */
import { Modal, Text, View } from 'react-native';
import { BookingButton } from '@/features/customer/booking/booking-controls';

export function ConfirmCommunityDelete({
  comment,
  close,
  confirm,
}: {
  comment: boolean;
  close: () => void;
  confirm: () => void;
}) {
  const label = comment ? 'bình luận' : 'bài viết';
  return (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View className="flex-1 justify-center bg-slate-950/50 p-4">
        <View accessibilityViewIsModal className="gap-3 rounded-3xl bg-white p-4">
          <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
            Xóa {label}?
          </Text>
          <Text className="text-sm text-slate-700">
            {comment ? 'Bình luận' : 'Bài viết'} sẽ biến khỏi Cộng đồng.
          </Text>
          <BookingButton label={`Xóa ${label}`} onPress={confirm} />
          <BookingButton variant="secondary" label="Quay lại" onPress={close} />
        </View>
      </View>
    </Modal>
  );
}
