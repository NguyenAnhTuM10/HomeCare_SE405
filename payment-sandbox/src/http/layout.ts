/** Lớp hiển thị HC-19 tạo khung HTML tiếng Việt cho checkout và trang lỗi.
 * Các trang gọi cùng bộ thoát ký tự và CSS nội tuyến để chạy độc lập theo ADR-0003. */

function styleSheet(): string {
  return `
    :root { color-scheme: light; font-family: system-ui, sans-serif; color: #17263b; background: #eef4f8; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    main { width: min(100% - 2rem, 36rem); margin: clamp(1rem, 5vw, 3rem) auto; }
    .panel { padding: clamp(1rem, 5vw, 2rem); border: 1px solid #d5e1e9; border-radius: 1rem; background: #fff; }
    h1 { margin: 0 0 .5rem; font-size: clamp(1.4rem, 4vw, 1.8rem); }
    h2 { font-size: 1.2rem; margin: 0 0 1rem; }
    p { line-height: 1.55; margin: .6rem 0 1rem; }
    .muted, dt { color: #425a6b; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: .5rem 1.25rem; margin: 1.25rem 0; }
    dd { margin: 0; text-align: right; overflow-wrap: anywhere; }
    .total { color: #075a59; font-weight: 700; font-size: 1.2rem; }
    nav { display: flex; gap: .4rem; border-bottom: 1px solid #d5e1e9; margin: 0 0 1.25rem; }
    nav a { flex: 1; padding: .7rem .4rem; color: #23475c; text-align: center; text-decoration: none; }
    nav a[aria-current] { border-bottom: 3px solid #0a6b67; color: #075a59; font-weight: 700; }
    .fields { display: grid; gap: .8rem; margin: 1rem 0; }
    label { display: grid; gap: .35rem; font-weight: 600; }
    input, select, button { font: inherit; min-height: 2.75rem; border-radius: .5rem; padding: .55rem .75rem; }
    input, select { width: 100%; color: inherit; background: #fff; border: 1px solid #9aafbc; }
    :focus-visible { outline: 3px solid #117f89; outline-offset: 3px; }
    .actions { display: flex; flex-wrap: wrap; gap: .55rem; align-items: center; margin-top: 1rem; }
    button { border: 1px solid #075a59; background: #075a59; color: #fff; font-weight: 650; cursor: pointer; }
    button.secondary { border-color: #a0b3bf; background: #fff; color: #23475c; }
    button:hover { filter: brightness(.92); }
    .qr { display: block; width: min(100%, 15rem); margin: 0 auto 1rem; }
    .notice { margin: .75rem 0; padding: .75rem; border-radius: .5rem; background: #f0f5f8; }
    .error { color: #9c2830; }
  `;
}

// Nội dung đơn hàng do merchant ký vẫn là văn bản, nên thoát ký tự trước khi đưa vào HTML.
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function layout(title: string, content: string): string {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · HomeCare</title>
  <style>${styleSheet()}</style>
</head>
<body><main><article class="panel">
  <h1>${escapeHtml(title)}</h1>
  ${content}
</article></main></body>
</html>`;
}
