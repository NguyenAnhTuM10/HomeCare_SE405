/**
 * Theo dõi và bỏ theo dõi. Khi hai bên theo dõi nhau thành bạn bè thì Nếp báo tin kèm tiếng `follow`
 * (spec market mục 4.2). Đổi ngay trên màn, lỗi thì trả lại trạng thái cũ.
 */
import type { Relation } from '@homecare/shared';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FeedbackBanner, sound, Spacing, T } from '@/ui';
import { setFollow, socialError } from './social-api';
import { isFollowing } from './social-logic';

export function useFollow(
  publicId: string,
  name: string,
  serverRelation: Relation,
  onChange?: (relation: Relation, followerCount: number) => void,
) {
  const [local, setLocal] = useState<{ for: string; relation: Relation }>();
  const [notice, setNotice] = useState<'friends' | string>();
  const busy = useRef(false);
  const key = publicId + serverRelation;
  const relation = local?.for === key ? local.relation : serverRelation;

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function toggle() {
    if (busy.current || relation === 'SELF') return;
    busy.current = true;
    const follow = !isFollowing(relation);
    setLocal({ for: key, relation: follow ? 'FOLLOWING' : 'NONE' });
    try {
      const result = await setFollow(publicId, follow);
      setLocal({ for: key, relation: result.relation });
      onChange?.(result.relation, result.followerCount);
      if (result.relation === 'FRIENDS') {
        sound('follow');
        setNotice('friends');
      }
    } catch (cause) {
      setLocal({ for: key, relation: serverRelation });
      setNotice(socialError(cause));
    } finally {
      busy.current = false;
    }
  }

  const banner = notice ? (
    <View style={styles.banner} pointerEvents="none">
      {notice === 'friends' ? (
        <FeedbackBanner good compact title="Đã là bạn bè">
          <T kind="small">Bạn và {name} nhắn tin cho nhau được rồi.</T>
        </FeedbackBanner>
      ) : (
        <FeedbackBanner good={false} compact title="Chưa được">
          <T kind="small">{notice}</T>
        </FeedbackBanner>
      )}
    </View>
  ) : null;

  return { relation, toggle: () => void toggle(), banner };
}

const styles = StyleSheet.create({
  banner: { position: 'absolute', left: Spacing.three, right: Spacing.three, bottom: Spacing.four },
});
