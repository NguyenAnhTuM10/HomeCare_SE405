import type {
  DirectCipher,
  DirectKey,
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
  toBase64Url,
  type KeyPair,
} from '../../lib/e2ee/crypto';
import { createDirectE2ee, showMessages, UNREADABLE, type E2eeDeps } from './direct-e2ee';

const random = (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length));
const thread = 'thread-1';
const serverKey = (pair: KeyPair, minute = 0): DirectKey => ({
  keyId: keyIdOf(pair.publicKey),
  publicKey: toBase64Url(pair.publicKey),
  createdAt: `2026-12-31T00:0${minute}:00.000Z`,
});
const conflict = (code: string) => Object.assign(new Error(code), { code });

/** Server giả: giữ khóa của hai người và ghi lại những gì app gửi lên. */
function fake() {
  const stored = new Map<string, string>();
  const peer: DirectKey[] = [];
  const mine: DirectKey[] = [];
  const sent: SendDirectMessageInput[] = [];
  const deps: E2eeDeps = {
    userId: 'me',
    store: {
      read: async (name) => stored.get(name) ?? null,
      write: async (name, value) => void stored.set(name, value),
    },
    randomBytes: random,
    myPublicId: async () => 'alice',
    registerKey: async (publicKey) => {
      const bytes = fromBase64Url(publicKey);
      mine.splice(0, mine.length, serverKey({ publicKey: bytes, secretKey: bytes }));
    },
    getKeys: async () => ({ mine: [...mine], peer: [...peer] }),
  };
  const post = async (input: SendDirectMessageInput) => {
    sent.push(input);
    return input;
  };
  return { deps, stored, peer, mine, sent, post };
}
const bob = newKeyPair(random);
const hello = { clientMessageId: 'm1', body: 'Chào bạn' };

/** Máy người nhận giải mã phong bì vừa gửi. */
function openAsPeer(pair: KeyPair, mine: DirectKey, cipher: DirectCipher, clientMessageId: string) {
  const key = conversationKey(pair.secretKey, fromBase64Url(mine.publicKey), thread);
  return decryptMessage(key, cipher, {
    threadId: thread,
    clientMessageId,
    senderPublicId: 'alice',
  });
}

describe('gửi tin mã hóa', () => {
  it('bạn có khóa thì chỉ gửi phong bì, không kèm chữ', async () => {
    const server = fake();
    server.peer.push(serverKey(bob));
    await createDirectE2ee(server.deps).send(thread, 'bob', hello, server.post);
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]!.body).toBe('');
    expect(openAsPeer(bob, server.mine[0]!, server.sent[0]!.cipher!, 'm1')).toBe('Chào bạn');
  });

  it('bạn chưa từng có khóa thì gửi chữ thường', async () => {
    const server = fake();
    await createDirectE2ee(server.deps).send(thread, 'bob', hello, server.post);
    expect(server.sent).toEqual([hello]);
  });

  it('đã từng có khóa mà server nói không có, hoặc không lấy được khóa: không gửi gì', async () => {
    const server = fake();
    server.peer.push(serverKey(bob));
    const e2ee = createDirectE2ee(server.deps);
    await e2ee.open(thread, 'bob');
    server.peer.length = 0;
    await expect(e2ee.send(thread, 'bob', hello, server.post)).rejects.toThrow('mã bảo mật');
    // Mở lại app vẫn nhớ, kể cả khi lần lấy khóa bị lỗi.
    server.deps.getKeys = async () => {
      throw new Error('mất mạng');
    };
    const again = createDirectE2ee(server.deps);
    await expect(again.send(thread, 'bob', hello, server.post)).rejects.toThrow('mất mạng');
    expect(server.sent).toHaveLength(0);
  });

  it('khóa đổi: mã hóa lại một lần, vẫn hỏng thì mới báo lỗi', async () => {
    const server = fake();
    server.peer.push(serverKey(bob));
    const next = newKeyPair(random);
    let refuse = 1;
    const post = async (input: SendDirectMessageInput) => {
      server.sent.push(input);
      if (refuse-- > 0) {
        server.peer.unshift(serverKey(next, 1));
        throw conflict('DIRECT_KEY_CHANGED');
      }
      return input;
    };
    const e2ee = createDirectE2ee(server.deps);
    const { session } = await e2ee.send(thread, 'bob', hello, post);
    expect(server.sent).toHaveLength(2);
    expect(openAsPeer(next, server.mine[0]!, server.sent[1]!.cipher!, 'm1')).toBe('Chào bạn');
    expect(session.changedAt).toBe(serverKey(next, 1).createdAt);

    refuse = 5;
    server.sent.length = 0;
    await expect(e2ee.send(thread, 'bob', hello, post)).rejects.toThrow('DIRECT_KEY_CHANGED');
    expect(server.sent).toHaveLength(2);
  });

  it('server đòi mã hóa thì lấy khóa mới rồi gửi phong bì', async () => {
    const server = fake();
    const post = async (input: SendDirectMessageInput) => {
      server.sent.push(input);
      if (!input.cipher) {
        server.peer.push(serverKey(bob));
        throw conflict('DIRECT_ENCRYPTION_REQUIRED');
      }
      return input;
    };
    await createDirectE2ee(server.deps).send(thread, 'bob', hello, post);
    expect(server.sent.map((input) => !!input.cipher)).toEqual([false, true]);
  });

  it('đọc kho khóa lỗi thì không sinh khóa mới đè lên', async () => {
    const server = fake();
    server.deps.store.read = async () => {
      throw new Error('keystore');
    };
    await expect(createDirectE2ee(server.deps).register()).rejects.toThrow('keystore');
    expect(server.mine).toHaveLength(0);
    expect(server.stored.size).toBe(0);
  });

  it('khóa máy giữ nguyên giữa các lần mở app', async () => {
    const server = fake();
    await createDirectE2ee(server.deps).register();
    const [first] = server.mine;
    await createDirectE2ee(server.deps).register();
    expect(server.mine).toEqual([first]);
  });
});

