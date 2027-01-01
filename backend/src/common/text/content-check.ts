/**
 * Bộ lọc nội dung tự động (docs/specs/community.md mục 5): luật thuần, không đọc database, dùng chung cho bài viết,
 * bình luận, tên hiển thị và món đăng bán. Trả về ba mức:
 *   ALLOW  đăng ngay · REVIEW  giữ lại chờ admin · BLOCK  từ chối, người viết sửa rồi gửi lại.
 * Chỉ chặn hẳn cụm từ gần như không có nghĩa tốt; từ còn tùy ngữ cảnh thì để người thật quyết định.
 */
import { CONTENT_FLAG_LABELS, type ContentFlag } from '@homecare/shared';
import { AppException } from '../http/app.exception';
import { normalizeContactText } from './phone-spans';

export type ContentCheck = { verdict: 'ALLOW' | 'REVIEW' | 'BLOCK'; flags: ContentFlag[] };

/**
 * Giữ nguyên dấu tiếng Việt khi so: "lớn", "buổi", "các" là từ bình thường, bỏ dấu là chặn nhầm. Các từ dễ nhầm trong
 * chuyện nhà cửa cố ý không có ở đây: "gỗ óc chó", "súng bắn keo", "đồ chó mèo".
 */
const BLOCKED: Partial<Record<ContentFlag, string[]>> = {
  PROFANITY: [
    ...['địt', 'địt mẹ', 'lồn', 'cặc', 'buồi', 'đụ má', 'đụ mẹ', 'đĩ mẹ', 'con đĩ', 'đồ đĩ'],
    ...['tổ cha', 'mả cha', 'mả mẹ', 'tiên sư nhà', 'tiên sư bố', 'tiên sư cha', 'tổ sư nhà'],
    ...['súc sinh', 'đồ súc vật', 'óc lợn', 'thằng chó', 'con chó này', 'mẹ kiếp'],
  ],
  ADULT: ['phim sex', 'clip sex', 'chat sex', 'gái gọi', 'kích dục'],
  GAMBLING: ['nổ hũ', 'tài xỉu', 'kèo nhà cái', 'lô đề online', 'đánh bạc online', 'casino online'],
  SCAM: ['bốc bát họ', 'vay nóng', 'việc nhẹ lương cao'],
  // Lead chốt 30/12: không nhắc nền tảng khác, để người mua và người bán ở lại trong app.
  PLATFORM: [
    ...['shopee', 'shoppee', 'sopee', 'lazada', 'tiki', 'sendo', 'chợ tốt', 'chotot', 'temu'],
    ...['taobao', 'alibaba', 'amazon', 'ebay', 'điện máy xanh', 'nguyễn kim', 'bách hóa xanh'],
    ...['btaskee', 'jupviec', 'facebook', 'fb', 'phở bò', 'messenger', 'zalo', 'da lô', 'gia lô'],
    ...['tiktok', 'tik tok', 'tóp tóp', 'instagram', 'telegram', 'viber', 'whatsapp', 'youtube'],
    ...['wechat'],
  ],
};
const SUSPECT: Partial<Record<ContentFlag, string[]>> = {
  PROFANITY: [
    ...[
      'chó đẻ',
      'vcl',
      'vkl',
      'đm',
      'đcm',
      'dcm',
      'clgt',
      'đéo',
      'mẹ nó',
      'bỏ mẹ',
      'bố láo',
      'láo toét',
    ],
    ...['làm ăn láo', 'làm láo', 'láo lếu', 'nói láo', 'mất dạy', 'vô học', 'khốn nạn', 'ngu như'],
    ...['đồ ngu', 'đồ khốn', 'đồ điên', 'đồ rác rưởi', 'não phẳng', 'vô liêm sỉ', 'súc vật'],
    ...['câm mồm', 'câm họng', 'cút đi', 'cút xéo', 'ăn cướp', 'bịp bợm', 'mặt dày', 'mặt lồn'],
  ],
  ADULT: ['mại dâm', 'khỏa thân', 'khoả thân', 'đồi trụy'],
  GAMBLING: ['cá độ', 'cá cược', 'lô đề', 'đánh bạc'],
  BANNED_GOODS: [
    ...['ma túy', 'ma tuý', 'cần sa', 'thuốc lắc', 'pháo nổ', 'súng săn', 'súng đạn'],
    ...['tiền giả', 'bằng giả', 'giấy tờ giả', 'hàng fake', 'super fake', 'hàng nhái'],
  ],
  SCAM: ['vay tín chấp', 'cho vay nhanh', 'chuyển khoản trước', 'kiếm tiền online', 'mã otp'],
  LINK: ['giao dịch ngoài app', 'giao dịch ngoài', 'mua ngoài app', 'sàn khác', 'app khác'],
};
/** Người Việt hay gõ không dấu. Chỉ so khi cả câu không có dấu, và chỉ với cụm không trùng nghĩa khác khi mất dấu. */
const BLOCKED_PLAIN = ['dit me', 'djt me', 'du ma', 'to cha', 'ma cha may', 'con di me'];
const SUSPECT_PLAIN = [
  ...['lam an lao', 'mat day', 'khon nan', 'thang cho', 'oc lon', 'do ngu', 'thang ngu'],
  ...['cam mom', 'an cuop', 'ngu nhu'],
];
/**
 * Lời xúc phạm nhắm vào người: "thằng ngu", "lũ lừa đảo", "bố mày", "cả lò nhà mày". Một mình "bố", "mẹ", "nhà" hay
 * "lông mày" là chữ bình thường nên phải đủ cả cụm.
 */
