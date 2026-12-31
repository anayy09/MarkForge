/**
 * A document model as one short line per block, so a test can state the whole shape it wants.
 *
 *   ul(li(p "one" ul(li(p "nested"))) li(p "two"))
 */
import type { AnyNode, MarkForgeDocument } from "@markforge/ir";

const SHORT: Record<string, string> = {
  paragraph: "p", listItem: "li", blockquote: "quote", strong: "b", emphasis: "i", underline: "u", delete: "s",
  subscript: "sub", superscript: "sup", tableRow: "tr", tableCell: "td", thematicBreak: "hr", break: "br",
};

export function outline(node: AnyNode): string {
  const kids = (node.children ?? []).map(outline).join(" ");
  const text = JSON.stringify(String(node["value"] ?? ""));
  switch (node.type) {
    case "root":
      return kids;
    case "text":
      return text;
    case "inlineCode":
      return `\`${String(node["value"])}\``;
    case "code":
      return `code${node["lang"] ? `:${String(node["lang"])}` : ""}(${text})`;
    case "math":
    case "inlineMath":
      return `${node.type === "math" ? "$$" : "$"}${String(node["value"])}$`;
    case "heading":
      return `h${String(node["resolvedLevel"])}${node["numberLabel"] ? `[${String(node["numberLabel"])}]` : ""}(${kids})`;
    case "list":
      return `${node["ordered"] ? `ol${node["start"] === 1 ? "" : String(node["start"])}` : "ul"}(${kids})`;
    case "listItem":
      return `${typeof node["checked"] === "boolean" ? (node["checked"] ? "[x]" : "[ ]") : "li"}(${kids})`;
    case "tableCell":
      return `${node["isHeader"] === true ? "th" : "td"}(${kids})`;
    case "link":
      return `a<${String(node["url"])}>(${kids})`;
    case "image":
      return `img${node["alt"] ? `<${String(node["alt"])}>` : ""}`;
    case "footnoteReference":
      return `[^${String(node["label"])}]`;
    case "footnoteDefinition":
      return `[^${String(node["label"])}]:(${kids})`;
    case "admonition":
      return `${String(node["kind"])}${node["title"] ? `<${String(node["title"])}>` : ""}(${kids})`;
    case "break":
    case "thematicBreak":
    case "pageBreak":
    case "columnBreak":
    case "tableOfContents":
      return SHORT[node.type] ?? node.type;
    case "paragraph":
      return `p(${kids})`;
    default:
      return `${SHORT[node.type] ?? node.type}(${kids})`;
  }
}

export const bodyOf = (document: MarkForgeDocument): string => outline(document.body as unknown as AnyNode);
