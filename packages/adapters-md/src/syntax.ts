/**
 * The Markdown dialect MarkForge reads: GitHub's, front matter, and what people write around it.
 *
 * Maths is ours rather than `micromark-extension-math`'s because that one reads "$5 and $10" as
 * an equation, takes an unclosed `$$` as reaching the end of the file, and does not know
 * `\(...\)`, `\[...\]` or a bare `\begin{align}`, which is how assistants write equations.
 *
 * Where a piece of maths ends is decided by looking at the source text, and the tokenizer then
 * only has to consume up to that point. That keeps the rule in two plain functions.
 */
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { frontmatter } from "micromark-extension-frontmatter";
import type { AnyNode } from "@markforge/ir";

interface MdastParse {
  tree: AnyNode;
  /** Lines (from 1) holding an opening `$$`, `\[` or `\begin{...}` that nothing closes. */
  unclosedMath: number[];
}

/** Parses Markdown to mdast. Offsets are into `source`, which must not start with a BOM. */
export function parseMdast(source: string, options: { frontMatter?: boolean } = {}): MdastParse {
  const unclosed = new Set<number>();
  const useFrontMatter = options.frontMatter !== false;
  const tree = stackChecked(() => fromMarkdown(source, {
    extensions: [
      gfm({ singleTilde: false }),
      ...(useFrontMatter ? [frontmatter(["yaml", "toml"])] : []),
      dialect(source, unclosed) as unknown as ReturnType<typeof gfm>,
    ],
    mdastExtensions: [
      gfmFromMarkdown(),
      ...(useFrontMatter ? [frontmatterFromMarkdown(["yaml", "toml"])] : []),
      dialectFromMarkdown() as unknown as ReturnType<typeof frontmatterFromMarkdown>,
    ],
  }));
  refuseDeepNesting(tree as unknown as AnyNode);
  pairMarkers(tree as unknown as AnyNode, source);
  return { tree: tree as unknown as AnyNode, unclosedMath: [...unclosed].sort((a, b) => a - b) };
}

/** Far beyond any document, and well within what every step after this one can recurse into. */
const MAX_DEPTH = 200;

const tooDeep = (): Error => new Error(
  `This Markdown has quotes, lists or formatting inside each other more than ${MAX_DEPTH} levels deep, so it was not read. Check the file for a long run of ">" or "*" characters.`,
);

/** The parser itself gives up at some thousands of levels. */
function stackChecked<T>(parse: () => T): T {
  try {
    return parse();
  // degradation: rethrows
  } catch (error) {
    throw error instanceof RangeError ? tooDeep() : error;
  }
}

/** Stops with a sentence where the next step would stop with "Maximum call stack size exceeded". */
function refuseDeepNesting(tree: AnyNode): void {
  let level = [tree];
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > MAX_DEPTH) throw tooDeep();
    level = level.flatMap((n) => n.children ?? []);
  }
}

/**
 * Makes `==mark==`, `H~2~O` and `x^2^` out of the marker tokens, and text out of the rest.
 *
 * On the tree rather than in the tokenizer, because "an opener, some siblings, a closer" is one
 * short loop here and a hundred lines of event splicing there.
 */
function pairMarkers(node: AnyNode, source: string): void {
  const children = node.children;
  if (!children) return;
  for (const child of children) pairMarkers(child, source);
  if (!children.some((c) => c.type === "inlineMarker")) return;

  const out: AnyNode[] = [];
  /** Where in `out` a `==` is waiting for its partner. */
  let open = -1;
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.type !== "inlineMarker") {
      out.push(child);
      continue;
    }
    const mark = String(child["value"]);
    const position = child["position"] as { start: { offset: number }; end: { offset: number } };
    const before = source[position.start.offset - 1] ?? "";
    const after = source[position.end.offset] ?? "";
    if (mark === "==") {
      if (open !== -1 && /\S/.test(before) && !/[A-Za-z0-9]/.test(after)) {
        const [start, ...inner] = out.splice(open);
        out.push({ type: "highlight", children: textOfMarkers(inner), position: span(start!, child) } as AnyNode);
        open = -1;
        continue;
      }
      if (open === -1 && /\S/.test(after) && !/[A-Za-z0-9]/.test(before)) open = out.length;
    } else {
      // The run is short and touches what it belongs to, which "~5 to ~10" and "~/notes" do not.
      const inner = children[i + 1];
      const end = children[i + 2];
      if (
        /[\p{L}\p{N})\]}]/u.test(before) && inner?.type === "text" && /^\S{1,20}$/u.test(String(inner["value"])) &&
        end?.type === "inlineMarker" && end["value"] === mark
      ) {
        out.push({ type: mark === "~" ? "subscript" : "superscript", children: [inner], position: span(child, end) } as AnyNode);
        i += 2;
        continue;
      }
    }
    out.push(child);
  }
  node.children = textOfMarkers(out);
}

