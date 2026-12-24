/**
 * Làm sạch ảnh người dùng tải lên trước khi lưu, dùng chung cho đồ cũ và cộng đồng.
 * Giải mã rồi xuất lại JPEG nên metadata riêng tư (tọa độ GPS, máy chụp) và nội dung lạ trong file bị bỏ.
 * Trả null khi file không phải ảnh hợp lệ; module gọi tự ném mã lỗi của mình.
 */
import sharp from 'sharp';

/** Chặn ảnh "bom" nhỏ về dung lượng nhưng rất lớn khi giải mã. App đã thu ảnh về cạnh dài 1600. */
const MAX_PIXELS = 4_000_000;

export async function sanitizeJpeg(
  bytes: Buffer | undefined,
  maxBytes: number,
): Promise<Buffer | null> {
  if (!bytes?.length || bytes.length > maxBytes) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'warning' });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) return null;
    return await image
      .rotate()
      .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
      .jpeg()
      .toBuffer();
  } catch {
    return null;
  }
}
