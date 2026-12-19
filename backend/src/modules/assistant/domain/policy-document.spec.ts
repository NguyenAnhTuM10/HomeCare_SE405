import { chunkPolicyDocument } from './policy-document';

describe('chunkPolicyDocument', () => {
  const doc = [
    '# Chính sách hủy và đổi lịch',
    '',
    'Phần giới thiệu không được chỉ mục.',
    '',
    '## Hủy miễn phí',
    '',
    'Khách hủy khi chưa có kỹ thuật viên nhận việc thì không mất phí.',
    '',
    '### Lưu ý',
    'Mục con nằm trong mục cha.',
    '',
    '## Mục trống',
    '',
    '## Đổi lịch',
    'Khách đổi lịch trong màn Lịch của tôi.',
  ].join('\r\n');

  it('makes one chunk per "## " section with the document title, skipping the intro and empty sections', () => {
    const chunks = chunkPolicyDocument('huy-va-doi-lich.md', doc);

    expect(
      chunks.map(({ source, title, section, content }) => ({ source, title, section, content })),
    ).toEqual([
      {
        source: 'huy-va-doi-lich.md',
        title: 'Chính sách hủy và đổi lịch',
        section: 'Hủy miễn phí',
        content:
          'Khách hủy khi chưa có kỹ thuật viên nhận việc thì không mất phí.\n\n### Lưu ý\nMục con nằm trong mục cha.',
      },
      {
        source: 'huy-va-doi-lich.md',
        title: 'Chính sách hủy và đổi lịch',
        section: 'Đổi lịch',
        content: 'Khách đổi lịch trong màn Lịch của tôi.',
      },
    ]);
  });

  it('keeps the hash for the same text and changes it with the file or the text', () => {
    const [first] = chunkPolicyDocument('a.md', doc);
    const [same] = chunkPolicyDocument('a.md', doc.replace(/\r\n/g, '\n'));
    const [renamed] = chunkPolicyDocument('b.md', doc);
    const [edited] = chunkPolicyDocument('a.md', doc.replace('không mất phí', 'không bị tính phí'));

    expect(same.hash).toBe(first.hash);
    expect(renamed.hash).not.toBe(first.hash);
    expect(edited.hash).not.toBe(first.hash);
  });

  it('refuses a document without a "# " title', () => {
    expect(() => chunkPolicyDocument('x.md', '## Mục\nNội dung')).toThrow(/x\.md/);
  });
});
