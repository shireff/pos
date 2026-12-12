/**
 * Just enough XML for the parts of an `.xlsx` file this codec reads and writes.
 *
 * A general XML parser is a large dependency and a security surface (entities,
 * external references). The parts of a workbook this codec touches are a
 * constrained subset: elements, attributes and text, with no entity expansion
 * beyond the five predefined escapes. Reading it with a purpose-built scanner
 * keeps the codec dependency-free and makes it impossible for a spreadsheet to
 * ask it to resolve anything external.
 */

/** Escapes text for XML content and attribute values. */
export function escapeXml(text: string): string {
  let out = '';
  for (const character of text) {
    switch (character) {
      case '&':
        out += '&amp;';
        break;
      case '<':
        out += '&lt;';
        break;
      case '>':
        out += '&gt;';
        break;
      case '"':
        out += '&quot;';
        break;
      case "'":
        out += '&apos;';
        break;
      default: {
        const code = character.codePointAt(0) ?? 0;
        // Control characters are not legal XML 1.0; a shop pasting a stray tab
        // into a product name must not produce a file Excel refuses to open.
        out += code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d ? '' : character;
      }
    }
  }
  return out;
}

/** Undoes the five predefined XML escapes. */
export function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

export interface XmlAttributes {
  readonly [name: string]: string;
}

/** One element as the scanner sees it: name, attributes, inner markup and text. */
export interface XmlElement {
  readonly name: string;
  readonly attributes: XmlAttributes;
  readonly inner: string;
}

/** Reads the attributes of a start tag. */
function parseAttributes(source: string): XmlAttributes {
  const attributes: Record<string, string> = {};
  const pattern = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    attributes[match[1]] = unescapeXml(match[2]);
  }
  return attributes;
}

/**
 * Lists the child elements of a fragment.
 *
 * Only used on fragments already isolated from a parent, so nested elements of
 * the same name are handled by the caller passing the right fragment rather than
 * by a tree here.
 */
export function childElements(source: string, name: string): XmlElement[] {
  const elements: XmlElement[] = [];
  const openPattern = new RegExp(`<${name}(\\s[^>]*?)?(/?)>`, 'g');
  let match: RegExpExecArray | null;
  while ((match = openPattern.exec(source)) !== null) {
    if (match[2] === '/') {
      elements.push({ name, attributes: parseAttributes(match[1] ?? ''), inner: '' });
      continue;
    }
    const start = openPattern.lastIndex;
    const closeTag = `</${name}>`;
    const end = source.indexOf(closeTag, start);
    if (end < 0) break;
    elements.push({
      name,
      attributes: parseAttributes(match[1] ?? ''),
      inner: source.slice(start, end),
    });
    openPattern.lastIndex = end + closeTag.length;
  }
  return elements;
}

/** The first child element with a name, or undefined. */
export function firstChild(source: string, name: string): XmlElement | undefined {
  return childElements(source, name)[0];
}

/** Concatenated text of every `<t>` inside a fragment (rich-text runs included). */
export function textOf(source: string): string {
  const parts = childElements(source, 't').map((element) => element.inner);
  return parts.length > 0 ? parts.map(unescapeXml).join('') : unescapeXml(stripTags(source));
}

/** Removes every tag from a fragment, leaving its text. */
export function stripTags(source: string): string {
  return source.replace(/<[^>]*>/g, '');
}
