/**
 * Màn đăng bài: chọn Video, Ảnh hoặc chỉ chữ; nội dung, loại bài, gắn một món đồ.
 * Nhận `?kind=PRODUCT|LISTING&id=` để gắn sẵn món (màn chi tiết món gọi tới).
 */
import {
  COMMUNITY_BODY_MAX,
  COMMUNITY_BODY_MIN,
  COMMUNITY_PHOTOS_MAX,
  COMMUNITY_SERVICE_DOMAINS,
  COMMUNITY_TOPICS,
  createCommunityPostSchema,
  itemRefSchema,
  type CommunityServiceDomain,
  type CommunityTopic,
} from '@homecare/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { Tag, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PhotoInput, type LocalPhoto } from '@/components/PhotoInput';
import {
  Button,
  Card,
  Chip,
  Field,
  Screen,
  ScreenHeader,
  sound,
  Spacing,
  T,
  useGoBack,
} from '@/ui';
import { useIsCreator } from '@/features/social/use-creator';
import { getItemCard } from '@/features/social/social-api';
import type { CommunityBase } from './base';
import { communityError, createCommunityPost, uploadCommunityPhoto } from './community-api';
import { serviceLabels, topicLabels } from './community-ui';
import { ItemPicker, pickedFromCard, PickedRow, type PickedItem } from './item-picker';
import { VideoUpload, type VideoDraft } from './video-upload';

type Media = 'VIDEO' | 'PHOTO' | 'TEXT';

export function CommunityCompose({ base }: { base: CommunityBase }) {
  const params = useLocalSearchParams<{ kind?: string; id?: string }>();
  const [media, setMedia] = useState<Media>('VIDEO');
  const [topic, setTopic] = useState<CommunityTopic>('TIP');
  const [body, setBody] = useState('');
  const [serviceDomain, setServiceDomain] = useState<CommunityServiceDomain>();
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [video, setVideo] = useState<VideoDraft>();
  const [item, setItem] = useState<PickedItem>();
  const [picker, setPicker] = useState(false);
  const [bodyError, setBodyError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const sending = useRef(false);
  const creator = useIsCreator();
  const back = useGoBack(base);
  const onVideo = useCallback((next: VideoDraft | undefined) => setVideo(next), []);

  useEffect(() => {
    const ref = itemRefSchema.safeParse({ kind: params.kind, id: params.id });
    if (!ref.success) return;
    const task = new AbortController();
    void getItemCard(ref.data, task.signal)
      .then((card) => setItem(pickedFromCard(card, creator)))
      .catch(() => {
        if (!task.signal.aborted) setError('Chưa gắn được món bạn chọn. Hãy chọn lại.');
      });
    return () => task.abort();
  }, [params.kind, params.id, creator]);

  async function submit() {
    if (sending.current) return;
    setBodyError('');
    setError('');
    const input = createCommunityPostSchema.safeParse({
      topic,
      body,
      serviceDomain,
      videoId: media === 'VIDEO' ? video?.videoId : undefined,
      item: item?.ref,
    });
    if (!input.success) {
      setBodyError(input.error.issues[0]?.message ?? 'Nội dung chưa hợp lệ.');
      return;
    }
    if (media === 'VIDEO' && !video) {
      setError('Chọn hoặc quay video trước, hoặc đổi sang "Chỉ chữ".');
      return;
    }
    sending.current = true;
    setBusy(true);
    try {
      const keys: string[] = [];
      // Ghi lại khóa ngay sau mỗi lần tải thành công để thử lại không tải trùng.
      for (const photo of media === 'PHOTO' ? photos : []) {
        const key = photo.key ?? (await uploadCommunityPhoto(photo.uri)).photoKey;
        keys.push(key);
        setPhotos((previous) =>
          previous.map((entry) => (entry.uri === photo.uri ? { ...entry, key } : entry)),
        );
      }
      const post = await createCommunityPost({ ...input.data, photoKeys: keys });
      sound('send');
      router.dismissTo({ pathname: base, params: { posted: post.id } });
    } catch (cause) {
      setError(communityError(cause));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <Screen
      header={<ScreenHeader title="Đăng bài" onBack={back} />}
      footer={
        <>
          {!!error && <T color="warning">{error}</T>}
          <Button
            label="Đăng bài"
            loading={busy}
            disabled={preparing}
            onPress={() => void submit()}
          />
        </>
      }
    >
      <View style={styles.chips}>
        <Chip label="Video" active={media === 'VIDEO'} onPress={() => setMedia('VIDEO')} />
        <Chip label="Ảnh" active={media === 'PHOTO'} onPress={() => setMedia('PHOTO')} />
        <Chip label="Chỉ chữ" active={media === 'TEXT'} onPress={() => setMedia('TEXT')} />
      </View>
      {/* Giữ ô video khi đổi chế độ để video đã tải không mất. */}
      <View style={media === 'VIDEO' ? undefined : styles.hidden}>
        <Card>
          <VideoUpload onChange={onVideo} onBusy={setPreparing} disabled={busy} />
        </Card>
      </View>
      {media === 'PHOTO' && (
        <Card>
          <PhotoInput
            photos={photos}
            onChange={setPhotos}
            onBusy={setPreparing}
            max={COMMUNITY_PHOTOS_MAX}
            disabled={busy}
          />
        </Card>
      )}
      <Field
        label="Bạn muốn chia sẻ điều gì?"
        value={body}
        onChangeText={(value) => {
          setBody(value);
          setBodyError('');
        }}
        multiline
        maxLength={COMMUNITY_BODY_MAX}
        editable={!busy}
        error={bodyError}
      />
      <T kind="small" color="textSecondary">
        Tối thiểu {COMMUNITY_BODY_MIN} ký tự · {body.length}/{COMMUNITY_BODY_MAX}
      </T>
      <Card>
        <T kind="heading">Món đồ trong bài</T>
        {item ? (
          <>
            <PickedRow item={item} />
            <Button variant="ghost" icon={X} label="Bỏ món" onPress={() => setItem(undefined)} />
          </>
        ) : (
          <T color="textSecondary">
            {creator
              ? 'Gắn một món để người xem mua ngay, bạn nhận hoa hồng.'
              : 'Gắn món bạn đang nói tới để mọi người xem và mua ngay.'}
          </T>
        )}
        <Button
          variant="secondary"
          icon={Tag}
          label={item ? 'Đổi món' : 'Gắn món đồ'}
          onPress={() => setPicker(true)}
        />
      </Card>
      <T kind="bodyBold">Loại bài</T>
      <View style={styles.chips}>
        {COMMUNITY_TOPICS.map((value) => (
          <Chip
            key={value}
            label={topicLabels[value]}
            active={topic === value}
            onPress={() => setTopic(value)}
          />
        ))}
      </View>
      <T kind="bodyBold">Nhóm dịch vụ (không bắt buộc)</T>
      <View style={styles.chips}>
        {COMMUNITY_SERVICE_DOMAINS.map((value) => (
          <Chip
            key={value}
            label={serviceLabels[value]}
            active={serviceDomain === value}
            onPress={() => setServiceDomain(serviceDomain === value ? undefined : value)}
          />
        ))}
      </View>
      {picker && (
        <ItemPicker
          onClose={() => setPicker(false)}
          onPick={(next) => {
            setItem(next);
            setPicker(false);
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  hidden: { display: 'none' },
});
