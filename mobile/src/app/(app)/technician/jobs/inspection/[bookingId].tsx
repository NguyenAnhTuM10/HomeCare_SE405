// Tuyến Expo Router nhận mã công việc từ chi tiết hoặc Báo cáo của KTV.
// Màn nghiệp vụ đọc phiếu của lượt kiểm định theo spec resale §11.
import TechnicianInspectionScreen from '@/features/technician/inspection';
import { useLocalSearchParams } from 'expo-router';

export default function InspectionRoute() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  return <TechnicianInspectionScreen bookingId={bookingId} />;
}
