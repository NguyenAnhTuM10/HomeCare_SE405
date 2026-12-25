/** Domain dùng chung: chuẩn hóa hãng và model để ghép hai nguồn hàng. */
export function modelKey(brand: string, model: string | null): string | null {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9]/g, '');
  const maker = normalize(brand);
  const code = normalize(model ?? '');
  return maker && code ? `${maker}:${code}` : null;
}
