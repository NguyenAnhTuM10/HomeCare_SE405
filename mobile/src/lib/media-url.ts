/** Luật thuần ghép địa chỉ tệp media, tách riêng để test được bằng jest. */
export function joinMediaUrl(base: string, path: string): string {
  if (/^https?:\/\//.test(path)) return path;
  const root = base.replace(/\/+$/, '');
  if (path.startsWith('/api/')) return root.replace(/\/api\/v\d+$/, '') + path;
  return root + (path.startsWith('/') ? path : '/' + path);
}
