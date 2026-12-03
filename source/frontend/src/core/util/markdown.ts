import { marked } from 'marked';
import DOMPurify from 'dompurify';

export function renderMarkdown(source: string | null | undefined): string {
  if (source === null || source === undefined || source === '') {
    return '';
  }
  const html = marked.parse(source, { async: false }) as string;

  return DOMPurify.sanitize(html);
}

/** One line of markdown (bold, code, links) without the surrounding paragraph, sanitised the same way. */
export function renderInlineMarkdown(source: string): string {
  return DOMPurify.sanitize(marked.parseInline(source, { async: false }) as string);
}
