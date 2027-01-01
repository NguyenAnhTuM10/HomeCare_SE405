/**
 * Chat giữa những người theo dõi nhau (kèm lời mời nhắn tin) hoặc giữa khách và gian hàng: dùng lại ChatBubble và ChatComposer, gửi kèm được món đồ;
 * bài viết gửi từ nút Chia sẻ. Mở từ trang món thì tin đầu tiên tự kèm món đang hỏi.
 */
import { router } from 'expo-router';
import { Lock, Tag, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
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
  Radius,
  ScreenHeader,
  sound,
  Spacing,
  T,
  useGoBack,
  useTheme,
} from '@/ui';
import { communityHref, useCommunityBase } from '@/features/community/base';
import { ItemChip } from '@/features/community/item-chip';
import {
  ItemPicker,
  pickedFromCard,
  PickedRow,
  type PickedItem,
} from '@/features/community/item-picker';
import { ApiError } from '@/lib/api-client';
import { DIRECT_MESSAGE_MAX, type ItemRef } from '@homecare/shared';
import type { DirectTimelineItem } from './direct-chat-state';
import type { ThreadSession } from './direct-e2ee';
import { openItem } from './open-item';
import { SafetySheet } from './safety-sheet';
import { getItemCard } from './social-api';
import { useDirectChat } from './use-direct-chat';

/** Câu hay hỏi khi mua hàng, chạm là gửi. */
const shopQuestions = [
  'Món này còn hàng không shop?',
  'Mấy ngày thì giao tới?',
  'Có bảo hành không ạ?',
];