const INSULTS = new RegExp(
  [
    `${phrase('(?:thằng|con|đồ|lũ|bọn|quân|mấy thằng|mấy con)')}\\s+(?:${[
      ...['ngu', 'điên', 'khốn', 'hèn', 'mất dạy', 'vô học', 'láo', 'óc chó', 'bịp', 'lừa đảo'],
      ...['ăn hại', 'rác rưởi', 'khùng', 'dở hơi', 'ngáo', 'mọi rợ'],
    ]
      .map(phrase)
      .join('|')})`,
    `(?:${[
      'bố',
      'mẹ',
      'cha',
      'má',
      'con mẹ',
      'kệ mẹ',
      'cả lò',
      'cả họ',
      'cả nhà',
      'nhà',
      'mồm',
      'mặt',
      'ngu',
    ]
      .map(phrase)
      .join(
        '|',
      )})\\s+(?:nhà\\s+)?(?:${['mày', 'chúng mày', 'tụi mày', 'bọn mày'].map(phrase).join('|')})`,
  ].join('|'),
  'u',
);
/** Kể chuyện gặp hàng cấm thì chờ duyệt; rao bán hàng cấm thì chặn. */
const BANNED_SALE = new RegExp(
  `${phrase('(?:bán|cung cấp|nhận làm|chuyên làm)')}[^.!?\\n]{0,6}(?:${[
    ...['ma túy', 'ma tuý', 'cần sa', 'thuốc lắc', 'pháo nổ', 'súng săn', 'súng đạn'],
    ...['tiền giả', 'bằng giả', 'giấy tờ giả'],
  ]
    .map(phrase)
    .join('|')})`,
  'u',
);
const LINK =
  /https?:\/\/|www\.|(?<![\p{L}\p{N}.@-])(?:[a-z0-9][a-z0-9-]*\.)+(?:com|net|org|vn|info|xyz|top|club|shop|online|site|me|ly)(?![\p{L}\p{N}])/u;

