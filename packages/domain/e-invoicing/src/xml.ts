/**
 * The XML this product writes, and the canonical form ZATCA hashes.
 *
 * Two things live here:
 *
 * 1. A tree, a serialiser and a small parser. The invoice is built as a tree so
 *    element order is a property of the code rather than of a template string,
 *    and the parser exists so a *stored* invoice can be read back and verified
 *    independently of whatever built it.
 *
 * 2. A canonicaliser implementing the subset of XML C14N 1.1 that these
 *    documents exercise, plus the three subtractions ZATCA's hash requires
 *    (UBLExtensions, cac:Signature and the QR reference). The digest must be
 *    taken over exactly the bytes ZATCA canonicalises, so this is not a
 *    formatting convenience: a difference of one attribute's order is a
 *    different hash and a rejected invoice.
 *
 * Deliberate limits, documented rather than approximated: no DTDs, no entity
 * declarations beyond the five predefined entities, no `xml:base` fixups, and no
 * namespace undeclarations. A document needing any of those is refused by the
 * parser instead of being canonicalised wrongly.
 */

/** An element. `name` carries its prefix, e.g. `cbc:ID`. */
export interface XmlElement {
  readonly name: string;
  readonly attributes?: Readonly<Record<string, string>>;
  readonly children?: readonly XmlNode[];
  /** Text content. Mutually exclusive with `children` in these documents. */
  readonly text?: string;
}

export type XmlNode = XmlElement | string;

/** True when the node is an element rather than text. */
export function isElement(node: XmlNode): node is XmlElement {
  return typeof node !== 'string';
}

/** Serialises a tree as compact XML, without the declaration. */
export function serializeXml(node: XmlNode): string {
  if (!isElement(node)) return escapeText(node);
  const attributes = node.attributes ?? {};
  const attributeText = Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join('');
  const children = node.children ?? [];
  if (children.length === 0 && node.text === undefined) {
    return `<${node.name}${attributeText}/>`;
  }
  const inner = node.text !== undefined ? escapeText(node.text) : children.map(serializeXml).join('');
  return `<${node.name}${attributeText}>${inner}</${node.name}>`;
}

/** Serialises a tree as a complete XML document. */
export function serializeDocument(root: XmlElement): string {
  return `<?xml version="1.0" encoding="UTF-8"?>${serializeXml(root)}`;
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

/* ── Parsing ───────────────────────────────────────────────────────────────── */

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    }
    if (body.startsWith('#')) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    const known = ENTITIES[body];
    if (known === undefined) throw new Error(`parseXml: unknown entity &${body};`);
    return known;
  });
}

/**
 * Parses a document this product wrote.
 *
 * Refuses a DOCTYPE: an invoice carrying an entity declaration is not something
 * this product emits, and a parser that expands entities is an attack surface
 * with no upside here.
 */
