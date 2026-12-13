import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-49 · Theo dõi thợ trên bản đồ live + ETA + timeline. */
export default function TrackingScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Tracking domain"
      title="Theo dõi kỹ thuật viên"
      description="Giám sát ETA, trạng thái di chuyển và timeline xử lý theo từng booking."
      ticket="HC-49"
    />
  );
}