describe('đọc tin', () => {
  const message = (id: string, extra: Partial<DirectMessage>): DirectMessage => ({
    id,
    threadId: thread,
    clientMessageId: id,
    isMine: false,
    body: '',
    cipher: null,
    item: null,
    post: null,
    readAt: null,
    createdAt: '2026-12-31T00:00:00.000Z',
    ...extra,
  });

  it('tin hỏng hay tin của máy cũ không làm mất tin khác, tin cũ chữ thường vẫn đọc được', async () => {
    const server = fake();
    server.peer.push(serverKey(bob));
    const e2ee = createDirectE2ee(server.deps);
    const session = await e2ee.open(thread, 'bob');
    const mineKey = fromBase64Url(server.mine[0]!.publicKey);
    const key = conversationKey(bob.secretKey, mineKey, thread);
    const fromBob = (id: string) =>
      encryptMessage(
        key,
        'Tin ' + id,
        { threadId: thread, clientMessageId: id, senderPublicId: 'bob' },
        { senderKeyId: keyIdOf(bob.publicKey), recipientKeyId: keyIdOf(mineKey) },
        random,
      );
    const list = [
      message('a', { cipher: fromBob('a') }),
      message('b', { cipher: { ...fromBob('b'), recipientKeyId: '0'.repeat(16) } }),
      message('c', { cipher: { ...fromBob('c'), ciphertext: 'A'.repeat(40) } }),
      message('d', { body: 'Tin cũ' }),
    ];
    expect(showMessages(list, session).map((shown) => shown.body)).toEqual([
      'Tin a',
      UNREADABLE,
      UNREADABLE,
      'Tin cũ',
    ]);
    expect(showMessages(list, null).map((shown) => shown.body)[3]).toBe('Tin cũ');

    const preview = (id: string, cipher: DirectCipher) =>
      e2ee.preview({
        id: thread,
        person: { publicId: 'bob' },
        lastMessageCipher: { cipher, clientMessageId: id, isMine: false },
      });
    expect(await preview('a', fromBob('a'))).toBe('Tin a');
    expect(await preview('x', fromBob('a'))).toBeNull();
  });

  it('lần đầu chỉ nhớ khóa, đổi khóa mới đánh dấu và nhớ cả sau khi mở lại', async () => {
    const server = fake();
    server.peer.push(serverKey(bob));
    const first = await createDirectE2ee(server.deps).open(thread, 'bob');
    expect(first.changedAt).toBeUndefined();
    expect(first.safety).toHaveLength(6);
    server.peer.unshift(serverKey(newKeyPair(random), 2));
    const second = await createDirectE2ee(server.deps).open(thread, 'bob');
    expect(second.changedAt).toBe('2026-12-31T00:02:00.000Z');
    expect(second.safety).not.toEqual(first.safety);
    const third = await createDirectE2ee(server.deps).open(thread, 'bob');
    expect(third.changedAt).toBe(second.changedAt);
  });
});
