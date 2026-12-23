// Tiện ích thuần cho domain chat (TEC-3) và mapper phiếu công khai (§6.5).
// Mọi khoảng đều tính trên chuỗi đã chuẩn hóa để ghép được với khoảng serial.
export type Span = readonly [start: number, end: number];
type Policy = 'chat' | 'inspection';

export function normalizeContactText(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[\p{Cf}\u034F\u115F\u1160\u3164]/gu, '')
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

const CHAT_SEPARATOR = /^[\s.\-_()+]*$/;
const INSPECTION_SEPARATOR = /^[\s\p{Pd}./()_+]*$/u;
const CHAT_PHONE = /^(?:0|84)(?:[35789]\d{8}|2\d{9})$/;
const INSPECTION_PHONE = /^(?:0|(?:00)?840?)(?:[35789]\d{8}|2\d{9})$/;
// §6.5: giữ phạm vi che rộng của phiếu cũ cho dãy thuần số, kể cả đầu số cũ.
const NUMERIC_PHONE = /^(?:0|(?:00)?840?)\d{9}$/;
const LONGEST_PHONE = 15; // 0084 + 0 + mã vùng và số cố định

interface Token {
  start: number;
  end: number;
  numeric: boolean;
  digits?: string;
}

// §6.5: ngày hợp lệ là một token riêng để không ghép vào đầu số điện thoại đứng sau.
// "09.12.1987 65" lại chính là 0912198765: chỉ còn 2–4 chữ số rồi hết thì không coi là ngày, trừ khi đó là giờ "12:30".
const INSPECTION_TOKEN =
  /(?<!\d)(?<!\d[./-])(?:0?[1-9]|[12]\d|3[01])([./-])(?:0?[1-9]|1[0-2])\1(?:19|20)\d{2}(?!\d|\1\d)(?![\s\p{Pd}./()_+]*\d(?:[\s\p{Pd}./()_+]*\d){1,3}(?![\s\p{Pd}./()_+]*\d|:\d))|\p{L}+|\d+/gu;

function tokenize(text: string, inspection: boolean): Token[] {
  return [...text.matchAll(inspection ? INSPECTION_TOKEN : /\p{L}+|\d+/gu)].map((match) => {
    const word = match[0];
    const numeric = /^\d+$/.test(word);
    return {
      start: match.index,
      end: match.index + word.length,
      numeric,
      digits: numeric ? word : DIGIT_WORDS.get(word.toLowerCase()),
    };
  });
}

// Giữ nguyên từng cụm chữ số để không cắt một đoạn giữa mã dài thành số điện thoại.
export function findPhoneSpans(normalized: string, policy: Policy): Span[] {
  const inspection = policy === 'inspection';
  const tokens = tokenize(normalized, inspection);
  const spans: Span[] = [];
  const separator = inspection ? INSPECTION_SEPARATOR : CHAT_SEPARATOR;
  const phone = inspection ? INSPECTION_PHONE : CHAT_PHONE;
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i];
    if (!first.digits || !/^[08]/.test(first.digits)) continue;
    let digits = '';
    let numeric = true;
    let last = -1;
    // Mỗi lần chỉ thử tối đa 15 chữ số, không dò ngược trên chuỗi phân cách dài.
    for (let j = i; j < tokens.length; j++) {
      const token = tokens[j];
      if (!token.digits || digits.length + token.digits.length > LONGEST_PHONE) break;
      if (j > i && !separator.test(normalized.slice(tokens[j - 1].end, token.start))) break;
      digits += token.digits;
      numeric &&= token.numeric;
      if (phone.test(digits)) {
        last = j;
        break;
      }
      // Chờ đủ số cố định hoặc dạng 840 trước khi dùng kết quả ngắn hơn.
      if (inspection && numeric && NUMERIC_PHONE.test(digits)) last = j;
    }
    if (last < 0) continue;
    let start = first.start;
    if (start > 0 && '+('.includes(normalized[start - 1])) start--;
    if (inspection && start > 0 && normalized.slice(start - 1, start + 1) === '(+') start--;
    spans.push([start, tokens[last].end]);
    i = last;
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
