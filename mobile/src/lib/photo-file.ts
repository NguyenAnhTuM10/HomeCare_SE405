/**
 * Thu nhỏ ảnh trước khi tải lên. Dùng cho cả ảnh vừa chụp lẫn ảnh chọn từ thư viện, vì server chỉ
 * giải mã ảnh tới 4 triệu điểm: ảnh gốc của điện thoại lớn hơn nhiều nên phải thu về cạnh dài 1600.
 */
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

const MAX_SIDE = 1600;

export async function shrinkPhoto(uri: string, width: number, height: number): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > MAX_SIDE)
    context.resize(width > height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  const image = await context.renderAsync();
  return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 })).uri;
}
