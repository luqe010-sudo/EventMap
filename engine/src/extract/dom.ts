// A small, tolerant HTML tree builder for the universal extractor. No dependencies:
// it tokenises tags, closes void and implicitly-closed elements, drops scripts/styles
// and keeps only what extraction needs (tag, attributes, children, text).
// Fetched HTML is untrusted data; nothing here evaluates it.

import { decodeEntities } from "../facts.ts";

export type El = {
  tag: string;
  attrs: Record<string, string>;
  children: Array<El | string>;
  parent: El | null;
};

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr", "param"]);
const RAW = new Set(["script", "style", "noscript", "template", "svg", "iframe", "textarea"]);
/** Opening one of the keys closes an open element listed in its value (HTML optional end tags). */
const IMPLIED_END: Record<string, string[]> = {
  li: ["li"], dt: ["dt", "dd"], dd: ["dt", "dd"], tr: ["tr", "td", "th"], td: ["td", "th"], th: ["td", "th"],
  option: ["option"], p: ["p"], thead: ["tbody", "tfoot"], tbody: ["thead", "tbody", "tfoot"], tfoot: ["thead", "tbody"]
};
const BLOCK_STOPS_P = new Set(["div", "ul", "ol", "table", "section", "article", "header", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "form", "nav", "aside", "main", "dl", "figure", "blockquote", "pre", "hr"]);

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const name = match[1].toLowerCase();
    if (name in attrs) continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

export function parseHtml(html: string): El {
  const root: El = { tag: "#root", attrs: {}, children: [], parent: null };
  let current = root;
  const source = html.length > 3_000_000 ? html.slice(0, 3_000_000) : html;
  const tagRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!doctype[^>]*>|<\/?([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  const pushText = (text: string) => { if (text && /\S/.test(text)) current.children.push(decodeEntities(text)); };
  const closeTo = (tag: string): boolean => {
    for (let node: El | null = current; node && node !== root; node = node.parent) {
      if (node.tag === tag) { current = node.parent ?? root; return true; }
    }
    return false;
  };
  while ((match = tagRe.exec(source))) {
    pushText(source.slice(last, match.index));
    last = tagRe.lastIndex;
    const name = match[1]?.toLowerCase();
    if (!name) continue;
    const closing = match[0][1] === "/";
    if (closing) { closeTo(name); continue; }
    if (RAW.has(name)) {
      // Skip the raw element's content entirely (scripts, styles, inline SVG).
      const end = source.toLowerCase().indexOf(`</${name}`, last);
      const close = end < 0 ? source.length : source.indexOf(">", end);
      last = tagRe.lastIndex = close < 0 ? source.length : close + 1;
      continue;
    }
    const implied = IMPLIED_END[name];
    if (implied && implied.includes(current.tag)) current = current.parent ?? root;
    if (current.tag === "p" && BLOCK_STOPS_P.has(name)) current = current.parent ?? root;
    const el: El = { tag: name, attrs: parseAttrs(match[2] ?? ""), children: [], parent: current };
    current.children.push(el);
    if (!VOID.has(name) && !/\/\s*$/.test(match[2] ?? "")) current = el;
  }
  pushText(source.slice(last));
  return root;
}

export function* walk(el: El): Generator<El> {
  for (const child of el.children) {
    if (typeof child === "string") continue;
    yield child;
    yield* walk(child);
  }
}

export function elements(el: El): El[] {
  return el.children.filter((child): child is El => typeof child !== "string");
}

const BLOCK_TEXT = new Set(["p", "div", "li", "br", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "dt", "dd", "section", "article", "header", "footer", "time", "span", "a", "strong", "b", "em"]);

/** Visible text with separators between blocks (so "12 grudnia" and "Koncert" never glue together). */
export function textOf(el: El | string, max = 20000): string {
  const parts: string[] = [];
  let length = 0;
  const visit = (node: El | string) => {
    if (length > max) return;
    if (typeof node === "string") { parts.push(node); length += node.length; return; }
    if (node.tag === "br") { parts.push(" \n "); return; }
    const sep = BLOCK_TEXT.has(node.tag) ? " | " : " ";
    parts.push(sep);
    for (const child of node.children) visit(child);
    parts.push(sep);
  };
  visit(el);
  return parts.join("").replace(/\s+/g, " ").replace(/(\s*\|\s*)+/g, " | ").replace(/^\s*\|\s*|\s*\|\s*$/g, "").trim().slice(0, max);
}

/** Plain text without block separators. */
export function plainText(el: El | string, max = 20000): string {
  return textOf(el, max).replace(/\s*\|\s*/g, " ").replace(/\s+/g, " ").trim();
}

/** Tag + sorted significant classes; repeated siblings share a signature. */
export function signature(el: El): string {
  const classes = (el.attrs.class ?? "").split(/\s+/).filter(name => name && !/\d{2,}|active|current|first|last|odd|even|selected|hover|clearfix/i.test(name)).sort();
  return `${el.tag}.${classes.slice(0, 4).join(".")}`;
}

export function closest(el: El, test: (node: El) => boolean): El | null {
  for (let node: El | null = el; node; node = node.parent) if (test(node)) return node;
  return null;
}

export function depth(el: El): number {
  let d = 0;
  for (let node = el.parent; node; node = node.parent) d += 1;
  return d;
}

/** Nodes that are page chrome, not content (menus, footers, cookie banners). */
export function isChrome(el: El): boolean {
  const marker = `${el.tag} ${el.attrs.class ?? ""} ${el.attrs.id ?? ""} ${el.attrs.role ?? ""}`.toLowerCase();
  return /^(nav|footer|header|aside|form)\b/.test(marker) || /\b(menu|navbar|navigation|breadcrumb|cookie|footer|sidebar|widget_recent|social|newsletter|mega-?menu)\b/.test(marker);
}

export function insideChrome(el: El): boolean {
  return Boolean(closest(el, node => node.tag !== "#root" && node.tag !== "body" && node.tag !== "html" && isChrome(node)));
}
