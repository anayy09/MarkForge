/**
 * Commands a document defines for itself: `\newcommand`, `\def`, `\DeclareMathOperator`.
 *
 * TeX makes a definition visible to everything after it, but each equation here is converted on
 * its own. So definitions are taken out of the text and handed to every equation as macros.
 */
import { endOfGroup, skipSpace } from "./tex-scan.js";

/** Keeps a definition small enough that repeating it cannot exhaust memory. */
const MAX_BODY = 300;

const DEFINITION = /\\(newcommand|renewcommand|providecommand|DeclareMathOperator|def|gdef)(?![a-zA-Z])(\*?)/g;

export interface Definitions {
  /** The text without the definitions that were understood. */
  tex: string;
  /** Command name, backslash included, to its body with `#1` style arguments. */
  macros: Record<string, string>;
}

export function extractDefinitions(tex: string): Definitions {
  const macros: Record<string, string> = {};
  if (!tex.includes("\\")) return { tex, macros };
  let kept = "";
  let from = 0;
  DEFINITION.lastIndex = 0;
  for (let m = DEFINITION.exec(tex); m; m = DEFINITION.exec(tex)) {
    const found = readDefinition(tex, m.index + m[0].length, m[1]!, m[2] === "*");
    if (!found) continue;
    macros[found.name] = found.body;
    kept += tex.slice(from, m.index);
    from = found.end;
    DEFINITION.lastIndex = found.end;
  }
  return { tex: kept + tex.slice(from), macros };
}

/**
 * Undefined for forms a plain body cannot express, such as an optional argument. Those stay in
 * the equation, where they still work locally.
 */
function readDefinition(tex: string, start: number, command: string, starred: boolean): { name: string; body: string; end: number } | undefined {
  let i = skipSpace(tex, start);
  const nameMatch = /^(?:\{\s*(\\(?:[a-zA-Z]+|.))\s*\}|(\\(?:[a-zA-Z]+|.)))/s.exec(tex.slice(i, i + 80));
  if (!nameMatch) return undefined;
  const name = (nameMatch[1] ?? nameMatch[2])!;
  i = skipSpace(tex, i + nameMatch[0].length);

  let argumentCount = 0;
  if (command === "def" || command === "gdef") {
    const parameters = /^(?:#\d\s*)*/.exec(tex.slice(i, i + 40))![0];
    argumentCount = parameters.split("#").length - 1;
    i += parameters.length;
  } else {
    const count = /^\[(\d)\]\s*/.exec(tex.slice(i, i + 20));
    if (count) {
      argumentCount = Number(count[1]);
      i += count[0].length;
    }
  }

  const end = endOfGroup(tex, i);
  if (end === -1) return undefined;
  const body = tex.slice(i + 1, end - 1);
  // The macro table counts arguments by looking at the body, so an unused one would not be taken.
  for (let n = 1; n <= argumentCount; n++) if (!body.includes(`#${n}`)) return undefined;
  if (body.length > MAX_BODY) return undefined;
  if (command === "DeclareMathOperator") return { name, body: `\\operatorname${starred ? "*" : ""}{${body}}`, end };
  return { name, body, end };
}

/** Every command defined anywhere in these equations. A later definition replaces an earlier one. */
export function collectMacros(texts: Iterable<string>): Record<string, string> {
  const macros: Record<string, string> = {};
  for (const tex of texts) Object.assign(macros, extractDefinitions(tex).macros);
  return macros;
}

/** True for an equation that only defines commands. TeX prints nothing for it. */
export function isOnlyDefinitions(tex: string): boolean {
  return tex.trim() !== "" && extractDefinitions(tex).tex.trim() === "";
}
