import { createPostQueue, type QueueDeps, type QueuedPost } from './post-queue';

const input = { topic: 'DAILY' as const, body: 'Nhà mình vừa dọn xong' };
const draft = { base: '/customer/community' as const, uri: 'cache/a.mp4', input };
const offline = () => Object.assign(new Error('mất mạng'), { temporary: true });
const settle = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

/** Máy giả: "đĩa" giữ nguyên khi dựng hàng đợi mới, giống như tắt app rồi mở lại. */
function phone(over: Partial<QueueDeps> = {}, disk = new Map<string, QueuedPost[]>()) {
  let ids = 0;
  const calls = { upload: [] as string[], create: [] as unknown[], drop: [] as string[] };
  const deps: QueueDeps = {
    load: async (owner) => structuredClone(disk.get(owner) ?? []),
    save: async (owner, posts) => void disk.set(owner, structuredClone(posts)),
    keep: async (id) => `kept/${id}.mp4`,
    drop: async (uri) => void calls.drop.push(uri),
    upload: async (uri) => {
      calls.upload.push(uri);
      return 'video-' + uri;
    },
    create: async (body) => {
      calls.create.push(body);
      return { id: 'post-' + calls.create.length, held: false };
    },
    videoStatus: async () => 'READY',
    wait: async () => undefined,
    newId: () => `job${++ids}`,
    explain: (error) => ({
      message: (error as Error).message,
      temporary: !!(error as { temporary?: boolean }).temporary,
      alreadyPosted: !!(error as { used?: boolean }).used,
    }),
    ...over,
  };
  return { queue: createPostQueue(deps), calls, disk };
}

it('uploads, posts, then clears the file and the saved job', async () => {
  const { queue, calls, disk } = phone();
  await queue.use('an');
  await queue.add(draft);
  await settle();
  expect(calls.upload).toEqual(['kept/job1.mp4']);
  expect(calls.create).toEqual([{ ...input, videoId: 'video-kept/job1.mp4' }]);
  expect(queue.snapshot()).toMatchObject([{ status: 'DONE', postId: 'post-1' }]);
  expect(calls.drop).toEqual(['kept/job1.mp4']);
  expect(disk.get('an')).toEqual([]);
});

it('remembers that a post is waiting for review', async () => {
  const { queue } = phone({ create: async () => ({ id: 'p1', held: true }) });
  await queue.use('an');
  await queue.add(draft);
  await settle();
  expect(queue.snapshot()).toMatchObject([{ status: 'DONE', postId: 'p1', held: true }]);
});

it('returns to the user right away and reports progress while uploading', async () => {
  let finish = (_: string) => {};
  const { queue } = phone({
    upload: (_uri, onProgress) => {
      onProgress(0.4);
      return new Promise((resolve) => (finish = resolve));
    },
  });
  await queue.use('an');
  await queue.add(draft);
  await settle();
  expect(queue.snapshot()).toMatchObject([{ status: 'UPLOADING', progress: 0.4 }]);
  finish('v1');
  await settle();
  expect(queue.snapshot()).toMatchObject([{ status: 'DONE' }]);
});

it('waits for the network and continues on the next flush', async () => {
  let online = false;
  const { queue } = phone({
    upload: async () => {
      if (!online) throw offline();
      return 'v1';
    },
  });
  await queue.use('an');
  await queue.add(draft);
  await settle();
  expect(queue.snapshot()).toMatchObject([{ status: 'WAITING', error: 'mất mạng' }]);
  online = true;
  await queue.flush();
  expect(queue.snapshot()).toMatchObject([{ status: 'DONE' }]);
});

it('continues after the app was closed, without uploading the video twice', async () => {
  const first = phone({
    create: async () => {
      throw offline();
    },
  });
  await first.queue.use('an');
  await first.queue.add(draft);
  await settle();
  expect(first.calls.upload).toHaveLength(1);

  const reopened = phone({}, first.disk);
  await reopened.queue.use('an');
  await settle();
  expect(reopened.calls.upload).toHaveLength(0);
  expect(reopened.calls.create).toHaveLength(1);
  expect(reopened.queue.snapshot()).toMatchObject([{ status: 'DONE' }]);
});

it('does not report a failure when the first reply was lost but the post exists', async () => {
  let tries = 0;
  const { queue } = phone({
    create: async () => {
      throw ++tries === 1 ? offline() : Object.assign(new Error('video đã có bài'), { used: true });
    },
  });
  await queue.use('an');
  await queue.add(draft);
  await settle();
  await queue.flush();
  expect(queue.snapshot()).toMatchObject([{ status: 'DONE' }]);
  expect(queue.snapshot()[0].error).toBeUndefined();
});

it('stops at a real refusal and lets the user retry or drop it', async () => {
  let refuse = true;
  const { queue, calls } = phone({
    create: async () => {
      if (refuse) throw new Error('Bạn đã đăng 5 bài trong một giờ');
      return { id: 'p1', held: false };
    },
  });
  await queue.use('an');
  await queue.add(draft);
  await settle();
  await queue.flush();
  expect(queue.snapshot()).toMatchObject([{ status: 'FAILED' }]);
  refuse = false;
  await queue.retry('job1');
  expect(queue.snapshot()).toMatchObject([{ status: 'DONE' }]);
  expect(calls.upload).toHaveLength(1);
  await queue.remove('job1');
  expect(queue.snapshot()).toEqual([]);
});

it('keeps one account from posting the videos of another', async () => {
  const { queue, calls, disk } = phone({
    upload: async () => {
      throw offline();
    },
  });
  await queue.use('an');
  await queue.add(draft);
  await settle();
  await queue.use('binh');
  await settle();
  expect(queue.snapshot()).toEqual([]);
  expect(calls.create).toHaveLength(0);
  expect(disk.get('an')).toHaveLength(1);
});
