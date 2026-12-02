import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';

/** HC-34 · Danh sách job, chi tiết và đổi trạng thái. */
export default function TechnicianJobsScreen() {
  return (
    <ScreenPlaceholder
      eyebrow="Danh sách việc"
      title="Công việc được phân công"
      description="Chờ nhận, đã nhận và đang xử lý."
      ticket="HC-34"
    />
  );
}
