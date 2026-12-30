/**
 * Lớp luật của app (thuần): khóa trên máy, nhớ khóa của người kia (TOFU), mã hóa lúc gửi và giải mã lúc hiện
 * (docs/specs/direct-e2ee.md). Không import React hay API; nơi gọi đưa kho khóa và lời gọi server vào.
 */
import type {
  DirectCipher,
  DirectKey,
  DirectKeys,
  DirectMessage,
  SendDirectMessageInput,
} from '@homecare/shared';
import {
  conversationKey,
  decryptMessage,
  encryptMessage,
  fromBase64Url,
  keyIdOf,
  newKeyPair,
  publicKeyOf,
  safetyNumber,
  toBase64Url,
  type KeyPair,
  type RandomBytes,
} from '../../lib/e2ee/crypto';

export const UNREADABLE = 'Không đọc được tin này trên máy này';

/** Lỗi có câu để hiện thẳng cho người dùng. */
export class E2eeError extends Error {}

export type SecretStore = {
  read(name: string): Promise<string | null>;
  write(name: string, value: string): Promise<void>;
};
export type E2eeDeps = {
  userId: string;
  store: SecretStore;
  randomBytes: RandomBytes;
  myPublicId(): Promise<string>;
  registerKey(publicKey: string): Promise<unknown>;
  getKeys(threadId: string): Promise<DirectKeys>;
};

type Sealed = { cipher: DirectCipher; clientMessageId: string; isMine: boolean };

export type ThreadSession = {
  /** Khóa hiện hành của người kia; không có là họ chưa dùng bản app mới. */
  peerKey?: DirectKey;
  /** Máy này từng thấy khóa mà nay server nói không có. */
  lostPeerKey: boolean;
  /** Thời điểm khóa của người kia đổi, để chèn dòng báo trong cuộc. */
  changedAt?: string;
  safety?: string[];
  read(message: Sealed): string | null;
};

type Pin = { publicKey: string; changedAt?: string };

