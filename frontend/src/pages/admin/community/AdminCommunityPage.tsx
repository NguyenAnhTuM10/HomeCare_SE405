/** Trang quản trị Cộng đồng (docs/specs/community.md mục 5): hàng chờ duyệt, nội dung bị báo cáo, bài và bình luận. */
import {
  adminCommunityCommentPageSchema,
  adminCommunityPageSchema,
  CONTENT_FLAG_LABELS,
  moderateCommunityPostSchema,
  type AdminCommunityComment,
  type AdminCommunityPost,
  type AdminCommunityQuery,
  type CommunityTopic,
  type ModerateCommunityPostInput,
} from '@homecare/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../../../lib/api-client';
import { Gallery } from '../resale/ListingFacts';
import { date, Failure, field, Modal, primary, secondary } from '../support/ui';

const root = '/admin/community';
/** Bài viết và bình luận đi cùng một luồng duyệt, chỉ khác đường dẫn và cách gọi tên. */
const kinds = {
  posts: { tab: 'Bài viết', name: 'bài viết', short: 'bài' },
  comments: { tab: 'Bình luận', name: 'bình luận', short: 'bình luận' },
} as const;
type Kind = keyof typeof kinds;
const filters = {
  PENDING: 'Chờ duyệt',
  REPORTED: 'Có báo cáo',
  HIDDEN: 'Đã ẩn',
  ALL: 'Tất cả',
} as const;
const topics: Record<CommunityTopic, string> = {
  TIP: 'Cẩm nang',
  HOME_TOUR: 'Khoe nhà',
  DAILY: 'Chuyện nhà',
  QUESTION: 'Hỏi đáp',
  BEFORE_AFTER: 'Trước và sau',
};
const states = { VISIBLE: 'Đang hiển thị', PENDING: 'Chờ duyệt', HIDDEN: 'Đã ẩn' } as const;
type Reviewed = Pick<
  AdminCommunityPost,
  'id' | 'moderation' | 'hiddenReason' | 'flags' | 'openReports'
>;
type Decision = {
  kind: Kind;
  id: string;
  hidden: boolean;
  was: Reviewed['moderation'];
  heading: string;
};

export function AdminCommunityPage() {
  const [kind, setKind] = useState<Kind>('posts');
  const [filter, setFilter] = useState<AdminCommunityQuery['filter']>('PENDING');
  const [page, setPage] = useState(1);
  const [decision, setDecision] = useState<Decision>();
  const search = `?filter=${filter}&page=${page}`;
  const posts = useQuery({
    queryKey: [root, 'posts', filter, page],
    queryFn: async () => adminCommunityPageSchema.parse(await api(`${root}/posts${search}`)),
    enabled: kind === 'posts',
  });
  const comments = useQuery({
    queryKey: [root, 'comments', filter, page],
    queryFn: async () =>
      adminCommunityCommentPageSchema.parse(await api(`${root}/comments${search}`)),
    enabled: kind === 'comments',
  });
  const list = kind === 'posts' ? posts : comments;
  const { name } = kinds[kind];

  return (
    <main className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-3">
          <h1 className="text-2xl font-bold text-slate-900">Cộng đồng</h1>
          <div role="group" aria-label="Loại nội dung" className="flex gap-2">
            {(Object.keys(kinds) as Kind[]).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                className={kind === value ? primary : secondary}
                onClick={() => {
                  setKind(value);
                  setPage(1);
                }}
              >
                {kinds[value].tab}
              </button>
            ))}
          </div>
        </div>
        <label className="space-y-1 text-sm font-semibold text-slate-700">
          <span className="block">Lọc {name}</span>
          <select
            className={field}
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value as AdminCommunityQuery['filter']);
              setPage(1);
            }}
          >
            {Object.entries(filters).map(([value, title]) => (
              <option key={value} value={value}>
                {title}
              </option>
            ))}
          </select>
        </label>
      </header>
      {list.isPending && (
        <p role="status" className="text-slate-600">
          Đang tải {name}…
        </p>
      )}
      <Failure error={list.error} retry={() => void list.refetch()} />
      {list.data?.items.length === 0 && (
        <div className="space-y-3 rounded-2xl border bg-white p-5">
          <p className="text-slate-600">
            {page > 1 ? `Trang này không còn ${name}.` : `Chưa có ${name} trong bộ lọc này.`}
          </p>
          {filter !== 'ALL' && page === 1 && (
            <button type="button" className={secondary} onClick={() => setFilter('ALL')}>
              Xem tất cả
            </button>
          )}
        </div>
      )}
      {kind === 'posts'
        ? posts.data?.items.map((post) => (
            <PostReviewCard key={post.id} post={post} decide={setDecision} />
          ))
        : comments.data?.items.map((comment) => (
            <CommentReviewCard key={comment.id} comment={comment} decide={setDecision} />
          ))}
      {list.data && (page > 1 || list.data.total > list.data.pageSize) && (
        <nav aria-label={`Các trang ${name}`} className="flex flex-wrap items-center gap-3 text-sm">
          {page > 1 && (
            <button className={secondary} type="button" onClick={() => setPage(page - 1)}>
              Trang trước
            </button>
          )}
          <span>Trang {page}</span>
          {page * list.data.pageSize < list.data.total && (
            <button className={secondary} type="button" onClick={() => setPage(page + 1)}>
              Trang sau
            </button>
          )}
        </nav>
      )}
      {decision && <ModerationDialog decision={decision} close={() => setDecision(undefined)} />}
    </main>
  );
}

