// Tầng ghi của chủ shop: hồ sơ mở shop, gian hàng, ảnh, sản phẩm, phân loại, tồn kho.
// Đường dẫn gom ở đây để khớp với module shop của server.
import {
  myShopProductListSchema,
  myShopProductSchema,
  myShopSchema,
  shopPhotoUploadSchema,
  type AddShopVariantInput,
  type CreateShopApplicationInput,
  type CreateShopProductInput,
  type UpdateShopInput,
  type UpdateShopProductInput,
  type UpdateShopVariantInput,
} from '@homecare/shared';

import { photoForm } from '@/features/technician/reports/report';
import { api } from '@/lib/api-client';

const product = (id: string) => '/shops/my/products/' + encodeURIComponent(id);
const variant = (productId: string, id: string) =>
  `${product(productId)}/variants/${encodeURIComponent(id)}`;

export async function getMyShop() {
  return myShopSchema.parse(await api('/shops/my'));
}
export async function applyShop(body: CreateShopApplicationInput) {
  await api('/shops/applications', { method: 'POST', body });
}
export async function updateShop(body: UpdateShopInput) {
  await api('/shops/my', { method: 'PATCH', body });
}
/** Ảnh mới chỉ có `uri` thì tải lên; ảnh cũ giữ nguyên khóa. */
export async function uploadShopPhoto(uri: string) {
  const body = await photoForm(uri, 'shop.jpg');
  return shopPhotoUploadSchema.parse(await api('/shops/photos', { method: 'POST', body })).photoKey;
}
export async function listMyProducts() {
  return myShopProductListSchema.parse(await api('/shops/my/products'));
}
export async function createProduct(body: CreateShopProductInput) {
  return myShopProductSchema.parse(await api('/shops/my/products', { method: 'POST', body }));
}
export async function updateProduct(id: string, body: UpdateShopProductInput) {
  return myShopProductSchema.parse(await api(product(id), { method: 'PATCH', body }));
}
export async function setProductStatus(id: string, status: 'ACTIVE' | 'HIDDEN') {
  await api(product(id) + '/status', { method: 'PATCH', body: { status } });
}
export async function addVariant(productId: string, body: AddShopVariantInput) {
  await api(product(productId) + '/variants', { method: 'POST', body });
}
export async function updateVariant(productId: string, id: string, body: UpdateShopVariantInput) {
  await api(variant(productId, id), { method: 'PATCH', body });
}
export async function adjustStock(productId: string, id: string, delta: number) {
  await api(variant(productId, id) + '/stock', { method: 'POST', body: { delta } });
}
