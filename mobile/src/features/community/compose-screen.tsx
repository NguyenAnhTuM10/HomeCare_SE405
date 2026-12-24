/**
 * Màn đăng bài Cộng đồng (spec §2–3): loại, nội dung, nhóm dịch vụ và tối đa bốn ảnh.
 * Giữ bản nháp và khóa ảnh đã tải nếu gửi thất bại.
 */
import {
  COMMUNITY_BODY_MAX,
  COMMUNITY_BODY_MIN,
  COMMUNITY_PHOTOS_MAX,
  COMMUNITY_SERVICE_DOMAINS,
  COMMUNITY_TOPICS,
  createCommunityPostSchema,
  type CommunityServiceDomain,
  type CommunityTopic,
} from '@homecare/shared';
import { router } from 'expo-router';
import { Camera, NotebookPen } from 'lucide-react-native';
import { useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PhotoInput, type LocalPhoto } from '@/components/PhotoInput';
import {
  BookingButton,
  BookingChip,
  BookingField,
  BookingNotice,
  BookingPanel,
} from '@/features/customer/booking/booking-controls';
import type { CommunityBase } from './base';
import { communityError, createCommunityPost, uploadCommunityPhoto } from './community-api';
import { CommunityHeader, serviceLabels, topicLabels } from './community-ui';

export function CommunityCompose({ base }: { base: CommunityBase }) {
  const [topic, setTopic] = useState<CommunityTopic>('TIP');
  const [body, setBody] = useState('');
  const [serviceDomain, setServiceDomain] = useState<CommunityServiceDomain>();
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [bodyError, setBodyError] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const sending = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  async function submit() {
    if (sending.current) return;
    setBodyError('');
    setPhotoError('');
    setSubmitError('');
    const input = createCommunityPostSchema.safeParse({ topic, body, serviceDomain });
    if (!input.success) {
      setBodyError(input.error.issues[0].message);
      scroll.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    sending.current = true;
    setBusy(true);

    let uploading = true;
    try {
      const keys: string[] = [];
      // Ghi lại khóa ngay sau mỗi lần tải thành công để thử lại không tải trùng.
      for (const photo of photos) {
        const key = photo.key ?? (await uploadCommunityPhoto(photo.uri)).photoKey;
        keys.push(key);
        setPhotos((previous) =>
          previous.map((item) => (item.uri === photo.uri ? { ...item, key } : item)),
        );
      }
      uploading = false;
      const post = await createCommunityPost({ ...input.data, photoKeys: keys });
      router.dismissTo({ pathname: base, params: { posted: post.id } });
    } catch (cause) {
      if (uploading) {
        setPhotoError(communityError(cause));
        scroll.current?.scrollToEnd({ animated: true });
      } else {
        setSubmitError(communityError(cause));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <CommunityHeader
          title="Đăng bài"
          back={() => {
            if (!sending.current) router.dismissTo(base);
          }}
        />
        <ScrollView
          ref={scroll}
          contentContainerClassName="gap-4 p-4"
          keyboardShouldPersistTaps="handled"
        >
          <BookingPanel title="Bài viết" icon={NotebookPen}>
            <Text className="text-sm font-semibold text-slate-700">Loại bài</Text>
            <View className="flex-row flex-wrap gap-2">
              {COMMUNITY_TOPICS.map((value) => (
                <BookingChip
                  key={value}
                  title={topicLabels[value]}
                  selected={topic === value}
                  disabled={busy}
                  onPress={() => setTopic(value)}
                />
              ))}
            </View>
            <View className="gap-1">
              <BookingField
                label="Nội dung"
                value={body}
                onChangeText={(value) => {
                  setBody(value);
                  setBodyError('');
                }}
                placeholder="Bạn muốn chia sẻ điều gì?"
                editable={!busy}
                multiline
                textAlignVertical="top"
                className="min-h-32 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-base text-slate-950"
                maxLength={COMMUNITY_BODY_MAX}
              />
              {bodyError ? (
                <Text accessibilityRole="alert" className="text-sm text-rose-700">
                  {bodyError}
                </Text>
              ) : (
                <Text className="text-xs text-slate-600">
                  Tối thiểu {COMMUNITY_BODY_MIN} ký tự · {body.length}/{COMMUNITY_BODY_MAX}
                </Text>
              )}
            </View>
            <Text className="text-sm font-semibold text-slate-700">Nhóm dịch vụ (tùy chọn)</Text>
            <View className="flex-row flex-wrap gap-2">
              <BookingChip
                title="Không gắn"
                selected={!serviceDomain}
                disabled={busy}
                onPress={() => setServiceDomain(undefined)}
              />
              {COMMUNITY_SERVICE_DOMAINS.map((value) => (
                <BookingChip
                  key={value}
                  title={serviceLabels[value]}
                  selected={serviceDomain === value}
                  disabled={busy}
                  onPress={() => setServiceDomain(value)}
                />
              ))}
            </View>
          </BookingPanel>
          <BookingPanel title="Ảnh bài viết" icon={Camera}>
            <Text className="text-sm text-slate-600">
              Tùy chọn · Tối đa {COMMUNITY_PHOTOS_MAX} ảnh
            </Text>
            <PhotoInput
              photos={photos}
              onChange={setPhotos}
              onBusy={setPicking}
              max={COMMUNITY_PHOTOS_MAX}
              disabled={busy}
            />
            {!!photoError && <BookingNotice message={photoError} error />}
          </BookingPanel>
        </ScrollView>
        <View className="gap-2 border-t border-slate-200 bg-white p-4">
          {!!submitError && <BookingNotice message={submitError} error />}
          <BookingButton
            disabled={picking}
            label={
              picking
                ? 'Đang xử lý ảnh…'
                : busy
                  ? 'Đang đăng bài…'
                  : submitError || photoError
                    ? 'Thử đăng lại'
                    : 'Đăng bài'
            }
            busy={busy}
            onPress={() => void submit()}
          />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
