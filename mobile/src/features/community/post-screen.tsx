/** Khung đợt 1: phần C viết nội dung màn chi tiết bài và bình luận. */
import { ScreenPlaceholder } from '@/components/ScreenPlaceholder';
import type { CommunityBase } from './base';

export function CommunityPostScreen({ base, id }: { base: CommunityBase; id: string }) {
  return <ScreenPlaceholder eyebrow={base} title="Bài viết" description={id} />;
}
