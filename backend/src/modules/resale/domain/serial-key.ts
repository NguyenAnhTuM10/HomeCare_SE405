/**
 * Layer domain (module resale): khóa nhận diện một máy theo hãng và serial, docs/specs/resale.md mục 6.2.
 * Ghi vào `serial_key` để partial unique index chặn hai tin cùng máy cùng được đăng.
 */

// Bỏ mọi khoảng trắng và viết hoa để " lg " và "LG" không lách được luật chống trùng.
const normalize = (value: string) => value.replace(/\s+/g, '').toUpperCase();

export function serialKeyOf(brand: string, serial: string): string {
  // Ngăn bằng khoảng trắng vì normalize đã bỏ hết khoảng trắng: hai cặp khác nhau không thể ra cùng khóa.
  return `${normalize(brand)} ${normalize(serial)}`;
}
