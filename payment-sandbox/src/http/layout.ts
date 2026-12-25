/** Lớp hiển thị HC-19 tạo khung HTML tiếng Việt cho checkout và trang lỗi.
 * Các trang gọi cùng bộ thoát ký tự và CSS nội tuyến để chạy độc lập theo ADR-0003. */

function styleSheet(): string {
  // Cùng tông "Biển sâu" với app để người trả tiền không thấy như bị đưa sang một nơi lạ.
  return `
    :root { color-scheme: light; font-family: 'Segoe UI', system-ui, sans-serif; color: #10233f; background: #f4f9ff; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    main { width: min(100% - 2rem, 30rem); margin: clamp(1rem, 4vw, 2.5rem) auto; display: grid; gap: 1rem; }
    .top { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
    .brand { display: flex; align-items: center; gap: .6rem; font-weight: 800; font-size: 1.05rem; }
    .brand svg { width: 2.1rem; height: 2.1rem; }
    .badge { padding: .3rem .7rem; border-radius: 999px; background: #dcecfb; color: #1a5fa8; font-size: .8rem; font-weight: 700; }
    .panel { padding: clamp(1.1rem, 5vw, 1.75rem); border-radius: 1.5rem; background: #fff; box-shadow: 0 10px 30px rgb(26 95 168 / .1); }
    h1 { margin: 0 0 .5rem; font-size: 1.25rem; }
    h2 { font-size: 1.15rem; margin: 0 0 .75rem; }
    p { line-height: 1.55; margin: .6rem 0 1rem; }
    .muted, dt { color: #4c6683; }
    .amount { margin: 0; padding: 1.1rem; border-radius: 1.1rem; background: linear-gradient(120deg, #3f93d8, #b5dcfa); color: #0c2140; text-align: center; }
    .amount span { display: block; font-size: .9rem; font-weight: 600; }
    .amount strong { display: block; font-size: clamp(1.9rem, 9vw, 2.5rem); line-height: 1.25; letter-spacing: -.02em; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: .5rem 1.25rem; margin: 1.1rem 0; font-size: .95rem; }
    dd { margin: 0; text-align: right; overflow-wrap: anywhere; font-weight: 600; }
    nav { display: flex; gap: .3rem; padding: .3rem; border-radius: 1rem; background: #dcecfb; margin: 0 0 1.25rem; }
    nav a { flex: 1; min-height: 2.75rem; display: grid; place-items: center; border-radius: .8rem; color: #33506f; text-align: center; text-decoration: none; font-weight: 700; }
    nav a[aria-current] { background: #fff; color: #1a5fa8; box-shadow: 0 2px 8px rgb(26 95 168 / .14); }
    .fields { display: grid; gap: .8rem; margin: 1rem 0; }
    label { display: grid; gap: .35rem; font-weight: 700; }
    input, select, button { font: inherit; min-height: 3rem; border-radius: .9rem; padding: .6rem .9rem; }
    input, select { width: 100%; color: inherit; background: #fff; border: 1.5px solid #bcd3e8; }
    :focus-visible { outline: 3px solid #3f93d8; outline-offset: 2px; }
    .actions { display: grid; gap: .6rem; margin-top: 1rem; }
    button { width: 100%; border: 0; border-radius: 999px; background: #1a5fa8; color: #fff; font-weight: 750; cursor: pointer; }
    button.secondary { background: #eef5fc; color: #1a5fa8; }
    button.plain { background: none; color: #4c6683; }
    button:hover { filter: brightness(.95); }
    .qr { display: block; width: min(100%, 15rem); margin: 0 auto .75rem; padding: .75rem; border: 1.5px solid #dcecfb; border-radius: 1.25rem; background: #fff; }
    .notice { margin: .75rem 0; padding: .85rem 1rem; border-radius: 1rem; background: #eef5fc; font-size: .95rem; }
    .center { text-align: center; }
    .foot { margin: 0; text-align: center; font-size: .85rem; color: #4c6683; }
    details { margin-top: 1rem; border-top: 1px solid #dcecfb; padding-top: .75rem; }
    summary { min-height: 2.75rem; display: flex; align-items: center; color: #4c6683; font-weight: 600; cursor: pointer; }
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

const houseMark = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M4 19 20 6l16 13H4Z" fill="#2f86cf"/><rect x="8" y="18" width="24" height="17" rx="5" fill="#dcecfb"/><circle cx="15.5" cy="25" r="1.6" fill="#10233f"/><circle cx="24.5" cy="25" r="1.6" fill="#10233f"/><path d="M16.5 28.5q3.5 3 7 0" fill="none" stroke="#10233f" stroke-width="1.6" stroke-linecap="round"/></svg>`;

export function layout(title: string, content: string): string {
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · HomeCare</title>
  <style>${styleSheet()}</style>
</head>
<body><main>
  <header class="top"><div class="brand">${houseMark}HomeCare Pay</div><span class="badge">Môi trường thử</span></header>
  <article class="panel">
  <h1>${escapeHtml(title)}</h1>
  ${content}
  </article>
  <p class="foot">Cổng thử của nhóm HomeCare, không trừ tiền thật.</p>
</main></body>
</html>`;
}
