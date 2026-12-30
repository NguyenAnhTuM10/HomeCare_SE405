/**
 * Sở thích có sẵn cho bốn tài khoản mẫu, để vừa đăng nhập là thấy Chợ và bảng tin mỗi người một khác
 * (docs/specs/market.md mục 8, community.md mục 6):
 *   Khang mới nhận nhà: nội thất, trang trí · Linh: vệ sinh, máy hút bụi · Hân: đồ bếp · Tuấn: nội thất và máy cũ.
 * Đi đúng đường thật: ghi tín hiệu xem, thích, thêm giỏ và lượt thích bài. Ai đã có tín hiệu thì giữ nguyên.
 */
import { categoryOfText } from '../src/common/market/category-words';
import type {
  MarketSignalType,
  PrismaClient,
  ResaleCategory,
} from '../src/generated/prisma/client';

const HOUR = 3_600_000;
type Taste = { category: ResaleCategory; actions: MarketSignalType[] };
const tastes: Record<'khang' | 'linh' | 'han' | 'tuan', Taste[]> = {
  khang: [
    { category: 'FURNITURE', actions: ['VIEW', 'VIEW', 'CART'] },
    { category: 'DECOR', actions: ['VIEW', 'LIKE'] },
  ],
  linh: [
    { category: 'CLEANING', actions: ['VIEW', 'VIEW', 'CART'] },
    { category: 'SMALL_ELECTRIC', actions: ['VIEW', 'LIKE'] },
  ],
  han: [{ category: 'KITCHEN', actions: ['VIEW', 'VIEW', 'LIKE', 'CART'] }],
  tuan: [
    { category: 'FURNITURE', actions: ['VIEW', 'VIEW'] },
    { category: 'WASHER', actions: ['VIEW', 'LIKE'] },
  ],
};
const LIKES_PER_TASTE = 2;

export async function seedTastes(prisma: PrismaClient, ids: Record<keyof typeof tastes, string>) {
  const posts = await prisma.communityPost.findMany({
    where: { productId: null, listingId: null, deletedAt: null, hiddenAt: null },
    // Lấy bài cũ nhất để các bài mới vẫn còn là bài chưa xem khi trình bày.
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  for (const [who, list] of Object.entries(tastes) as [keyof typeof tastes, Taste[]][]) {
    const userId = ids[who];
    if (await prisma.marketSignal.count({ where: { userId } })) continue;
    for (const [t, { category, actions }] of list.entries()) {
      const products = await prisma.shopProduct.findMany({
        where: { category, status: 'ACTIVE', shop: { ownerId: { not: userId } } },
        orderBy: { id: 'asc' },
        take: actions.length,
      });
      const at = (n: number) => new Date(Date.now() - (t * 5 + n + 1) * HOUR);
      await prisma.marketSignal.createMany({
        data: products.map(({ id, priceMin }, n) => ({
          userId,
          type: actions[n],
          kind: 'PRODUCT',
          itemId: id,
          category,
          price: priceMin,
          lastAt: at(n),
        })),
        skipDuplicates: true,
      });
      const liked = posts
        .filter((post) => post.authorId !== userId)
        .filter((post) => categoryOfText(post.title, post.body) === category)
        .slice(0, LIKES_PER_TASTE);
      await prisma.communityLike.createMany({
        data: liked.map(({ id }) => ({ postId: id, userId })),
        skipDuplicates: true,
      });
      await prisma.marketSignal.createMany({
        data: liked.map(({ id }, n) => ({
          userId,
          type: 'LIKE' as const,
          kind: 'POST',
          itemId: id,
          category,
          price: 0,
          lastAt: at(n),
        })),
        skipDuplicates: true,
      });
    }
  }
}