function PostReviewCard({
  post,
  decide,
}: {
  post: AdminCommunityPost;
  decide: (decision: Decision) => void;
}) {
  return (
    <article className="min-w-0 space-y-3 break-words rounded-2xl border bg-white p-4 text-sm">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-950">{post.author.name}</h2>
          {post.author.isTechnician && (
            <p className="font-semibold text-sky-800">Kỹ thuật viên HomeCare</p>
          )}
          <p className="text-slate-600">
            {topics[post.topic]} · {date(post.createdAt)}
          </p>
        </div>
        <StateLabel state={post.moderation} />
      </header>
      {post.title && <p className="font-bold text-slate-950">{post.title}</p>}
      <p className="whitespace-pre-wrap text-slate-900">{post.body}</p>
      <p className="text-slate-600">
        {post.likeCount} lượt thích · {post.commentCount} bình luận
      </p>
      {post.photos.length > 0 && (
        <Gallery
          title="Ảnh bài viết"
          paths={post.photos.map((id) => `/community/media/${post.id}/${id}`)}
        />
      )}
      <ReviewPanel kind="posts" item={post} decide={decide} />
    </article>
  );
}

function CommentReviewCard({
  comment,
  decide,
}: {
  comment: AdminCommunityComment;
  decide: (decision: Decision) => void;
}) {
  return (
    <article className="min-w-0 space-y-3 break-words rounded-2xl border bg-white p-4 text-sm">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-950">{comment.author.name}</h2>
          <p className="text-slate-600">
            {date(comment.createdAt)} · trong bài “{comment.postExcerpt}”
          </p>
        </div>
        <StateLabel state={comment.moderation} />
      </header>
      <p className="whitespace-pre-wrap text-slate-900">{comment.body || 'Chỉ gắn món đồ'}</p>
      <ReviewPanel kind="comments" item={comment} decide={decide} />
    </article>
  );
}

function StateLabel({ state }: { state: Reviewed['moderation'] }) {
  const tone = { VISIBLE: 'text-slate-700', PENDING: 'text-amber-800', HIDDEN: 'text-rose-800' };
  return <p className={`font-semibold ${tone[state]}`}>{states[state]}</p>;
}

