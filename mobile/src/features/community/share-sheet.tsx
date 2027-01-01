/** Chia sẻ một bài: gửi cho bạn bè trong app, hoặc ra ngoài bằng hộp chia sẻ của máy. */
import type { CommunityPost } from '@homecare/shared';
import { Share2 } from 'lucide-react-native';
import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, View } from 'react-native';
import { Button, Sheet, sound, Spacing, T } from '@/ui';
import { Avatar } from '@/features/social/avatar';
import { sendMessage, socialError } from '@/features/social/social-api';
import { useDirectThreads } from '@/features/social/use-threads';

export function ShareSheet({
  post,
  onClose,
  onDismiss,
}: {
  post: CommunityPost;
  onClose: () => void;
  /** Có thì hiện dòng "Không quan tâm" (bài của người khác trong "Dành cho bạn"). */
  onDismiss?: () => void;
}) {
  const { threads, error } = useDirectThreads();
  const [sent, setSent] = useState<string[]>([]);
  const [failed, setFailed] = useState('');

  async function send(threadId: string) {
    if (sent.includes(threadId)) return;
    setSent((old) => [...old, threadId]);
    setFailed('');
    try {
      await sendMessage(threadId, { clientMessageId: randomUUID(), body: '', postId: post.id });
      sound('send');
    } catch (cause) {
      setSent((old) => old.filter((id) => id !== threadId));
      setFailed(socialError(cause));
    }
  }

  const friends = (threads ?? []).filter((thread) => thread.canSend);
  return (
    <Sheet open title="Chia sẻ" onClose={onClose}>
      {friends.length === 0 && (
        <T color="textSecondary">
          {error ||
            (threads
              ? 'Kết bạn rồi nhắn tin một lần là gửi nhanh được ở đây.'
              : 'Đang tải bạn bè…')}
        </T>
      )}
      {friends.map((thread) => (
        <Pressable
          key={thread.id}
          accessibilityRole="button"
          accessibilityLabel={`Gửi cho ${thread.person.name}`}
          onPress={() => void send(thread.id)}
          style={styles.row}
        >
          <Avatar name={thread.person.name} path={thread.person.avatarPath} />
          <View style={styles.name}>
            <T kind="bodyBold">{thread.person.name}</T>
          </View>
          <T kind="bodyBold" color={sent.includes(thread.id) ? 'success' : 'primary'}>
            {sent.includes(thread.id) ? 'Đã gửi' : 'Gửi'}
          </T>
        </Pressable>
      ))}
      {!!failed && <T color="warning">{failed}</T>}
      <Button
        variant="secondary"
        icon={Share2}
        label="Chia sẻ ra ngoài"
        onPress={() =>
          void Share.share({ message: `${post.author.name} trên HomeCare: ${post.body}` }).catch(
            () => setFailed('Máy này không mở được hộp chia sẻ.'),
          )
        }
      />
      {onDismiss && (
        <Button
          variant="ghost"
          label="Không quan tâm"
          onPress={() => {
            onClose();
            onDismiss();
          }}
        />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 56 },
  name: { flex: 1 },
});