/** From the start of one node to the end of another. Linked e-mail addresses come with no position. */
function span(from: AnyNode, to: AnyNode): unknown {
  const [a, b] = [from["position"] ?? to["position"], to["position"] ?? from["position"]] as [{ start: unknown } | undefined, { end: unknown } | undefined];
  return a && b ? { start: a.start, end: b.end } : undefined;
}

/** Markers that found no partner are the characters they look like. */
function textOfMarkers(nodes: AnyNode[]): AnyNode[] {
  const out: AnyNode[] = [];
  for (const node of nodes) {
    const last = out.at(-1);
    const literal = node.type === "inlineMarker" ? ({ ...node, type: "text" } as AnyNode) : node;
    if (literal.type === "text" && last?.type === "text") {
      out[out.length - 1] = { type: "text", value: `${String(last["value"])}${String(literal["value"])}`, position: span(last, literal) } as AnyNode;
    } else out.push(literal);
  }
  return out;
}

// ------------------------------------------------------------------- where maths ends

/** Environments that are maths on their own, with no dollar signs around them. */
const MATH_ENVIRONMENT =
  /^\\begin\{((?:equation|align|alignat|gather|multline|flalign|eqnarray)\*?|aligned|gathered|split|cases|[pbvBV]?matrix)\}/;

