/**
 * Route báo cáo một tin đồ cũ, `id` là mã tin (spec mục 6.6). Ghép công cụ ảnh hiện có ở lớp điều hướng.
 */
import { useLocalSearchParams } from 'expo-router';
import { ReportScreen } from '@/features/resale/report/report-screen';
import { Photos } from '@/features/support/disputes/photos';
import { Capture } from '@/features/technician/reports/capture';
import { photoForm } from '@/features/technician/reports/report';

const tools = { Capture, Photos, photoForm };

export default function ReportListingRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ReportScreen key={id} listingId={id} tools={tools} />;
}
