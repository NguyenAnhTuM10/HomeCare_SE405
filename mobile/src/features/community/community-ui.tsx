/**
 * Nhãn, đầu màn và phản hồi dùng chung cho các màn Cộng đồng (spec §1–3).
 * Giữ màu và các nút theo giao diện đặt lịch HomeCare.
 */
import {
  COMMUNITY_COMMENT_MAX,
  type CommunityServiceDomain,
  type CommunityTopic,
} from '@homecare/shared';
import { ArrowLeft, BadgeCheck } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import {
  BookingButton,
  BookingField,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';

export const topicLabels: Record<CommunityTopic, string> = {
  TIP: 'Mẹo hay',
  QUESTION: 'Hỏi đáp',
  BEFORE_AFTER: 'Trước và sau',
};

export const serviceLabels: Record<CommunityServiceDomain, string> = {
  CLEANING: 'Vệ sinh',
  REPAIR: 'Sửa chữa',
  APPLIANCE: 'Chăm sóc thiết bị',
};

export function relativeTime(date: string) {
  const minutes = Math.floor((Date.now() - Date.parse(date)) / 60_000);
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} giờ trước`;
  return `${Math.floor(minutes / 1440)} ngày trước`;
}

export function CommunityHeader({ title, back }: { title: string; back?: () => void }) {
  return (
    <View className="min-h-16 flex-row items-center gap-3 border-b border-slate-200 bg-white px-4 py-2">
      {back && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={back}
          className="h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 active:bg-indigo-100"
        >
          <ArrowLeft size={20} color="#4338ca" />
        </Pressable>
      )}
      <Text accessibilityRole="header" className="flex-1 text-xl font-bold text-slate-950">
        {title}
      </Text>
    </View>
  );
}

/** Tác giả của bài hoặc bình luận: chữ cái đại diện, tên, huy hiệu KTV và thời điểm đăng trên một cụm. */
export function CommunityAuthor({
  name,
  isTechnician,
  createdAt,
}: {
  name: string;
  isTechnician: boolean;
  createdAt: string;
}) {
  return (
    <View className="flex-1 flex-row items-center gap-3">
      <View
        accessible={false}
        className={`h-10 w-10 items-center justify-center rounded-full ${isTechnician ? 'bg-indigo-600' : 'bg-slate-200'}`}
      >
        <Text className={`font-bold ${isTechnician ? 'text-white' : 'text-slate-700'}`}>
          {[...name][0]?.toLocaleUpperCase('vi')}
        </Text>
      </View>
      <View className="flex-1">
        <Text className="text-base font-bold text-slate-950">{name}</Text>
        <View className="flex-row flex-wrap items-center gap-x-1">
          {isTechnician && (
            <>
              <BadgeCheck size={14} color="#4338ca" />
              <Text className="text-xs font-semibold text-indigo-700">
                Kỹ thuật viên HomeCare ·
              </Text>
            </>
          )}
          <Text className="text-xs text-slate-600">{relativeTime(createdAt)}</Text>
        </View>
      </View>
    </View>
  );
}

export function CommunityFailure({ error, retry }: { error: string; retry: () => void }) {
  return (
    <View className="gap-2">
      <BookingNotice message={error} error />
      <BookingButton label="Thử lại" onPress={retry} variant="secondary" />
    </View>
  );
}

/** Ô bình luận ở đáy màn chi tiết, giữ nội dung khi gửi lỗi (spec §2–3). */
export function CommentComposer({
  body,
  error,
  busy,
  send,
  onChange,
}: {
  body: string;
  error: string;
  busy: string;
  send: () => void;
  onChange: (value: string) => void;
}) {
  const sending = busy === 'Đang gửi bình luận…';
  return (
    <View className="gap-2 border-t border-slate-200 bg-white p-4">
      <BookingField
        label="Bình luận của bạn"
        value={body}
        editable={!busy}
        multiline
        maxLength={COMMUNITY_COMMENT_MAX}
        onChangeText={onChange}
      />
      {!!error && <BookingNotice message={error} error />}
      <BookingButton
        label={sending ? busy : 'Gửi bình luận'}
        busy={sending}
        disabled={!!busy && !sending}
        onPress={send}
      />
    </View>
  );
}
