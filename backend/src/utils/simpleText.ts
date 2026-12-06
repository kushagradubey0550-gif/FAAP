/**
 * The tiny text format used by static pages (Terms, Privacy, About, Contact). The mobile app has the
 * same rules in mobile/src/utils/simpleText.ts (keep the two in sync).
 *
 *   # Title          ## Heading          ### Subheading
 *   - list item      (or "* list item")
 *   **bold**         links and email addresses become clickable
 *   A blank line starts a new paragraph; single line breaks are kept.
 */
export type Block = { type: 'h1' | 'h2' | 'h3' | 'p'; text: string } | { type: 'list'; items: string[] };

export function parseBlocks(src: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: string[] | null = null;
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', text: para.join('\n') });
    if (list) blocks.push({ type: 'list', items: list });
    para = [];
    list = null;
  };
  for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (!line.trim()) flush();
    else if (heading) {
      flush();
      blocks.push({ type: (['h1', 'h2', 'h3'] as const)[heading[1].length - 1], text: heading[2].trim() });
    } else if (item) {
      if (para.length) flush();
      (list ??= []).push(item[1].trim());
    } else {
      if (list) flush();
      para.push(line.trim());
    }
  }
  flush();
  return blocks;
}

export type Inline = { text: string; bold?: boolean; href?: string };

const LINK = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g;

/** Splits a line into plain, bold and link pieces. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  text.split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
    if (!part) return;
    const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const body = bold ? part.slice(2, -2) : part;
    let last = 0;
    for (const m of body.matchAll(LINK)) {
      if (m.index > last) out.push({ text: body.slice(last, m.index), bold });
      const href = m[0].includes('@') && !m[0].startsWith('http') ? `mailto:${m[0]}` : m[0];
      out.push({ text: m[0], bold, href });
      last = m.index + m[0].length;
    }
    if (last < body.length) out.push({ text: body.slice(last), bold });
  });
  return out;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function inlineHtml(text: string) {
  return parseInline(text)
    .map((p) => {
      let h = esc(p.text).replace(/\n/g, '<br>');
      if (p.href) h = `<a href="${esc(p.href)}">${h}</a>`;
      return p.bold ? `<strong>${h}</strong>` : h;
    })
    .join('');
}

/** Safe HTML (everything escaped) for the public web pages. */
export function toHtml(src: string): string {
  return parseBlocks(src)
    .map((b) =>
      b.type === 'list'
        ? `<ul>${b.items.map((i) => `<li>${inlineHtml(i)}</li>`).join('')}</ul>`
        : `<${b.type}>${inlineHtml(b.text)}</${b.type}>`,
    )
    .join('\n');
}
