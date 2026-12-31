/**
 * What a part taken from a reference document may do in the new file.
 *
 * A letterhead can hold a picture fetched from a server, a program's object, or a field that
 * reads another file. In its own document its author put it there. In one made from it, whoever
 * opens the file never agreed to it, so only what draws the page stays: text, pictures the file
 * holds itself, links with an ordinary address, and fields that count pages or repeat a property.
 */
import { isElement, type Relationship, type XmlElement } from "@markforge/ooxml";
import { linkTarget } from "./links.js";

/** In the words of the notice. A set, because one letterhead often has several of each. */
export type LeftOut = Set<"pictures it loads from elsewhere" | "embedded objects and controls" | "fields that fetch or run something" | "links to unsafe addresses">;

const PICTURE = /\.(png|jpe?g|gif|bmp|tiff?|emf|wmf)$/i;

/** Which relationships each part may keep. A part that is not named keeps none. */
const MAY_REFER_TO: Readonly<Record<string, readonly string[]>> = {
  header: ["image", "hyperlink"],
  footer: ["image", "hyperlink"],
  footnotes: ["image"],
  endnotes: ["image"],
  numbering: ["image"],
  theme: ["image"],
  fontTable: ["font"],
  customXml: ["customXmlProps"],
};

/** The relationship as it may stay, or nothing. */
export function safeRelationship(part: string, kind: string, r: Relationship, left: LeftOut): Relationship | undefined {
  const allowed = MAY_REFER_TO[part]?.includes(kind) === true;
  if (kind === "hyperlink" && allowed) {
    const address = r.targetMode === "External" ? linkTarget(r.target) : { blocked: "" };
    if ("target" in address) return { ...r, target: address.target };
    left.add("links to unsafe addresses");
    return undefined;
  }
  if (allowed && r.targetMode !== "External" && (kind !== "image" || PICTURE.test(r.target))) return r;
  left.add(kind === "image" ? "pictures it loads from elsewhere" : "embedded objects and controls");
  return undefined;
}

/** Elements that hold a program's object, a control, a film, or another document. */
const ACTIVE = new Set([
  "object", "control", "OLEObject", "OLELink", "altChunk", "subDoc", "frameset", "frame", "movie", "contentPart",
  "webVideoPr", "audioFile", "videoFile", "wavAudioFile", "quickTimeFile", "audioCd", "snd",
]);
/** Old drawings can name an address in a plain attribute, with no relationship to show for it. */
const ADDRESS = new Set(["src", "href", "althref"]);

const local = (name: string): string => name.slice(name.indexOf(":") + 1);

/** Cleans a part in place. `kept` holds the relationship ids that are still there. */
export function cleanPart(root: XmlElement, kept: ReadonlySet<string>, left: LeftOut): void {
  const references = new Set<string>();
  const collect = (el: XmlElement): void => {
    for (const [name, value] of Object.entries(el.attrs)) {
      if (name.startsWith("xmlns:") && value.endsWith("/relationships")) references.add(name.slice(6));
    }
    for (const child of el.children) if (isElement(child)) collect(child);
  };
  collect(root);

  /** Returns whether the drawing this element is in has lost what it shows. */
  const clean = (el: XmlElement): boolean => {
    let broken = false;
    for (const [name, value] of Object.entries(el.attrs)) {
      const prefix = name.includes(":") ? name.slice(0, name.indexOf(":")) : "";
      if (ADDRESS.has(local(name)) && prefix !== "xmlns" && !references.has(prefix)) {
        delete el.attrs[name];
        if (value !== "" && /^(imagedata|fill|stroke)$/.test(el.local)) {
          left.add("pictures it loads from elsewhere");
          broken = true;
        }
      } else if (references.has(prefix) && !kept.has(value)) {
        delete el.attrs[name];
        broken = true;
      }
    }
    el.children = el.children.flatMap((child) => {
      if (!isElement(child)) return [child];
      if (ACTIVE.has(child.local)) {
        left.add("embedded objects and controls");
        return [];
      }
      if (!clean(child)) return [child];
      if (child.local === "hyperlink") return child.children;
      if (/^(drawing|pict|numPicBullet)$|^hlink/.test(child.local)) {
        // A picture used as a bullet has a wrapper that means nothing without it.
        broken ||= el.local === "numPicBullet";
        return [];
      }
      broken = true;
      return [child];
    });
    return broken;
  };
  clean(root);
  dropFields(root, left);
}

/** Fields that work out something about this document and touch nothing outside it. */
const FIELDS = new Set([
  "PAGE", "NUMPAGES", "SECTION", "SECTIONPAGES", "DATE", "TIME", "CREATEDATE", "SAVEDATE", "PRINTDATE", "TITLE", "SUBJECT",
  "AUTHOR", "KEYWORDS", "COMMENTS", "LASTSAVEDBY", "REVNUM", "FILENAME", "FILESIZE", "NUMWORDS", "NUMCHARS", "INFO",
  "DOCPROPERTY", "STYLEREF", "REF", "PAGEREF", "NOTEREF", "SEQ", "SYMBOL", "IF", "=", "EQ", "ADVANCE", "TOC",
]);
/** Stands for a field inside a field's code, so that one cannot spell the other's name. */
const NESTED = "\u0001";

