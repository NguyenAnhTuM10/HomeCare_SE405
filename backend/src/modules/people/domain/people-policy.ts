/** Luật thuần về quan hệ và tên công khai của một người (docs/specs/market.md mục 4). */
import type { Relation } from '@homecare/shared';
import {
  findPhoneSpans,
  normalizeContactText,
  replaceMergedSpans,
} from '../../../common/text/phone-spans';

export function relationOf(self: boolean, outgoing: boolean, incoming: boolean): Relation {
  if (self) return 'SELF';
  if (outgoing) return incoming ? 'FRIENDS' : 'FOLLOWING';
  return incoming ? 'FOLLOWS_ME' : 'NONE';
}

export function publicName(input: string | undefined, full: boolean) {
  const words = (input ?? '').split(/\s+/u).filter((word) => !word.includes('@'));
  const text = normalizeContactText(words.join(' '));
  const safe = replaceMergedSpans(text, findPhoneSpans(text, 'inspection'), ' ').trim();
  if (!safe) return 'Thành viên HomeCare';
  if (full) return safe;
  const parts = safe.split(/\s+/u);
  return parts.length === 1 ? safe : `${parts.at(-1)} ${[...parts[0]][0].toLocaleUpperCase('vi')}.`;
}