export function createDirectE2ee(deps: E2eeDeps) {
  const { userId, store, randomBytes } = deps;
  const sessions = new Map<string, ThreadSession>();
  const derived = new Map<string, Uint8Array>();
  let identity: Promise<KeyPair> | undefined;
  let registered: Promise<KeyPair> | undefined;

  /** Lỗi đọc kho khóa phải ném ra: sinh khóa mới đè lên là mất hết tin cũ. */
  async function loadIdentity(): Promise<KeyPair> {
    const name = `homecare.e2ee.key.${userId}`;
    const saved = await store.read(name);
    if (saved) {
      const secretKey = fromBase64Url(saved);
      return { secretKey, publicKey: publicKeyOf(secretKey) };
    }
    const pair = newKeyPair(randomBytes);
    await store.write(name, toBase64Url(pair.secretKey));
    return pair;
  }

  /** Đăng ký khóa công khai một lần; hỏng thì lần sau thử lại. Khóa bí mật không rời máy. */
  function register(): Promise<KeyPair> {
    registered ??= (async () => {
      identity ??= loadIdentity().catch((cause) => {
        identity = undefined;
        throw cause;
      });
      const pair = await identity;
      await deps.registerKey(toBase64Url(pair.publicKey));
      return pair;
    })().catch((cause) => {
      registered = undefined;
      throw cause;
    });
    return registered;
  }

  function keyFor(mine: KeyPair, peerPublicKey: string, threadId: string) {
    const name = `${threadId}|${peerPublicKey}`;
    let key = derived.get(name);
    if (!key) {
      key = conversationKey(mine.secretKey, fromBase64Url(peerPublicKey), threadId);
      derived.set(name, key);
    }
    return key;
  }

  /** Nhớ khóa của người kia từ lần đầu; khác đi thì ghi mốc để cảnh báo. */
  async function pin(peerPublicId: string, current: DirectKey | undefined) {
    const name = `homecare.e2ee.peer.${userId}.${peerPublicId}`;
    const saved = await store.read(name);
    const known = saved ? (JSON.parse(saved) as Pin) : undefined;
    if (!current || known?.publicKey === current.publicKey) return known;
    const next: Pin = { publicKey: current.publicKey, changedAt: known && current.createdAt };
    await store.write(name, JSON.stringify(next));
    return next;
  }

  async function open(threadId: string, peerPublicId: string): Promise<ThreadSession> {
    const mine = await register();
    const [myPublicId, keys] = await Promise.all([deps.myPublicId(), deps.getKeys(threadId)]);
    const peerKey = keys.peer[0];
    const known = await pin(peerPublicId, peerKey);
    const myKeyId = keyIdOf(mine.publicKey);
    const session: ThreadSession = {
      peerKey,
      lostPeerKey: !peerKey && !!known,
      changedAt: known?.changedAt,
      safety: peerKey && safetyNumber(mine.publicKey, fromBase64Url(peerKey.publicKey)),
      read({ cipher, clientMessageId, isMine }) {
        try {
          const [myId, theirId] = isMine
            ? [cipher.senderKeyId, cipher.recipientKeyId]
            : [cipher.recipientKeyId, cipher.senderKeyId];
          const theirs = keys.peer.find((k) => keyIdOf(fromBase64Url(k.publicKey)) === theirId);
          if (myId !== myKeyId || !theirs) return null;
          return decryptMessage(keyFor(mine, theirs.publicKey, threadId), cipher, {
            threadId,
            clientMessageId,
            senderPublicId: isMine ? myPublicId : peerPublicId,
          });
        } catch {
          return null;
        }
      },
    };
    sessions.set(threadId, session);
    return session;
  }

  async function seal(
    threadId: string,
    peerKey: DirectKey,
    { clientMessageId, body }: { clientMessageId: string; body: string },
  ) {
    const mine = await register();
    const context = { threadId, clientMessageId, senderPublicId: await deps.myPublicId() };
    const ids = {
      senderKeyId: keyIdOf(mine.publicKey),
      recipientKeyId: keyIdOf(fromBase64Url(peerKey.publicKey)),
    };
    const key = keyFor(mine, peerKey.publicKey, threadId);
    return encryptMessage(key, body, context, ids, randomBytes);
  }

  /**
   * Gửi một tin trong cuộc riêng. Server báo khóa vừa đổi thì lấy khóa mới, mã hóa lại và gửi lại đúng một lần.
   * Đã từng thấy khóa của người kia thì không bao giờ gửi chữ thường.
   */
  async function send<T>(
    threadId: string,
    peerPublicId: string,
    input: SendDirectMessageInput & { body: string },
    post: (input: SendDirectMessageInput) => Promise<T>,
  ): Promise<{ message: T; session: ThreadSession }> {
    for (let attempt = 0; ; attempt++) {
      const session = await open(threadId, peerPublicId);
      let outgoing: SendDirectMessageInput = input;
      if (input.body) {
        if (session.peerKey)
          outgoing = { ...input, body: '', cipher: await seal(threadId, session.peerKey, input) };
        else if (session.lostPeerKey)
          throw new E2eeError('Không lấy được mã bảo mật của người nhận nên tin chưa được gửi.');
      }
      try {
        return { message: await post(outgoing), session };
      } catch (cause) {
        const code = (cause as { code?: string }).code;
        const stale = code === 'DIRECT_KEY_CHANGED' || code === 'DIRECT_ENCRYPTION_REQUIRED';
        if (attempt || !stale) throw cause;
        // Khóa của máy này có thể không còn là khóa hiện hành (đăng nhập máy khác rồi quay lại).
        registered = undefined;
      }
    }
  }

  /** Dòng xem trước ở Hộp thư; dùng lại khóa đã lấy, không đọc được mới hỏi server. */
  async function preview(thread: {
    id: string;
    person: { publicId: string };
    lastMessageCipher: Sealed | null;
  }): Promise<string | null> {
    const last = thread.lastMessageCipher;
    if (!last) return null;
    const cached = sessions.get(thread.id)?.read(last);
    if (cached != null) return cached;
    const session = await open(thread.id, thread.person.publicId).catch(() => undefined);
    return session?.read(last) ?? null;
  }

  return { register, open, send, preview };
}

export type DirectE2ee = ReturnType<typeof createDirectE2ee>;

/** Thay chữ cho tin mã hóa: mỗi tin giải riêng, hỏng tin nào chỉ tin đó báo. `undefined` là đang lấy khóa. */
export function showMessages(
  messages: DirectMessage[],
  session: ThreadSession | null | undefined,
): DirectMessage[] {
  return messages.map((message) => {
    const { cipher, clientMessageId, isMine } = message;
    if (!cipher) return message;
    if (session === undefined) return { ...message, body: 'Đang giải mã…' };
    const body = session?.read({ cipher, clientMessageId, isMine }) ?? UNREADABLE;
    return { ...message, body };
  });
}