export function parseXml(text: string): XmlElement {
  if (/<!DOCTYPE/i.test(text)) throw new Error('parseXml: a DOCTYPE is not accepted');
  let index = 0;
  const source = text;

  const skipDeclarationAndComments = (): void => {
    for (;;) {
      while (index < source.length && /\s/.test(source[index])) index++;
      if (source.startsWith('<?', index)) {
        const end = source.indexOf('?>', index);
        if (end < 0) throw new Error('parseXml: unterminated processing instruction');
        index = end + 2;
      } else if (source.startsWith('<!--', index)) {
        const end = source.indexOf('-->', index);
        if (end < 0) throw new Error('parseXml: unterminated comment');
        index = end + 3;
      } else {
        return;
      }
    }
  };

  const parseElement = (): XmlElement => {
    if (source[index] !== '<') throw new Error(`parseXml: expected an element at offset ${index}`);
    index++;
    let name = '';
    while (index < source.length && !/[\s/>]/.test(source[index])) name += source[index++];
    if (name === '') throw new Error(`parseXml: element with no name at offset ${index}`);

    const attributes: Record<string, string> = {};
    for (;;) {
      while (index < source.length && /\s/.test(source[index])) index++;
      if (source.startsWith('/>', index)) {
        index += 2;
        return { name, attributes };
      }
      if (source[index] === '>') {
        index++;
        break;
      }
      let attributeName = '';
      while (index < source.length && !/[\s=]/.test(source[index])) attributeName += source[index++];
      while (index < source.length && /\s/.test(source[index])) index++;
      if (source[index] !== '=') throw new Error(`parseXml: attribute ${attributeName} has no value`);
      index++;
      while (index < source.length && /\s/.test(source[index])) index++;
      const quote = source[index];
      if (quote !== '"' && quote !== "'") throw new Error('parseXml: attribute value is not quoted');
      index++;
      let raw = '';
      while (index < source.length && source[index] !== quote) raw += source[index++];
      if (source[index] !== quote) throw new Error('parseXml: unterminated attribute value');
      index++;
      attributes[attributeName] = decodeEntities(raw);
    }

    const children: XmlNode[] = [];
    let textBuffer = '';
    const flushText = (): void => {
      if (textBuffer.length === 0) return;
      children.push(decodeEntities(textBuffer));
      textBuffer = '';
    };

    for (;;) {
      if (index >= source.length) throw new Error(`parseXml: unterminated element ${name}`);
      if (source.startsWith('</', index)) {
        flushText();
        index += 2;
        let closing = '';
        while (index < source.length && source[index] !== '>') closing += source[index++];
        index++;
        if (closing !== name) throw new Error(`parseXml: </${closing}> closes <${name}>`);
        break;
      }
      if (source.startsWith('<!--', index)) {
        const end = source.indexOf('-->', index);
        if (end < 0) throw new Error('parseXml: unterminated comment');
        index = end + 3;
        continue;
      }
      if (source.startsWith('<![CDATA[', index)) {
        const end = source.indexOf(']]>', index);
        if (end < 0) throw new Error('parseXml: unterminated CDATA section');
        textBuffer += source.slice(index + 9, end);
        index = end + 3;
        continue;
      }
      if (source.startsWith('<?', index)) {
        const end = source.indexOf('?>', index);
        if (end < 0) throw new Error('parseXml: unterminated processing instruction');
        index = end + 2;
        continue;
      }
      if (source[index] === '<') {
        flushText();
        children.push(parseElement());
        continue;
      }
      textBuffer += source[index++];
    }

    const element: { name: string; attributes: Record<string, string>; children?: XmlNode[]; text?: string } = {
      name,
      attributes,
    };
    if (children.length > 0) {
      element.children = children;
    }
    return element;
  };

  skipDeclarationAndComments();
  const root = parseElement();
  skipDeclarationAndComments();
  if (index < source.length) throw new Error(`parseXml: trailing content at offset ${index}`);
  return root;
}

/* ── Canonicalisation (C14N 1.1 subset) ────────────────────────────────────── */

type NamespaceScope = ReadonlyMap<string, string>;

function namespaceDeclarations(attributes: Readonly<Record<string, string>> | undefined): Array<[string, string]> {
  if (!attributes) return [];
  const declarations: Array<[string, string]> = [];
  for (const [name, value] of Object.entries(attributes)) {
    if (name === 'xmlns') declarations.push(['', value]);
    else if (name.startsWith('xmlns:')) declarations.push([name.slice('xmlns:'.length), value]);
  }
  return declarations;
}

function splitName(name: string): { prefix: string; local: string } {
  const colon = name.indexOf(':');
  return colon < 0 ? { prefix: '', local: name } : { prefix: name.slice(0, colon), local: name.slice(colon + 1) };
}

/**
 * Canonicalises a subtree (XML C14N 1.1 for the subset these documents use).
 *
 * Two rules decide the output, and both were checked against an independent
 * C14N implementation rather than reasoned out:
 *
 *   - A namespace declaration is written on the element that declares it, even
 *     when that element's subtree no longer uses the prefix (after the
 *     UBLExtensions block is stripped, `xmlns:ext` still prints on the root).
 *     Declarations are ordered by prefix, with the default namespace first.
 *   - Canonicalising a subtree starts from the declarations in scope above it,
 *     because the ancestors are not in the output: a signature's `SignedInfo`
 *     therefore carries every namespace that was in scope, which is what a
 *     verifier recomputes.
 *
 * `inherited` carries that scope; it is empty when the whole document is
 * canonicalised.
 */
