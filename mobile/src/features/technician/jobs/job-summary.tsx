import type { TechnicianJob } from '@homecare/shared';
import { CalendarDays, MapPin, Navigation, UserRound } from 'lucide-react-native';
import { Text, View } from 'react-native';

const statuses = {
  OFFERED: ['Chờ nhận', 'bg-amber-50 text-amber-700'],
  ASSIGNED: ['Đã nhận', 'bg-sky-50 text-sky-700'],
  EN_ROUTE: ['Đang di chuyển', 'bg-sky-50 text-sky-700'],
  ARRIVED: ['Đã đến nơi', 'bg-sky-50 text-sky-700'],
  IN_PROGRESS: ['Đang thực hiện', 'bg-sky-50 text-sky-700'],
  WORK_DONE: ['Chờ thanh toán', 'bg-emerald-50 text-emerald-700'],
  COMPLETED: ['Hoàn thành', 'bg-emerald-50 text-emerald-700'],
  CANCELLED: ['Đã hủy', 'bg-rose-50 text-rose-700'],
} satisfies Record<TechnicianJob['status'], [string, string]>;

const dateTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short',
});

export function JobSummary({ job, detail = false }: { job: TechnicianJob; detail?: boolean }) {
  const [status, tone] = statuses[job.status];
  const { address, ward, district, fullName } = job.customer;
  const location = [
    address?.line1,
    address?.ward || ward,
    address?.district || district,
    address?.city,
  ]
    .filter(Boolean)
    .join(', ');

  // HC-118, docs/specs/luong-nghiep-vu.md mục 5.8: nhận diện ca làm lại ngay trên thẻ việc.
  return (
    <View className="gap-2">
      <Text className="text-xs font-bold uppercase tracking-wide text-slate-500">{job.code}</Text>
      <Text
        className={
          detail ? 'text-xl font-bold text-slate-950' : 'text-base font-bold text-slate-950'
        }
      >
        {job.serviceName}
      </Text>
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className={`overflow-hidden rounded-full px-3 py-1 text-sm font-semibold ${tone}`}>
          {status}
        </Text>
        {job.warrantyRedo && (
          <Text className="overflow-hidden rounded-full bg-sky-50 px-3 py-1 text-sm font-semibold text-sky-700">
            Bảo hành
          </Text>
        )}
      </View>
      {fullName && (
        <View className="flex-row items-center gap-2">
          <UserRound size={16} color="#64748b" />
          <Text className="flex-1 text-sm text-slate-600">{fullName}</Text>
        </View>
      )}
      <View className="flex-row items-center gap-2">
        <CalendarDays size={16} color="#64748b" />
        <Text className="flex-1 text-sm text-slate-600">
          {dateTime.format(new Date(job.scheduledStart))}
          {detail && ` – ${dateTime.format(new Date(job.scheduledEnd))}`}
        </Text>
      </View>
      {location && (
        <View className="flex-row items-center gap-2">
          <MapPin size={16} color="#64748b" />
          <Text className="flex-1 text-sm text-slate-600">{location}</Text>
        </View>
      )}
      {job.distanceM !== null && (
        <View className="flex-row items-center gap-2">
          <Navigation size={16} color="#64748b" />
          <Text className="text-sm text-slate-600">
            {job.distanceM < 1000
              ? `${Math.round(job.distanceM)} m`
              : `${(job.distanceM / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`}
          </Text>
        </View>
      )}
      {detail && job.offerExpiresAt && (
        <Text className="text-sm text-amber-700">
          Hạn nhận việc {dateTime.format(new Date(job.offerExpiresAt))}
        </Text>
      )}
    </View>
  );
}
