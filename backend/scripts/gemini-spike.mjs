/* eslint-disable no-console -- a command line script, its output is the report */
/**
 * Bước 0 của HC-53 (spike chạy tay, chạy lại khi đổi model hoặc nhà cung cấp): kiểm tra Gemini thật làm gì trước khi tin vào adapter.
 * Chạy trong thư mục backend/, khóa đặt trong backend/.env (AI_API_KEY=...), không dán khóa vào chat hay commit:
 *
 *   node --env-file=.env scripts/gemini-spike.mjs
 *
 * Chỉ vài lần gọi API: liệt kê model của khóa và một lần embedding. Không dùng dữ liệu giả. Chỉ dùng `fetch` có sẵn của Node 22,
 * không cần cài gì. Script không in khóa. Ghi các dòng PASS/FAIL vào mục 11 của docs/specs/assistant.md.
 */
const KEY = process.env.AI_API_KEY;
const MODEL = process.env.AI_MODEL || 'gemini-3.5-flash-lite';
const EMBEDDING_MODEL = process.env.AI_EMBEDDING_MODEL || 'gemini-embedding-001';
const BASE = process.env.AI_BASE_URL || 'https://generativelanguage.googleapis.com';
const PAUSE_MS = Number(process.env.SPIKE_PAUSE_MS ?? 1500);

if (!KEY) {
  console.error('Thiếu AI_API_KEY. Thêm AI_API_KEY=... vào backend/.env rồi chạy lại.');
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = [];
function check(name, ok, detail = '') {
  report.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n      ${detail}` : ''}`);
}

async function api(path, { method = 'POST', body } = {}) {
  const response = await fetch(`${BASE}/v1beta/${path}`, {
    method,
    headers: { 'x-goog-api-key': KEY, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(40_000),
  }).catch((err) => ({ networkError: err }));
  if (response.networkError)
    return {
      status: 0,
      json: { error: { message: `không gọi được API: ${response.networkError.message}` } },
    };
  const json = await response.json().catch(() => ({}));
  return { status: response.status, json };
}
const errorText = ({ status, json }) =>
  `HTTP ${status}: ${json?.error?.message ?? 'không có nội dung lỗi'}`;

// ---------------------------------------------------------------------------------------------------------------------
// 1. Model có trong danh sách của khóa này không
// ---------------------------------------------------------------------------------------------------------------------
async function checkModels() {
  const names = [];
  let pageToken = '';
  for (let page = 0; page < 10; page += 1) {
    const res = await api(
      `models?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
      { method: 'GET' },
    );
    if (res.status !== 200)
      return check('Liệt kê model (khóa có hợp lệ không)', false, errorText(res));
    for (const m of res.json.models ?? []) {
      if ((m.supportedGenerationMethods ?? []).includes('generateContent'))
        names.push(m.name.replace(/^models\//, ''));
    }
    pageToken = res.json.nextPageToken ?? '';
    if (!pageToken) break;
  }
  const gemini = names
    .filter(
      (n) =>
        n.startsWith('gemini-') &&
        !/(tts|image|live|audio|robotics|computer|transcribe|omni)/.test(n),
    )
    .sort();
  check(
    `AI_MODEL "${MODEL}" có trong danh sách của khóa`,
    names.includes(MODEL),
    `Model văn bản khóa này thấy: ${gemini.join(', ')}`,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. Embedding (cho HC-95)
// ---------------------------------------------------------------------------------------------------------------------
async function checkEmbedding() {
  await sleep(PAUSE_MS);
  const res = await api(`models/${EMBEDDING_MODEL}:embedContent`, {
    body: {
      content: { parts: [{ text: 'Khách được hủy lịch miễn phí trước giờ hẹn ít nhất 2 giờ.' }] },
      taskType: 'RETRIEVAL_DOCUMENT',
      outputDimensionality: 768,
    },
  });
  const size = res.json.embedding?.values?.length;
  check(
    `embedContent "${EMBEDDING_MODEL}" (768 chiều, tiếng Việt)`,
    res.status === 200 && size === 768,
    res.status === 200 ? `số chiều nhận được: ${size}` : errorText(res),
  );
}

console.log(`Gemini spike: model=${MODEL}, embedding=${EMBEDDING_MODEL}\n`);
await checkModels();
await checkEmbedding();
const failed = report.filter((r) => !r.ok);
console.log(
  `\n${report.length - failed.length}/${report.length} mục PASS${failed.length ? `; cần xem: ${failed.map((f) => f.name).join(' | ')}` : ''}`,
);
process.exit(failed.length ? 1 : 0);
