/**
 * Search Console and Bing hand out a whole meta tag; the setting keeps only its `content` value
 * (issue 526). Staff may paste either: the tag's content is taken, else the trimmed text.
 */
export function tokenFromPaste(input: string): string {
  const text = input.trim();
  const content = /content\s*=\s*["']([^"']*)["']/i.exec(text);
  return (content ? content[1]! : text).trim();
}