export function DirectChatScreen({ id, about }: { id: string; about?: ItemRef }) {
  const theme = useTheme();
  const base = useCommunityBase();
  const back = useGoBack(communityHref(base, 'inbox'));
  const chat = useDirectChat(id);
  const [body, setBody] = useState('');
  const [picker, setPicker] = useState(false);
  const [asking, setAsking] = useState<PickedItem>();
  const [safety, setSafety] = useState(false);
  const person = chat.thread?.person;
  const shop = chat.thread?.shop;
  // Khách thấy tên gian hàng, chủ shop thấy tên khách.
  const title = shop && !shop.isMine ? shop.name : person?.name;
  const direct = !!chat.thread && !shop;

  const { kind, id: itemId } = about ?? {};
  useEffect(() => {
    if (!kind || !itemId) return;
    const task = new AbortController();
    // Không lấy được thẻ món thì vẫn nhắn bình thường.
    void getItemCard({ kind, id: itemId }, task.signal)
      .then((card) => setAsking(pickedFromCard(card, false)))
      .catch(() => undefined);
    return () => task.abort();
  }, [kind, itemId]);

  function send(text: string) {
    sound('send');
    chat.send(text, asking && { item: { ref: asking.ref, title: asking.title } });
    setAsking(undefined);
    setBody('');
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: theme.background }]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScreenHeader
          title={title ?? 'Tin nhắn'}
          onBack={back}
          right={
            direct ? (
              <IconButton icon={Lock} label="Mã bảo mật" onPress={() => setSafety(true)} />
            ) : undefined
          }
        />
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
            {direct && <SecureLine name={person!.name} session={chat.session} />}
            <FlatList
              inverted={chat.items.length > 0}
              style={styles.flex}
              contentContainerStyle={styles.list}
              data={chat.items}
              keyExtractor={(item) => item.key}
              renderItem={({ item }) => (
                <Line
                  item={item}
                  name={person!.name}
                  encrypted={!!chat.session?.peerKey}
                  resend={chat.resend}
                />
              )}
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
            {chat.thread.status === 'REQUEST_SENT' && (
              <T kind="small" color="textSecondary" style={styles.waiting}>
                Đang chờ {person?.name} chấp nhận. Bạn còn gửi được {chat.thread.requestLeft} tin.
              </T>
            )}
            {chat.thread.status === 'REQUEST_RECEIVED' ? (
              <View style={styles.pad}>
                <Card tone="primarySoft">
                  <T>
                    {person?.name} muốn nhắn tin với bạn. Chấp nhận thì hai bạn theo dõi nhau và
                    nhắn tin được.
                  </T>
                  <Button
                    label="Chấp nhận"
                    loading={chat.answering === 'accept'}
                    disabled={!!chat.answering}
                    onPress={chat.accept}
                  />
                  <Button
                    variant="ghost"
                    label="Từ chối"
                    loading={chat.answering === 'decline'}
                    disabled={!!chat.answering}
                    onPress={() => chat.decline(back)}
                  />
                </Card>
              </View>
            ) : chat.thread.canSend ? (
              <>
                {asking && (
                  <View style={styles.asking}>
                    <View style={styles.flex}>
                      <PickedRow item={asking} />
                    </View>
                    <IconButton
                      icon={X}
                      label="Không hỏi món này"
                      onPress={() => setAsking(undefined)}
                    />
                  </View>
                )}
                {shop && !shop.isMine && (asking || !chat.items.length) ? (
                  <View style={styles.questions}>
                    {shopQuestions.map((question) => (
                      <Pressable
                        key={question}
                        accessibilityRole="button"
                        onPress={() => send(question)}
                        style={[
                          styles.question,
                          { borderColor: theme.border, backgroundColor: theme.card },
                        ]}
                      >
                        <T kind="small" color="primary">
                          {question}
                        </T>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                <ChatComposer
                  value={body}
                  onChangeText={setBody}
                  onSend={() => send(body)}
                  sending={false}
                  tone="sky"
                  maxLength={DIRECT_MESSAGE_MAX}
                  accessory={
                    <IconButton icon={Tag} label="Gửi một món đồ" onPress={() => setPicker(true)} />
                  }
                />
              </>
            ) : chat.thread.status === 'REQUEST_SENT' ? null : (
              <T color="textSecondary" style={styles.pad}>
                {shop
                  ? 'Gian hàng đang tạm đóng nên chỉ xem lại được.'
                  : 'Hai bạn không còn theo dõi nhau nên chỉ xem lại được.'}
              </T>
            )}
          </>
        )}
        {safety && person && (
          <SafetySheet
            name={person.name}
            safety={chat.session?.safety}
            onClose={() => setSafety(false)}
          />
        )}
        {picker && (
          <ItemPicker
            commission={false}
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

/** Dòng nhỏ đầu cuộc: cuộc này đang được bảo vệ tới đâu. */
function SecureLine({ name, session }: { name: string; session?: ThreadSession | null }) {
  if (session === undefined) return null;
  const [color, text] = session?.peerKey
    ? (['textSecondary', `Tin nhắn được mã hóa đầu cuối. Chỉ bạn và ${name} đọc được.`] as const)
    : session && !session.lostPeerKey
      ? (['textSecondary', `Chưa mã hóa: ${name} cần mở bản app mới.`] as const)
      : ([
          'warning',
          'Chưa thiết lập được mã hóa nên tin chữ chưa gửi đi. Hãy thử lại sau.',
        ] as const);
  return (
    <T kind="small" color={color} style={styles.waiting}>
      {text}
    </T>
  );
}

function Line({
  item,
  name,
  encrypted,
  resend,
}: {
  item: DirectTimelineItem;
  name: string;
  encrypted: boolean;
  resend: (id: string) => void;
}) {
  const base = useCommunityBase();
  if (item.kind === 'keyChanged')
    return (
      <T kind="small" color="warning" style={styles.waiting}>
        Mã bảo mật của {name} đã thay đổi. Có thể họ vừa đổi máy.
      </T>
    );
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
      {/* Tin cũ, hoặc tin ai đó chen vào mà không qua mã hóa: phải nhìn ra được trong cuộc đã mã hóa. */}
      {encrypted && !!message.body && !message.cipher && (
        <T kind="small" color="textSecondary" style={message.isMine ? styles.mine : styles.theirs}>
          Tin này không được mã hóa
        </T>
      )}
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
  waiting: { paddingHorizontal: Spacing.three, paddingVertical: Spacing.one },
  list: { gap: Spacing.two, padding: Spacing.three },
  asking: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.three },
  questions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  question: {
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1.5,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
  },
  message: { gap: Spacing.one },
  attach: { width: '85%' },
  mine: { alignSelf: 'flex-end', alignItems: 'stretch' },
  theirs: { alignSelf: 'flex-start' },
  retry: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-end' },
});