/** Từ đứng riêng, cho phép chen dấu và kéo dài chữ để lách: "l.ồ.n", "vclllll", "nổ-hũ". */
function phrase(words: string): string {
  if (words.startsWith('(?:')) return `(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`;
  const body = words
    .split(' ')
    .map((word) => [...word.replace(/(.)\1+/gu, '$1')].map((char) => `${char}+`).join('[.*_-]?'))
    .join('[\\s.,*_-]*');
  return `(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`;
}

const compile = (table: Partial<Record<ContentFlag, string[]>>) =>
  Object.entries(table).map(
    ([flag, words]) => [flag as ContentFlag, new RegExp(words.map(phrase).join('|'), 'u')] as const,
  );
const blocked = compile(BLOCKED);
const suspect = compile(SUSPECT);
const blockedPlain = new RegExp(BLOCKED_PLAIN.map(phrase).join('|'), 'u');
const suspectPlain = new RegExp(SUSPECT_PLAIN.map(phrase).join('|'), 'u');

/** Bỏ ký tự ẩn, về chữ thường, và gộp chữ viết rời: "đ ị t" thành "địt". */
function normalize(text: string): string {
  return normalizeContactText(text)
    .normalize('NFC')
    .toLocaleLowerCase('vi')
    .replace(/(?<![\p{L}\p{N}])\p{L}(?:[ .*_-]\p{L}){2,}(?![\p{L}\p{N}])/gu, (run) =>
      run.replace(/[ .*_-]/g, ''),
    );
}

/** Một từ chiếm quá nửa bài, hoặc một ký tự gõ lặp rất dài. */
function looksLikeSpam(text: string): boolean {
  if (/([^\s.\-_=])\1{14,}/u.test(text)) return true;
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length < 12) return false;
  const seen = new Map<string, number>();
  for (const word of words) seen.set(word, (seen.get(word) ?? 0) + 1);
  return Math.max(...seen.values()) > words.length / 2;
}

/** Các câu gõ không dấu. Xét từng câu và chỉ nhìn chữ cái, để một emoji hay một câu có dấu không tắt được phép so này. */
const plainSentences = (text: string) =>
  text
    .split(/[\n!?;…]|[.,]\s/u)
    .filter((sentence) => !/(?![a-z])\p{L}/u.test(sentence))
    .join(' | ');

export function checkContent(...parts: (string | null | undefined)[]): ContentCheck {
  const text = normalize(parts.filter(Boolean).join('\n'));
  const stopped = blocked.filter(([, words]) => words.test(text)).map(([flag]) => flag);
  if (BANNED_SALE.test(text)) stopped.push('BANNED_GOODS');
  const plain = plainSentences(text);
  if (blockedPlain.test(plain) && !stopped.includes('PROFANITY')) stopped.push('PROFANITY');
  if (stopped.length) return { verdict: 'BLOCK', flags: stopped };
  const flags = new Set(suspect.filter(([, words]) => words.test(text)).map(([flag]) => flag));
  if (INSULTS.test(text) || suspectPlain.test(plain)) flags.add('PROFANITY');
  if (LINK.test(text)) flags.add('LINK');
  if (looksLikeSpam(text)) flags.add('SPAM');
  return { verdict: flags.size ? 'REVIEW' : 'ALLOW', flags: [...flags] };
}

export const flagText = (flags: readonly ContentFlag[]) =>
  flags.map((flag) => CONTENT_FLAG_LABELS[flag]).join('; ');

/** Chặn vi phạm rõ và trả các dấu hiệu còn lại. Nơi không có hàng chờ duyệt (món bán, tên hiển thị) bỏ qua kết quả. */
export function assertContentAllowed(...parts: (string | null | undefined)[]): ContentFlag[] {
  const { verdict, flags } = checkContent(...parts);
  if (verdict === 'BLOCK')
    throw new AppException(
      'CONTENT_BLOCKED',
      `Nội dung có ${flagText(flags)} nên chưa gửi được. Bạn sửa lại rồi thử nhé.`,
      422,
    );
  return flags;
}
