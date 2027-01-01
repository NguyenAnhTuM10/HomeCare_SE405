/**
 * Form báo cáo bài hoặc bình luận Cộng đồng (spec §2, §5), dùng chung cho khách và KTV.
 * Giữ lý do khi mất mạng và báo rõ khi nội dung đã được người này báo trước đó.
 */
import { reportCommunityPostSchema } from '@homecare/shared';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Text, View } from 'react-native';
import {
  BookingButton,
  BookingField,
  BookingNotice,
} from '@/features/customer/booking/booking-controls';
import { ApiError } from '@/lib/api-client';
import { communityError, reportCommunityComment, reportCommunityPost } from './community-api';

export function ReportCommunityForm({
  id,
  commentId,
  close,
  onResult,
}: {
  id: string;
  /** Có thì báo cáo bình luận này, không thì báo cáo cả bài. */
  commentId?: string;
  close: () => void;
  onResult: (message: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const what = commentId ? 'bình luận' : 'bài viết';

  async function submit() {
    if (sending.current) return;
    const parsed = reportCommunityPostSchema.safeParse({ reason });
    if (!parsed.success) {
      setError('Nhập lý do từ 3 đến 300 ký tự.');
      return;
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const { reason: why } = parsed.data;
      await (commentId ? reportCommunityComment(id, commentId, why) : reportCommunityPost(id, why));
      close();
      onResult(`Đã gửi báo cáo. HomeCare sẽ xem xét ${what} này.`);
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        ['COMMUNITY_REPORT_EXISTS', 'COMMUNITY_COMMENT_REPORT_EXISTS'].includes(cause.code)
      ) {
        close();
        onResult(`Bạn đã báo cáo ${what} này.`);
      } else {
        setError(communityError(cause));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!sending.current) close();
      }}
    >
      <KeyboardAvoidingView
        className="flex-1 bg-slate-950/50"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerClassName="grow justify-center p-4"
          keyboardShouldPersistTaps="handled"
        >
          <View className="gap-3 rounded-3xl bg-white p-4" accessibilityViewIsModal>
            <Text accessibilityRole="header" className="text-xl font-bold text-slate-950">
              Báo cáo {what}
            </Text>
            <BookingField
              label="Lý do báo cáo"
              multiline
              maxLength={300}
              value={reason}
              editable={!busy}
              onChangeText={(value) => {
                setReason(value);
                setError('');
              }}
            />
            {!!error && <BookingNotice message={error} error />}
            <BookingButton
              label={busy ? 'Đang gửi báo cáo…' : 'Gửi báo cáo'}
              busy={busy}
              onPress={() => void submit()}
            />
            {!busy && <BookingButton variant="secondary" label="Quay lại" onPress={close} />}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
