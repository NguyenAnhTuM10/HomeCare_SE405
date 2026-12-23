// Tiện ích thuần cho domain chat (TEC-3) và mapper phiếu công khai (§6.5).
// Mọi khoảng đều tính trên chuỗi đã chuẩn hóa để ghép được với khoảng serial.
export type Span = readonly [start: number, end: number];
type Policy = 'chat' | 'inspection';

export function normalizeContactText(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[\p{Cf}\u034F\u115F\u1160\u3164]/gu, '')
    .normalize('NFKC')
    .replace(/(\p{Nd})[\uFE00-\uFE0F\u20E3]+/gu, '$1');
}

const DIGIT_WORDS = new Map(
  Object.entries({
    không: '0',
    một: '1',
    mốt: '1',
    hai: '2',
    ba: '3',
    bốn: '4',
    tư: '4',
    năm: '5',
    lăm: '5',
    sáu: '6',
    bảy: '7',
    bẩy: '7',
    tám: '8',
    chín: '9',
  }),
);

// Người ta ngăn số bằng đủ loại dấu: "0912,345,678", "0912•345•678", "0912:345:678".
const SEPARATOR = /^[\s\p{P}\p{S}\p{M}]*$/u;
// Giờ đứng riêng như "08:30" không phải một phần của số; "09:12:34:56:78" thì có.
const CLOCK = /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?![\d:])/g;
const CHAT_PHONE = /^(?:0|84)(?:[35789]\d{8}|2\d{9})$/;
const INSPECTION_PHONE = /^(?:0|(?:00)?840?)(?:[35789]\d{8}|2\d{9})$/;
// §6.5: giữ phạm vi che rộng của phiếu cũ cho dãy thuần số, kể cả đầu số cũ.
const NUMERIC_PHONE = /^(?:0|(?:00)?840?)\d{9}$/;
const LONGEST_PHONE = 15; // 0084 + 0 + mã vùng và số cố định

// §6.5: chỉ chừa ngày đủ theo sau bởi giờ hợp lệ, vì phần giờ có thể khớp đuôi số.
const DATE_HOUR =
  /^(?:0[1-9]|[12]\d|3[01])([./-])(?:0[1-9]|1[0-2])\1(?:19|20)\d{2}\s+(?:[01]?\d|2[0-3])$/;

// Giữ nguyên từng cụm chữ số để không cắt một đoạn giữa mã dài thành số điện thoại.
export function findPhoneSpans(normalized: string, policy: Policy): Span[] {
  const inspection = policy === 'inspection';
  const tokens = [...normalized.matchAll(/\p{L}+|\d+/gu)].map((match) => {
    const [word] = match;
    const numeric = /^\d+$/.test(word);
    return {
      start: match.index,
      end: match.index + word.length,
      numeric,
      digits: numeric ? word : DIGIT_WORDS.get(word.toLowerCase()),
    };
  });
  const minutes = new Set([...normalized.matchAll(CLOCK)].map((m) => m.index + m[0].length - 2));
  const spans: Span[] = [];
  const phone = inspection ? INSPECTION_PHONE : CHAT_PHONE;
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i];
    if (!first.digits || !/^[08]/.test(first.digits)) continue;
    let digits = '';
    let numeric = true;
    let start = first.start;
    if (start > 0 && '+('.includes(normalized[start - 1])) start--;
    if (inspection && start > 0 && normalized.slice(start - 1, start + 1) === '(+') start--;
    // Mỗi lần chỉ thử tối đa 15 chữ số, không dò ngược trên chuỗi phân cách dài.
    for (let j = i; j < tokens.length; j++) {
      const token = tokens[j];
      if (!token.digits || digits.length + token.digits.length > LONGEST_PHONE) break;
      if (j > i && minutes.has(token.start)) break;
      if (j > i && !SEPARATOR.test(normalized.slice(tokens[j - 1].end, token.start))) break;
      digits += token.digits;
      numeric &&= token.numeric;
      if (!phone.test(digits) && !(inspection && numeric && NUMERIC_PHONE.test(digits))) continue;
      const end = token.end;
      if (
        inspection &&
        /^:[0-5]\d$/.test(normalized.slice(end, end + 3)) &&
        !/\d/.test(normalized.charAt(end + 3)) &&
        DATE_HOUR.test(normalized.slice(start, end))
      )
        continue;
      spans.push([start, end]);
    }
  }
  return spans;
}

// Che một lần trên chuỗi gốc để phần giao giữa serial và số không làm lộ phần còn lại.
export function replaceMergedSpans(
  text: string,
  spans: readonly Span[],
  replacement: string,
): string {
  let masked = '';
  let end = 0;
  for (const [from, to] of [...spans].sort(([a], [b]) => a - b)) {
    if (from >= end) masked += text.slice(end, from) + replacement;
    end = Math.max(end, to);
  }
  return masked + text.slice(end);
}