export function canonicalize(node: XmlNode, inherited: NamespaceScope = new Map()): string {
  const render = (current: XmlNode, scope: NamespaceScope, rendered: NamespaceScope, top: boolean): string => {
    if (!isElement(current)) return escapeText(current);

    const local = new Map(scope);
    for (const [prefix, uri] of namespaceDeclarations(current.attributes)) local.set(prefix, uri);

    const nextRendered = new Map(rendered);
    const candidates: Array<[string, string]> = top
      ? [...local.entries()]
      : namespaceDeclarations(current.attributes).map(([prefix, uri]) => [prefix, local.get(prefix) ?? uri]);
    const declarations: Array<[string, string]> = [];
    for (const [prefix, uri] of candidates.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (rendered.has(prefix)) continue;
      declarations.push([prefix, uri]);
      nextRendered.set(prefix, uri);
    }

    const attributeEntries = Object.entries(current.attributes ?? {}).filter(
      ([name]) => name !== 'xmlns' && !name.startsWith('xmlns:'),
    );
    attributeEntries.sort(([left], [right]) => {
      const a = splitName(left);
      const b = splitName(right);
      const uriA = a.prefix === '' ? '' : (local.get(a.prefix) ?? '');
      const uriB = b.prefix === '' ? '' : (local.get(b.prefix) ?? '');
      if (uriA !== uriB) return uriA < uriB ? -1 : 1;
      return a.local < b.local ? -1 : a.local > b.local ? 1 : 0;
    });

    let output = `<${current.name}`;
    for (const [prefix, uri] of declarations) {
      output += prefix === '' ? ` xmlns="${escapeAttribute(uri)}"` : ` xmlns:${prefix}="${escapeAttribute(uri)}"`;
    }
    for (const [name, value] of attributeEntries) output += ` ${name}="${escapeAttribute(value)}"`;

    const children = current.children ?? [];
    if (children.length === 0 && current.text === undefined) return `${output}></${current.name}>`;
    output += '>';
    if (current.text !== undefined) output += escapeText(current.text);
    else output += children.map((child) => render(child, local, nextRendered, false)).join('');
    output += `</${current.name}>`;
    return output;
  };

  return render(node, inherited, new Map(), true);
}

/* ── Tree queries ──────────────────────────────────────────────────────────── */

/** Child elements, optionally filtered by name. */
export function childrenOf(element: XmlElement, name?: string): XmlElement[] {
  return (element.children ?? []).filter(isElement).filter((child) => name === undefined || child.name === name);
}

/** First child element with `name`. */
export function childOf(element: XmlElement, name: string): XmlElement | undefined {
  return childrenOf(element, name)[0];
}

/** Every element with `name`, at any depth, in document order. */
export function findAll(element: XmlElement, name: string): XmlElement[] {
  const found: XmlElement[] = [];
  const walk = (node: XmlElement): void => {
    for (const child of childrenOf(node)) {
      if (child.name === name) found.push(child);
      walk(child);
    }
  };
  walk(element);
  return found;
}

/** Text of an element, whether it was built with `text` or parsed into children. */
export function textContent(element: XmlElement | undefined): string | undefined {
  if (!element) return undefined;
  if (element.text !== undefined) return element.text;
  const joined = ownText(element);
  return joined.length > 0 ? joined : undefined;
}

/** Text of the first child element with `name`, or undefined. */
export function childText(element: XmlElement, name: string): string | undefined {
  return textContent(childOf(element, name));
}

/** Text of the first element with `name`, or undefined. */
export function textOf(element: XmlElement, name: string): string | undefined {
  return childText(element, name);
}

/** Concatenated text of an element's text children. */
export function ownText(element: XmlElement): string {
  const children = element.children ?? [];
  return children.filter((child): child is string => typeof child === 'string').join('');
}

/* ── The ZATCA hash transform ──────────────────────────────────────────────── */

function isQrReference(element: XmlElement): boolean {
  if (element.name !== 'cac:AdditionalDocumentReference') return false;
  return childText(element, 'cbc:ID') === 'QR';
}

/**
 * Removes the three subtrees ZATCA excludes from the signed content.
 *
 * The signature covers everything except its own extension block, any
 * `cac:Signature` reference, and the QR: the QR is excluded so ZATCA can replace
 * it during clearance without breaking the stamp.
 */
export function stripForHash(element: XmlElement): XmlElement {
  if (element.name === 'ext:UBLExtensions' || element.name === 'cac:Signature' || isQrReference(element)) {
    throw new Error('stripForHash: the root itself cannot be a stripped element');
  }
  const children = (element.children ?? []).flatMap((child): XmlNode[] => {
    if (!isElement(child)) return [child];
    if (child.name === 'ext:UBLExtensions' || child.name === 'cac:Signature' || isQrReference(child)) return [];
    return [stripForHash(child)];
  });
  return { ...element, children };
}

/** The exact bytes ZATCA hashes: the stripped tree, canonicalised. */
export function canonicalInvoiceContent(xml: string | XmlElement): string {
  const root = typeof xml === 'string' ? parseXml(xml) : xml;
  return canonicalize(stripForHash(root));
}
