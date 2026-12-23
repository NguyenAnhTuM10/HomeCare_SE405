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

// Người ta ngăn số bằng đủ loại dấu ("0912,345,678", "0912•345:678"), nên mọi thứ không phải chữ hay số đều là dấu ngăn.
const SEPARATOR = /^[^\p{L}\p{N}]*$/u;
const CHAT_PHONE = /^(?:0|84)(?:[35789]\d{8}|2\d{9})$/;
const INSPECTION_PHONE = /^(?:0|(?:00)?840?)(?:[35789]\d{8}|2\d{9})$/;
// §6.5: giữ phạm vi che rộng của phiếu cũ cho dãy thuần số, kể cả đầu số cũ.
const NUMERIC_PHONE = /^(?:0|(?:00)?840?)\d{9}$/;
const LONGEST_PHONE = 15; // 0084 + 0 + mã vùng và số cố định

// Chỉ chừa đoạn mà toàn bộ là giờ ("08:30 - 17:30"). Riêng phiếu (§6.5) chừa thêm ngày đứng trước giờ.
const CLOCK = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;
const onlyTimes = (text: string) =>
  text.split(/[^\p{L}\p{N}:]+/u).every((part) => CLOCK.test(part));
const DATE_PREFIX = /^(?:0[1-9]|[12]\d|3[01])([./-])(?:0[1-9]|1[0-2])\1(?:19|20)\d{2}\s+/;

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
      if (j > i && !SEPARATOR.test(normalized.slice(tokens[j - 1].end, token.start))) break;
      digits += token.digits;
      numeric &&= token.numeric;
      if (!phone.test(digits) && !(inspection && numeric && NUMERIC_PHONE.test(digits))) continue;
      const end = token.end;
      // Khoảng có thể dừng ở phần giờ, nên xét cả phút đứng ngay sau.
      const minute = /^:\d+/.exec(normalized.slice(end, end + 4))?.[0] ?? '';
      const whole = normalized.slice(first.start, end) + minute;
      if (onlyTimes(inspection ? whole.replace(DATE_PREFIX, '') : whole)) continue;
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
