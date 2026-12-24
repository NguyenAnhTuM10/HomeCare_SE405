/**
 * Màn Báo cáo tin (spec mục 6.6, 11): chọn lý do, mô tả, ảnh. Mở từ chi tiết tin và từ khung chat.
 * Báo cáo không tự treo tin, nên màn nói rõ HomeCare sẽ xem xét và người bán không biết ai báo.
 */
import {
  RESALE_REPORT_DESCRIPTION_MAX,
  RESALE_REPORT_PHOTOS_MAX,
  RESALE_REPORT_REASONS,
  type ResaleReportReason,
} from '@homecare/shared';
import { router } from 'expo-router';
import { Camera, Flag } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Text } from 'react-native';
import {
  BookingButton,
  BookingChoice,
  BookingField,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import type { ListingPhotoTools } from '../listing-form';
import { reportListing, uploadListingPhoto } from '../resale-api';
import { ResaleScreen } from '../resale-screen';
import { reportError, reportInput, reportProblem, reportReasons } from './report-state';

/**
 * Yêu cầu:
 * - Dùng `ResaleScreen`, `BookingChoice` cho lý do, `BookingField` cho mô tả, `Capture`/`Photos` của `tools` cho ảnh
 *   (tối đa RESALE_REPORT_PHOTOS_MAX). Tải ảnh qua `uploadListingPhoto`, giữ khóa ảnh đã tải để gửi lại không tải hai lần,
 *   giống `listing-form.tsx`.
 * - Nút "Gửi báo cáo" luôn bấm được; thiếu gì thì hiện câu của `reportProblem`. Khóa bằng ref khi đang gửi.
 * - Gửi xong hoặc `alreadyReported`: thay biểu mẫu bằng thông báo và nút "Quay lại".
 */
export function ReportScreen({
  listingId,
  tools,
}: {
  listingId: string;
  tools: ListingPhotoTools;
}) {
  const { Capture, Photos, photoForm } = tools;
  const [reason, setReason] = useState<ResaleReportReason>();
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<{ uri: string }[]>([]);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState('');
  // Có nội dung là đã xong: gửi được, hoặc server nói đã báo rồi.
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const uploaded = useRef(new Map<string, string>());
  const back = () => (router.canGoBack() ? router.back() : router.replace('/customer/market'));

  async function send() {
    if (sending.current) return;
    const draft = { reason, description, photoCount: photos.length };
    const problem = reportProblem(draft);
    if (problem || !reason) {
      setError(problem ?? '');
      return;
    }
    setError('');
    sending.current = true;
    setBusy(true);
    try {
      // Giữ khóa ảnh đã tải nếu mạng gián đoạn, gửi lại chỉ tải phần còn thiếu.
      const photoKeys: string[] = [];
      for (const photo of photos) {
        let key = uploaded.current.get(photo.uri);
        if (!key) {
          const result = await uploadListingPhoto(await photoForm(photo.uri, 'report.jpg'));
          key = result.photoKey;
          uploaded.current.set(photo.uri, key);
        }
        photoKeys.push(key);
      }
      await reportListing(listingId, reportInput({ ...draft, reason }, photoKeys));
      setDone('Đã gửi báo cáo. HomeCare sẽ xem xét.');
    } catch (cause) {
      const failure = reportError(cause);
      if (failure.alreadyReported) setDone(failure.message);
      else setError(failure.message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <ResaleScreen
      title="Báo cáo tin"
      back={() => {
        if (!busy) back();
      }}
      footer={
        !done && (
          <>
            {!!error && <BookingNotice message={error} error />}
            <BookingButton label="Gửi báo cáo" busy={busy} onPress={() => void send()} />
          </>
        )
      }
    >
      {done ? (
        <>
          <BookingNotice message={done} />
          <BookingButton label="Quay lại" onPress={back} />
        </>
      ) : (
        <>
          {/* Mục 6.6: báo cáo không tự treo tin, nói trước để người báo không chờ tin biến mất. */}
          <BookingNotice message="HomeCare sẽ xem xét báo cáo. Người bán không biết ai báo." />
          <BookingPanel title="Lý do" icon={Flag}>
            {RESALE_REPORT_REASONS.map((item) => (
              <BookingChoice
                key={item}
                title={reportReasons[item]}
                selected={reason === item}
                disabled={busy}
                onPress={() => {
                  setReason(item);
                  setError('');
                }}
              />
            ))}
            <BookingField
              label="Mô tả"
              value={description}
              onChangeText={(value) => {
                setDescription(value);
                setError('');
              }}
              multiline
              textAlignVertical="top"
              maxLength={RESALE_REPORT_DESCRIPTION_MAX}
              editable={!busy}
            />
          </BookingPanel>
          <BookingPanel title="Ảnh" icon={Camera}>
            <Text className="text-sm text-slate-500">
              {photos.length}/{RESALE_REPORT_PHOTOS_MAX} ảnh · Bắt buộc khi máy không đúng phiếu
            </Text>
            <Photos
              sources={photos}
              remove={
                busy
                  ? undefined
                  : (index) => {
                      setPhotos((current) => current.filter((_, i) => i !== index));
                      setError('');
                    }
              }
            />
            {photos.length < RESALE_REPORT_PHOTOS_MAX && (
              <BookingButton
                label="Chụp ảnh"
                variant="secondary"
                disabled={busy}
                onPress={() => setCamera(true)}
              />
            )}
          </BookingPanel>
        </>
      )}
      {camera && (
        <Capture
          title="Ảnh báo cáo"
          close={(uri) => {
            setCamera(false);
            if (!uri) return;
            setError('');
            setPhotos((current) =>
              current.length >= RESALE_REPORT_PHOTOS_MAX ||
              current.some((photo) => photo.uri === uri)
                ? current
                : [...current, { uri }],
            );
          }}
        />
      )}
    </ResaleScreen>
  );
}
