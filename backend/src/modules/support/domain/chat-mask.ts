/** Layer domain (HC-45): hides contact details in chat messages. Pure functions. */
export type ChatMaskKind = 'PHONE' | 'LINK';

export const PHONE_PLACEHOLDER = '[đã ẩn số điện thoại]';
export const LINK_PLACEHOLDER = '[đã ẩn liên kết]';

/** Vietnamese digit words, so "không chín một hai..." is read as 0912... */
const DIGIT_WORDS: Record<string, string> = {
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
};

/** Allowed between the digits of one phone number */
const SEPARATOR = /^[\s.\-_()+]*$/;
/** Mobile (0 or 84, then 3/5/7/8/9 and 8 digits) or landline (02 and 9 digits) */
const PHONE = /^(?:0|84)(?:[35789]\d{8}|2\d{9})$/;
const LONGEST_PHONE = 12;

const DOT = String.raw`\s*\.\s*`;
/** Spaces around the dot are caught too, except for these two, to spare sentences like "t. me" */
const LINK_DOMAINS = [
  'zalo.me',
  'zaloapp.com',
  'facebook.com',
  'fb.com',
  'fb.me',
  'fb.watch',
  'messenger.com',
  'instagram.com',
  'tiktok.com',
  'telegram.me',
  'wa.me',
];
const TIGHT_LINK_DOMAINS = ['m.me', 't.me'];
const LINK = new RegExp(
  String.raw`(?<![\p{L}\d-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:` +
    [
      ...LINK_DOMAINS.map((domain) => domain.split('.').join(DOT)),
      ...TIGHT_LINK_DOMAINS.map((domain) => domain.replace('.', String.raw`\.`)),
    ].join('|') +
    String.raw`)(?![\p{L}\d-])(?:\/\S*)?`,
  'giu',
);

interface Token {
  start: number;
  end: number;
  /** The digits this token stands for; undefined for an ordinary word */
  digits?: string;
}

function tokenize(text: string): Token[] {
  return [...text.matchAll(/\p{L}+|\d+/gu)].map((match) => {
    const word = match[0];
    return {
      start: match.index,
      end: match.index + word.length,
      digits: /^\d+$/.test(word) ? word : DIGIT_WORDS[word.toLowerCase()],
    };
  });
}

/** [start, end) of every phone number, written with digits, words or a mix of both */
function findPhones(text: string): Array<[number, number]> {
  const tokens = tokenize(text);
  const spans: Array<[number, number]> = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!tokens[i].digits?.match(/^[08]/)) continue;
    let digits = '';
    for (let j = i; j < tokens.length && digits.length <= LONGEST_PHONE; j++) {
      const token = tokens[j];
      if (!token.digits) break;
      if (j > i && !SEPARATOR.test(text.slice(tokens[j - 1].end, token.start))) break;
      digits += token.digits;
      if (PHONE.test(digits)) {
        // Hide a leading "+" or "(" with the number
        const start = '+('.includes(text[tokens[i].start - 1] ?? 'x')
          ? tokens[i].start - 1
          : tokens[i].start;
        spans.push([start, token.end]);
        i = j;
        break;
      }
    }
  }
  return spans;
}

/**
 * Replaces phone numbers and links to social networks / messengers, so the two sides cannot move
 * the job off the platform (TEC-3). Known gaps: the letter O for zero, digit words without
 * accents or in English, a number split over several messages.
 */
export function maskContactInfo(input: string): { text: string; kinds: ChatMaskKind[] } {
  const kinds = new Set<ChatMaskKind>();
  // Full-width digits become ASCII; zero-width characters can no longer split a number
  let text = input.normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');

  text = text.replace(LINK, () => {
    kinds.add('LINK');
    return LINK_PLACEHOLDER;
  });
  for (const [start, end] of findPhones(text).reverse()) {
    kinds.add('PHONE');
    text = text.slice(0, start) + PHONE_PLACEHOLDER + text.slice(end);
  }
  return { text, kinds: [...kinds] };
}