/** Something only maths would contain, used where the delimiters are also plain escapes. */
const MATHS = /\\[a-zA-Z]+|[=^]|(?:^|[^A-Za-z])[A-Za-z]_[A-Za-z0-9{\\]|\w\s*[+*]\s*\w|\w\s+-\s+\w/;
const looksLikeMaths = (content: string): boolean =>
  // Backslashes before punctuation are Markdown's own, so `\[\^1\]` shows no sign of maths.
  !content.includes("](") && MATHS.test(content.replace(/\\[^A-Za-z\s]/g, ""));

/**
 * The end offset of a display equation that has its lines to itself, `"unclosed"` when it
 * opens and never closes, or `undefined` when this is not one.
 */
export function blockMathEnd(src: string, at: number): number | "unclosed" | undefined {
  const lineStart = src.lastIndexOf("\n", at - 1) + 1;
  const quotes = count(src.slice(lineStart, at), ">");
  const environment = MATH_ENVIRONMENT.exec(src.slice(at, at + 40));
  const open = environment ? environment[0] : src.startsWith("$$", at) ? "$$" : src.startsWith("\\[", at) ? "\\[" : undefined;
  if (open === undefined || src[at + 2] === "$" && open === "$$") return undefined;
  const close = environment ? `\\end{${environment[1]}}` : open === "$$" ? "$$" : "\\]";

  const from = at + open.length;
  let end = unescapedIndex(src, close, from);
  if (environment) {
    // The same environment nested in itself is rare but legal.
    for (let i = src.indexOf(open, from); i !== -1 && end !== -1 && i < end; i = src.indexOf(open, i + 1)) {
      end = unescapedIndex(src, close, end + close.length);
    }
  }
  const content = end === -1 ? src.slice(from) : src.slice(from, end);
  const oneLine = !content.includes("\n");
  if (end === -1 || leavesBlock(content, quotes)) {
    // `$$` with text after it on the line is prose about money or shell variables.
    const restOfLine = src.slice(from, lineEnd(src, from)).trim();
    return open !== "\\[" || restOfLine === "" ? "unclosed" : undefined;
  }
  if (src.slice(end + close.length, lineEnd(src, end)).trim() !== "") return undefined;
  if (content.replace(/[\s>]/g, "") === "") return undefined;
  if (open === "\\[" && oneLine && !looksLikeMaths(content)) return undefined;
  return end + close.length;
}

/**
 * The end offset of maths inside a sentence, or `undefined` when the character is just itself.
 *
 * For a single dollar: the next character is not a space, the one before is not a letter or
 * digit (unless the maths is a subscript, a superscript or a command), and the next dollar follows a non-space and is not followed by a digit.
 */
export function inlineMathEnd(src: string, at: number): number | undefined {
  if (src[at] === "\\") {
    const close = src[at + 1] === "(" ? "\\)" : src[at + 1] === "[" ? "\\]" : undefined;
    if (close === undefined) return undefined;
    const end = unescapedIndex(src, close, at + 2);
    if (end === -1) return undefined;
    const content = src.slice(at + 2, end);
    if (content.trim() === "" || BLANK_LINE.test(content) || content.includes(src.slice(at, at + 2))) return undefined;
    // `\(optional\)` and `\[1\]` are escaped brackets far more often than they are maths.
    const plain = close === "\\)" ? /[A-Za-z]{3,}|^\s*\d+\s*$|[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(content) : true;
    if (plain && !looksLikeMaths(content)) return undefined;
    // Two escaped brackets in different places: the text between them closes one it never opened.
    return content.includes("`") || /^[^[]*(?<!\\)\]/.test(content.replace(/\[[^[\]]*\]/g, "")) ? undefined : end + 2;
  }

  const before = src[at - 1] ?? "";
  if (before === "$" && src[at - 2] !== "\\") return undefined;
  if (src[at + 1] === "$") {
    if (src[at + 2] === "$") return undefined;
    const end = unescapedIndex(src, "$$", at + 2);
    const content = end === -1 ? "" : src.slice(at + 2, end);
    return content.trim() === "" || BLANK_LINE.test(content) ? undefined : end + 2;
  }
  // GitHub's unambiguous form, $`...`$.
  if (src[at + 1] === "`") {
    const end = src.indexOf("`$", at + 2);
    if (end > at + 2 && !/[`\n]/.test(src.slice(at + 2, end))) return end + 2;
    return undefined;
  }
  const end = unescapedIndex(src, "$", at + 1);
  if (end === -1 || end === at + 1 || src[end + 1] === "$") return undefined;
  const content = src.slice(at + 1, end);
  const after = src[end + 1] ?? "";
  // `H$_2$O` and `cm$^{-3}$` attach to a letter. A price never starts like that.
  if ((/[A-Za-z0-9]/.test(before) && !/^[\^_\\]/.test(content)) || /\s/.test(content[0]!) || /\s/.test(content.at(-1)!) || /\d/.test(after)) return undefined;
  if (BLANK_LINE.test(content) || content.includes("`") || content.includes("](")) return undefined;
  // `$HOME/$PATH`, and "$5 of the 10$": shell variables and money that happen to fit the rule.
  if (/[/:,;-]$/.test(content) && /[A-Za-z_]/.test(after)) return undefined;
  if (/^\d[\d.,]*[KMBkmb]?\s+[A-Za-z]{2,}/.test(content) && !/[\\^_=]/.test(content)) return undefined;
  return end + 1;
}

const BLANK_LINE = /\n[ \t>]*(?:\r?\n|$)/;

function unescapedIndex(src: string, needle: string, from: number): number {
  for (let i = src.indexOf(needle, from); i !== -1; i = src.indexOf(needle, i + 1)) {
    let slashes = 0;
    while (src[i - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 === 0) return i;
  }
  return -1;
}

/** Whether maths starting here would have to run out of its quote, or over a heading or fence. */
function leavesBlock(content: string, quotes: number): boolean {
  let blank = false;
  for (const line of content.split("\n").slice(1)) {
    const prefix = /^[ \t>]*/.exec(line)![0];
    const rest = line.slice(prefix.length).trim();
    if (quotes > 0 && count(prefix, ">") < quotes) return true;
    if (blank && /^(?:#{1,6}\s|```|~~~)/.test(rest)) return true;
    blank = rest === "";
  }
  return false;
}

function lineEnd(src: string, from: number): number {
  const i = src.indexOf("\n", from);
  return i === -1 ? src.length : i;
}

const count = (text: string, char: string): number => text.split(char).length - 1;

// ------------------------------------------------------------------- micromark extension

/*
 * The slice of micromark's types this file uses. `micromark-util-types` is not a dependency of
 * ours, and the published extensions take these shapes structurally.
 */
type Code = number | null;
type State = (code: Code) => State | undefined;
interface Effects {
  enter(type: string): unknown;
  exit(type: string): unknown;
  consume(code: Code): void;
  attempt(construct: unknown, ok: State, nok: State): State;
}
interface Context {
  now(): { line: number; offset: number };
  interrupt?: boolean;
  parser: { lazy: Record<number, boolean> };
}

const isEol = (code: Code): boolean => code !== null && code < -2;

/** Refuses a line that continues a paragraph lazily, so maths cannot escape its quote or list. */
const NON_LAZY = {
  partial: true,
  tokenize(this: Context, effects: Effects, ok: State, nok: State): State {
    return (code) => {
      if (code === null) return nok(code);
      effects.enter("lineEnding");
      effects.consume(code);
      effects.exit("lineEnding");
      return (next) => (this.parser.lazy[this.now().line] ? nok(next) : ok(next));
    };
  },
};

function dialect(src: string, unclosed: Set<number>): unknown {
  const blockMath = {
    name: "mathFlow",
    concrete: true,
    tokenize(this: Context, effects: Effects, ok: State, nok: State): State {
      let end = 0;
      const done: State = (code) => {
        effects.exit("mathFlow");
        return ok(code);
      };
      const line: State = (code) => {
        if (code !== null && !isEol(code) && !this.interrupt) {
          effects.consume(code);
          return line;
        }
        effects.exit("mathChunk");
        return code === null || this.interrupt || this.now().offset >= end ? done(code) : effects.attempt(NON_LAZY, nextLine, done)(code);
      };
      const nextLine: State = (code) => {
        if (isEol(code)) return effects.attempt(NON_LAZY, nextLine, done)(code);
        if (code === null) return done(code);
        effects.enter("mathChunk");
        return line(code);
      };
      return (code) => {
        const at = this.now();
        const found = blockMathEnd(src, at.offset);
        if (found === "unclosed") unclosed.add(at.line);
        if (typeof found !== "number") return nok(code);
        end = found;
        effects.enter("mathFlow");
        effects.enter("mathChunk");
        effects.consume(code);
        return line;
      };
    },
  };

  const inlineMath = {
    name: "mathText",
    tokenize(this: Context, effects: Effects, ok: State, nok: State): State {
      let end = 0;
      const inside: State = (code) => {
        if (this.now().offset >= end) {
          effects.exit("mathChunk");
          effects.exit("mathText");
          return ok(code);
        }
        // The cell or paragraph stopped before the maths did.
        if (code === null) return nok(code);
        if (!isEol(code)) {
          effects.consume(code);
          return inside;
        }
        effects.exit("mathChunk");
        effects.enter("lineEnding");
        effects.consume(code);
        effects.exit("lineEnding");
        return lineStart;
      };
      const lineStart: State = (code) => {
        if (code === null || isEol(code)) return nok(code);
        effects.enter("mathChunk");
        return inside(code);
      };
      return (code) => {
        const found = inlineMathEnd(src, this.now().offset);
        if (found === undefined) return nok(code);
        end = found;
        effects.enter("mathText");
        effects.enter("mathChunk");
        effects.consume(code);
        return inside;
      };
    },
  };

  /*
   * `==`, a lone `~` and a lone `^` are only marked here; `pairMarkers` decides which of them
   * mean something. Tokenizing them is what makes `\~` stay a tilde.
   */
  const marker = {
    name: "inlineMarker",
    tokenize(this: Context, effects: Effects, ok: State, nok: State): State {
      return (code) => {
        const at = this.now().offset;
        const char = src[at];
        const size = char === "=" ? 2 : 1;
        if (code === null || src[at - 1] === char || src[at + size] === char || (size === 2 && src[at + 1] !== char)) {
          return nok(code);
        }
        effects.enter("inlineMarker");
        effects.consume(code);
        const finish: State = (next) => {
          effects.exit("inlineMarker");
          return ok(next);
        };
        if (size === 1) return finish;
        return (next) => {
          effects.consume(next);
          return finish;
        };
      };
    },
  };

  return {
    flow: { 36: blockMath, 92: blockMath },
    text: { 36: inlineMath, 92: inlineMath, 61: marker, 94: marker, 126: marker },
  };
}

interface CompileContext {
  enter(node: AnyNode, token: unknown): void;
  exit(token: unknown): void;
  sliceSerialize(token: unknown): string;
}

function dialectFromMarkdown(): unknown {
  const enter = (make: (raw: string) => AnyNode) =>
    function (this: CompileContext, token: unknown): void {
      this.enter(make(this.sliceSerialize(token)), token);
    };
  const exit = function (this: CompileContext, token: unknown): void {
    this.exit(token);
  };
  return {
    enter: {
      mathFlow: enter((raw) => ({ type: "math", value: texOf(raw) })),
      mathText: enter((raw) => ({
        type: "inlineMath",
        value: texOf(raw).replace(/\s*\n\s*/g, " "),
        ...(/^(?:\$\$|\\\[)/.test(raw) ? { display: true } : {}),
      })),
      inlineMarker: enter((raw) => ({ type: "inlineMarker", value: raw })),
    },
    exit: { mathFlow: exit, mathText: exit, inlineMarker: exit },
  };
}

/** The TeX inside its delimiters. A bare environment is its own delimiter and stays whole. */
function texOf(raw: string): string {
  const source = raw.replace(/\r\n?/g, "\n").trim();
  if (source.startsWith("\\begin")) return source;
  const inner = /^\$`/.test(source) ? source.slice(2, -2) : /^(?:\$\$|\\\[|\\\()/.test(source) ? source.slice(2).replace(/(?:\$\$|\\\]|\\\))$/, "") : source.slice(1, -1);
  return inner.replace(/^[ \t]*\n|\n[ \t]*$/g, "").trim();
}
