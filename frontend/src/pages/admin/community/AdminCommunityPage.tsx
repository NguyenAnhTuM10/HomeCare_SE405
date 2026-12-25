/** Trang quản trị Cộng đồng (docs/specs/community.md). Lọc bài, đọc báo cáo và kiểm duyệt. */
import {
  adminCommunityPageSchema,
  moderateCommunityPostSchema,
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

const path = '/admin/community/posts';
const filters = { REPORTED: 'Có báo cáo', HIDDEN: 'Đã ẩn', ALL: 'Tất cả' } as const;
const topics: Record<CommunityTopic, string> = {
  TIP: 'Cẩm nang',
  HOME_TOUR: 'Khoe nhà',
  DAILY: 'Chuyện nhà',
  QUESTION: 'Hỏi đáp',
  BEFORE_AFTER: 'Trước và sau',
};
type Decision = { id: string; hidden: boolean; wasHidden: boolean; heading: string };

export function AdminCommunityPage() {
  const [filter, setFilter] = useState<AdminCommunityQuery['filter']>('REPORTED');
  const [page, setPage] = useState(1);
  const [decision, setDecision] = useState<Decision>();
  const list = useQuery({
    queryKey: [path, filter, page],
    queryFn: async () =>
      adminCommunityPageSchema.parse(await api(`${path}?filter=${filter}&page=${page}`)),
  });

  return (
    <main className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-bold text-slate-900">Cộng đồng</h1>
        <label className="space-y-1 text-sm font-semibold text-slate-700">
          <span className="block">Lọc bài viết</span>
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
          Đang tải bài viết…
        </p>
      )}
      <Failure error={list.error} retry={() => void list.refetch()} />
      {list.data?.items.length === 0 && (
        <div className="space-y-3 rounded-2xl border bg-white p-5">
          <p className="text-slate-600">
            {page > 1 ? 'Trang này không còn bài viết.' : 'Chưa có bài viết trong bộ lọc này.'}
          </p>
          {filter !== 'ALL' && page === 1 && (
            <button type="button" className={secondary} onClick={() => setFilter('ALL')}>
              Xem tất cả
            </button>
          )}
        </div>
      )}
      {list.data?.items.map((post) => (
        <CommunityReviewCard key={post.id} post={post} decide={setDecision} />
      ))}
      {list.data && (page > 1 || list.data.total > list.data.pageSize) && (
        <nav aria-label="Các trang bài viết" className="flex flex-wrap items-center gap-3 text-sm">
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

function CommunityReviewCard({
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
        <p className={post.hidden ? 'font-semibold text-rose-800' : 'font-semibold text-slate-700'}>
          {post.hidden ? 'Đã ẩn' : 'Đang hiển thị'}
        </p>
      </header>
      {post.title && <p className="font-bold text-slate-950">{post.title}</p>}
      <p className="whitespace-pre-wrap text-slate-900">{post.body}</p>
      <p className="text-slate-600">
        {post.likeCount} lượt thích · {post.commentCount} bình luận
      </p>
      {post.hiddenReason && (
        <p className="whitespace-pre-wrap rounded-lg bg-rose-50 p-3 text-rose-800">
          Lý do ẩn · {post.hiddenReason}
        </p>
      )}
      {post.photos.length > 0 && (
        <Gallery
          title="Ảnh bài viết"
          paths={post.photos.map((id) => `/community/media/${post.id}/${id}`)}
        />
      )}
      <section className="space-y-2 border-t pt-3">
        <h3 className="font-bold">Báo cáo đang chờ ({post.openReports.length})</h3>
        {post.openReports.length === 0 ? (
          <p className="text-slate-600">Không có báo cáo đang chờ.</p>
        ) : (
          <ul className="space-y-2">
            {post.openReports.map(({ reason, createdAt }, index) => (
              <li key={index} className="rounded-lg bg-slate-50 p-3">
                <p className="whitespace-pre-wrap">{reason}</p>
                <p className="text-xs text-slate-600">{date(createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="flex flex-wrap gap-2">
        {post.hidden ? (
          <button
            className={secondary}
            type="button"
            onClick={() =>
              decide({
                id: post.id,
                hidden: false,
                wasHidden: post.hidden,
                heading: 'Hiện lại bài viết',
              })
            }
          >
            Hiện lại
          </button>
        ) : (
          <>
            <button
              className={secondary}
              type="button"
              onClick={() =>
                decide({
                  id: post.id,
                  hidden: true,
                  wasHidden: post.hidden,
                  heading: 'Ẩn bài viết',
                })
              }
            >
              Ẩn bài
            </button>
            {post.openReports.length > 0 && (
              <button
                className={secondary}
                type="button"
                onClick={() =>
                  decide({
                    id: post.id,
                    hidden: false,
                    wasHidden: post.hidden,
                    heading: 'Bác báo cáo',
                  })
                }
              >
                Bác báo cáo
              </button>
            )}
          </>
        )}
      </div>
    </article>
  );
}

function ModerationDialog({ decision, close }: { decision: Decision; close: () => void }) {
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const submit = useMutation({
    mutationFn: (body: ModerateCommunityPostInput) =>
      api<void>(`${path}/${decision.id}/moderate`, { method: 'POST', body }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: [path] });
      close();
    },
    // Bài vừa được admin khác xử lý thì tải lại danh sách phía sau hộp thoại.
    onError: () => void client.invalidateQueries({ queryKey: [path] }),
  });

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submit.isPending) return;
    const parsed = moderateCommunityPostSchema.safeParse({
      hidden: decision.hidden,
      wasHidden: decision.wasHidden,
      reason,
    });
    setInvalid(!parsed.success);
    if (parsed.success) submit.mutate(parsed.data);
  }

  return (
    <Modal title={decision.heading} close={close} busy={submit.isPending}>
      <form className="space-y-3" onSubmit={confirm}>
        <p>Mọi báo cáo đang chờ của bài này sẽ được xử lý.</p>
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
