/** Layer domain (HC-45): hides contact details in chat messages. Pure functions. */
import {
  findPhoneSpans,
  normalizeContactText,
  replaceMergedSpans,
} from '../../../common/text/phone-spans';

export type ChatMaskKind = 'PHONE' | 'LINK';

export const PHONE_PLACEHOLDER = '[đã ẩn số điện thoại]';
export const LINK_PLACEHOLDER = '[đã ẩn liên kết]';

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

/**
 * Replaces phone numbers and links to social networks / messengers, so the two sides cannot move
 * the job off the platform (TEC-3). Known gaps: the letter O for zero, digit words without
 * accents or in English, a number split over several messages.
 */
export function maskContactInfo(input: string): { text: string; kinds: ChatMaskKind[] } {
  const kinds = new Set<ChatMaskKind>();
  let text = normalizeContactText(input);
  // TEC-3: số trong đường dẫn thuộc liên kết, chỉ ghi nhận LINK.
  text = text.replace(LINK, () => {
    kinds.add('LINK');
    return LINK_PLACEHOLDER;
  });
  const spans = findPhoneSpans(text, 'chat');
  if (spans.length) kinds.add('PHONE');
  return { text: replaceMergedSpans(text, spans, PHONE_PLACEHOLDER), kinds: [...kinds] };
}
