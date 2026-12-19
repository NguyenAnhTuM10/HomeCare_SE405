import { createHash } from 'node:crypto';

/** One searchable passage of docs/policies/: a `## ` section of a document */
export interface PolicyChunk {
  /** File name inside docs/policies/, e.g. `huy-va-doi-lich.md` */
  source: string;
  /** The document's `# ` title */
  title: string;
  /** The section's `## ` heading */
  section: string;
  /** The section's text, without its heading */
  content: string;
  /** Changes when the file, title, heading or text changes: tells the indexer whether anything needs embedding again */
  hash: string;
}

/**
 * Splits one policy document into chunks (HC-95). Format (docs/policies/README.md): one `# ` title, then `## `
 * sections, each short enough to answer one question on its own. Text before the first `## ` is not indexed
 * (it introduces the document); `### ` and deeper stay inside their section.
 */
export function chunkPolicyDocument(source: string, markdown: string): PolicyChunk[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const titleLine = lines.find((line) => line.startsWith('# '));
  if (!titleLine) {
    throw new Error(`${source}: thiếu tiêu đề "# " ở đầu tài liệu`);
  }
  const title = titleLine.slice(2).trim();

  const chunks: PolicyChunk[] = [];
  let section: string | null = null;
  let body: string[] = [];
  const flush = () => {
    const content = body.join('\n').trim();
    if (section && content) {
      chunks.push({
        source,
        title,
        section,
        content,
        hash: hashOf(source, title, section, content),
      });
    }
  };
  for (const line of lines) {
    if (line.startsWith('## ')) {
      flush();
      section = line.slice(3).trim();
      body = [];
    } else if (section) {
      body.push(line);
    }
  }
  flush();
  return chunks;
}

function hashOf(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}