const mayStay = (code: string): boolean => FIELDS.has(/^\s*(=|[^\s\\"]+)/.exec(code)?.[1]?.toUpperCase() ?? "");

/**
 * Takes out every field but the harmless ones, and leaves the text a removed one last showed.
 *
 * A field is spread over runs and may be split anywhere, so its code is put together first.
 */
function dropFields(root: XmlElement, left: LeftOut): void {
  interface Field {
    code: string;
    inCode: boolean;
    /** Everything that goes if the field does. */
    parts: XmlElement[];
  }
  const open: Field[] = [];
  const drop = new Set<XmlElement>();
  const discard = (field: Field): void => {
    for (const part of field.parts) drop.add(part);
    left.add("fields that fetch or run something");
  };

  const walk = (el: XmlElement): void => {
    for (const child of el.children) {
      if (!isElement(child)) continue;
      const isCode = child.local === "instrText" || child.local === "delInstrText";
      if (isCode || child.local === "fldChar" || ["t", "tab", "br", "drawing", "pict", "sym"].includes(child.local)) {
        for (const field of open) if (field.inCode) field.parts.push(child);
      }
      if (isCode) {
        const field = open.at(-1);
        if (field?.inCode) field.code += child.children.map((c) => (isElement(c) ? "" : c.text)).join("");
        else drop.add(child);
      } else if (child.local === "fldChar") {
        const type = Object.entries(child.attrs).find(([name]) => local(name) === "fldCharType")?.[1];
        // A form field's settings can name a macro to run.
        child.children = [];
        const field = open.at(-1);
        if (type === "begin") {
          if (field?.inCode) field.code += NESTED;
          open.push({ code: "", inCode: true, parts: [child] });
        } else if (!field) drop.add(child);
        else {
          if (!field.inCode) field.parts.push(child);
          field.inCode = false;
          if (type === "end") {
            open.pop();
            if (!mayStay(field.code)) discard(field);
          }
        }
      }
      walk(child);
    }
  };
  walk(root);
  for (const field of open) discard(field);

  const prune = (el: XmlElement): void => {
    el.children = el.children.flatMap((child) => {
      if (!isElement(child)) return [child];
      if (drop.has(child)) return [];
      prune(child);
      if (child.local !== "fldSimple") return [child];
      const code = Object.entries(child.attrs).find(([name]) => local(name) === "instr")?.[1] ?? "";
      if (mayStay(code)) return [child];
      left.add("fields that fetch or run something");
      return child.children;
    });
  };
  prune(root);
}

/** The settings that decide how a page is set. The rest is about the file it was, or reaches out of it. */
const SETTINGS = new Set([
  "zoom", "mirrorMargins", "alignBordersAndEdges", "bordersDoNotSurroundHeader", "bordersDoNotSurroundFooter", "gutterAtTop",
  "evenAndOddHeaders", "bookFoldPrinting", "bookFoldRevPrinting", "defaultTabStop", "autoHyphenation", "consecutiveHyphenLimit",
  "hyphenationZone", "doNotHyphenateCaps", "defaultTableStyle", "drawingGridHorizontalSpacing", "drawingGridVerticalSpacing",
  "displayHorizontalDrawingGridEvery", "displayVerticalDrawingGridEvery", "characterSpacingControl", "noLineBreaksAfter",
  "noLineBreaksBefore", "strictFirstAndLastChars", "displayBackgroundShape", "embedTrueTypeFonts", "saveSubsetFonts",
  "footnotePr", "endnotePr", "compat", "mathPr", "themeFontLang", "clrSchemeMapping", "decimalSymbol", "listSeparator",
]);

export function cleanSettings(root: XmlElement): void {
  root.children = root.children.filter((c) => isElement(c) && SETTINGS.has(c.local));
}

/** The page setup of the template's last section, in the two prefixes a document always has. */
export function cleanSection(section: XmlElement, kept: ReadonlySet<string>): void {
  const plain = (el: XmlElement): void => {
    for (const name of Object.keys(el.attrs)) {
      const isReference = name === "r:id" && /^(header|footer)Reference$/.test(el.local) && kept.has(el.attrs[name]!);
      if (!isReference && !/^w:[A-Za-z]+$/.test(name)) delete el.attrs[name];
    }
    el.children = el.children.filter((c) => {
      if (!isElement(c) || !/^w:[A-Za-z]+$/.test(c.name) || c.local === "sectPrChange" || c.local === "printerSettings") return false;
      plain(c);
      return !/^(header|footer)Reference$/.test(c.local) || c.attrs["r:id"] !== undefined;
    });
  };
  plain(section);
}