/** Lý do hệ thống nghi, báo cáo của người dùng và các nút quyết định: giống nhau cho bài và bình luận. */
function ReviewPanel({
  kind,
  item,
  decide,
}: {
  kind: Kind;
  item: Reviewed;
  decide: (decision: Decision) => void;
}) {
  const { short, name } = kinds[kind];
  const choose = (label: string, heading: string, hidden: boolean) => (
    <button
      key={label}
      className={secondary}
      type="button"
      onClick={() => decide({ kind, id: item.id, hidden, was: item.moderation, heading })}
    >
      {label}
    </button>
  );
  return (
    <>
      {item.flags.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-700">Bộ lọc thấy:</span>
          {item.flags.map((flag) => (
            <span
              key={flag}
              className="rounded-full bg-amber-50 px-3 py-1 font-semibold text-amber-900"
            >
              {CONTENT_FLAG_LABELS[flag]}
            </span>
          ))}
        </div>
      )}
      {/* Lý do của bộ lọc đã hiện thành nhãn ở trên nên chỉ ghi lý do của admin hoặc do báo cáo. */}
      {item.hiddenReason && (item.moderation === 'HIDDEN' || item.flags.length === 0) && (
        <p className="whitespace-pre-wrap rounded-lg bg-rose-50 p-3 text-rose-800">
          Lý do ẩn · {item.hiddenReason}
        </p>
      )}
      <section className="space-y-2 border-t pt-3">
        <h3 className="font-bold">Báo cáo đang chờ ({item.openReports.length})</h3>
        {item.openReports.length === 0 ? (
          <p className="text-slate-600">Không có báo cáo đang chờ.</p>
        ) : (
          <ul className="space-y-2">
            {item.openReports.map(({ reason, createdAt }, index) => (
              <li key={index} className="rounded-lg bg-slate-50 p-3">
                <p className="whitespace-pre-wrap">{reason}</p>
                <p className="text-xs text-slate-600">{date(createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="flex flex-wrap gap-2">
        {item.moderation === 'PENDING' && [
          choose('Duyệt', `Duyệt ${name}`, false),
          choose('Từ chối', `Từ chối ${name}`, true),
        ]}
        {item.moderation === 'HIDDEN' && choose('Hiện lại', `Hiện lại ${name}`, false)}
        {item.moderation === 'VISIBLE' && choose(`Ẩn ${short}`, `Ẩn ${name}`, true)}
        {item.moderation === 'VISIBLE' &&
          item.openReports.length > 0 &&
          choose('Bác báo cáo', 'Bác báo cáo', false)}
      </div>
    </>
  );
}

function ModerationDialog({ decision, close }: { decision: Decision; close: () => void }) {
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const submit = useMutation({
    mutationFn: (body: ModerateCommunityPostInput) =>
      api<void>(`${root}/${decision.kind}/${decision.id}/moderate`, { method: 'POST', body }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: [root] });
      close();
    },
    // Nội dung vừa được admin khác xử lý thì tải lại danh sách phía sau hộp thoại.
    onError: () => void client.invalidateQueries({ queryKey: [root] }),
  });

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submit.isPending) return;
    const parsed = moderateCommunityPostSchema.safeParse({
      hidden: decision.hidden,
      wasHidden: decision.was !== 'VISIBLE',
      wasPending: decision.was === 'PENDING',
      reason,
    });
    setInvalid(!parsed.success);
    if (parsed.success) submit.mutate(parsed.data);
  }

  return (
    <Modal title={decision.heading} close={close} busy={submit.isPending}>
      <form className="space-y-3" onSubmit={confirm}>
        <p>
          {decision.was === 'VISIBLE' && !decision.hidden
            ? 'Mọi báo cáo đang chờ của nội dung này sẽ được đóng.'
            : 'Người viết sẽ nhận thông báo kèm lý do này. Mọi báo cáo đang chờ cũng được đóng.'}
        </p>
        <label className="block space-y-1 font-semibold">
          <span>Lý do</span>
          <textarea
            className={field}
            aria-invalid={invalid}
            aria-describedby={invalid ? 'community-reason-error' : undefined}
            rows={3}
            maxLength={300}
            value={reason}
            disabled={submit.isPending}
            onChange={(event) => {
              setReason(event.target.value);
              setInvalid(false);
            }}
          />
        </label>
        {invalid && (
          <p id="community-reason-error" role="alert" className="text-rose-800">
            Nhập lý do từ 3 đến 300 ký tự.
          </p>
        )}
        <Failure error={submit.error} />
        <button className={primary} type="submit" disabled={submit.isPending}>
          {submit.isPending ? 'Đang lưu quyết định…' : submit.isError ? 'Thử lại' : 'Xác nhận'}
        </button>
      </form>
    </Modal>
  );
}
