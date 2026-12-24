/** Chat giữa bạn bè: dùng lại ChatBubble và ChatComposer, gửi kèm được món đồ; bài viết gửi từ nút Chia sẻ. */
import { router } from 'expo-router';
import { Tag } from 'lucide-react-native';
import { useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChatBubble, ChatComposer } from '@/components/chat';
import {
  Button,
  Card,
  ErrorState,
  IconButton,
  LoadingState,
  ScreenHeader,
  sound,
  Spacing,
  T,
  useGoBack,
  useTheme,
} from '@/ui';
import { communityHref, useCommunityBase } from '@/features/community/base';
import { ItemChip } from '@/features/community/item-chip';
import { ItemPicker } from '@/features/community/item-picker';
import { ApiError } from '@/lib/api-client';
import { DIRECT_MESSAGE_MAX } from '@homecare/shared';
import type { DirectTimelineItem } from './direct-chat-state';
import { openItem } from './open-item';
import { useDirectChat } from './use-direct-chat';

export function DirectChatScreen({ id }: { id: string }) {
  const theme = useTheme();
  const base = useCommunityBase();
  const back = useGoBack(communityHref(base, 'inbox'));
  const chat = useDirectChat(id);
  const [body, setBody] = useState('');
  const [picker, setPicker] = useState(false);
  const person = chat.thread?.person;

  function send() {
    sound('send');
    chat.send(body);
    setBody('');
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: theme.background }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScreenHeader title={person?.name ?? 'Tin nhắn'} onBack={back} />
        {!chat.thread ? (
          chat.status === 'loading' ? (
            <View style={styles.pad}>
              <LoadingState label="Đang tải cuộc trò chuyện" />
            </View>
          ) : (
            <ErrorState error={new ApiError(400, 'INTERNAL', chat.error)} onRetry={chat.reload} />
          )
        ) : (
          <>
            {!!chat.error && (
              <View style={styles.pad}>
                <T color="warning">{chat.error}</T>
                <Button variant="ghost" label="Thử lại" onPress={chat.reload} />
              </View>
            )}
            <FlatList
              inverted={chat.items.length > 0}
              style={styles.flex}
              contentContainerStyle={styles.list}
              data={chat.items}
              keyExtractor={(item) => item.key}
              renderItem={({ item }) => <Line item={item} resend={chat.resend} />}
              ListEmptyComponent={<T color="textSecondary">Chào một câu để bắt đầu nhé.</T>}
              ListFooterComponent={
                chat.hasOlder ? (
                  <Button
                    variant="ghost"
                    label="Xem tin cũ hơn"
                    loading={chat.loadingOlder}
                    onPress={chat.loadOlder}
                  />
                ) : undefined
              }
            />
            {chat.thread.canSend ? (
              <ChatComposer
                value={body}
                onChangeText={setBody}
                onSend={send}
                sending={false}
                tone="sky"
                maxLength={DIRECT_MESSAGE_MAX}
                accessory={
                  <IconButton icon={Tag} label="Gửi một món đồ" onPress={() => setPicker(true)} />
                }
              />
            ) : (
              <T color="textSecondary" style={styles.pad}>
                Hai bạn không còn theo dõi nhau nên chỉ xem lại được.
              </T>
            )}
          </>
        )}
        {picker && (
          <ItemPicker
            onClose={() => setPicker(false)}
            onPick={(item) => {
              setPicker(false);
              sound('send');
              chat.send('', { item: { ref: item.ref, title: item.title } });
            }}
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Line({ item, resend }: { item: DirectTimelineItem; resend: (id: string) => void }) {
  const base = useCommunityBase();
  if (item.kind === 'pending') {
    const { pending } = item;
    return (
      <View style={styles.mine}>
        <Card tone="primarySoft">
          <T>{pending.body || pending.item?.title || 'Một bài viết'}</T>
        </Card>
        {pending.state === 'sending' ? (
          <T kind="small" color="textSecondary">
            Đang gửi…
          </T>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => resend(pending.clientMessageId)}
            style={styles.retry}
          >
            <T kind="bodyBold" color="warning">
              Gửi lỗi · Gửi lại
            </T>
          </Pressable>
        )}
      </View>
    );
  }
  const { message } = item;
  const card = message.item;
  return (
    <View style={styles.message}>
      {!!message.body && <ChatBubble message={message} mine={message.isMine} tone="sky" />}
      {card && (
        <View style={[styles.attach, message.isMine ? styles.mine : styles.theirs]}>
          <ItemChip
            item={card}
            onPress={base === '/customer/community' ? () => void openItem(card.ref) : undefined}
          />
        </View>
      )}
      {message.post && (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            router.push({ pathname: `${base}/[id]`, params: { id: message.post!.id } })
          }
          style={[styles.attach, message.isMine ? styles.mine : styles.theirs]}
        >
          <Card tone="primarySoft">
            <T kind="bodyBold">Bài viết</T>
            <T numberOfLines={2}>{message.post.excerpt}</T>
          </Card>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: Spacing.three },
  list: { gap: Spacing.two, padding: Spacing.three },
  message: { gap: Spacing.one },
  attach: { width: '85%' },
  mine: { alignSelf: 'flex-end', alignItems: 'stretch' },
  theirs: { alignSelf: 'flex-start' },
  retry: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-end' },
});
