/**
 * @markforge/ooxml — the shared OOXML reader.
 *
 * Its own package because ADR-0005's reader is used by three adapters (docx, xlsx,
 * pptx) and duplicating a style-cascade resolver three times guarantees three
 * subtly different cascades. Recorded as a deviation from the package
 * layout in SPEC §11, in docs/OPEN_QUESTIONS.md §7a.
 */
export {
  parseXml,
  table,
  decodeEntities,
  encodeEntities,
  isElement,
  isText,
  childElements,
  childrenNamed,
  serializeElement,
  childNamed,
  firstByPath,
  descendantsNamed,
  attr,
  val,
  boolVal,
  intVal,
  textOf,
} from "./xml.js";
export type { XmlElement, XmlNode } from "./xml.js";

export {
  OpcPackage,
  Part,
  RelType,
  describeUnreadable,
  parseRelationships,
  resolveTarget,
} from "./package.js";
export type { Relationship } from "./package.js";

export { checkDocxIntegrity, relationshipsPartFor } from "./integrity.js";

export {
  resolveStyle,
  readProperties,
  parseStyles,
  parseDocDefaults,
  parseTheme,
  resolveThemeFont,
  layer,
} from "./cascade.js";
export type {
  CascadeInput,
  PartialEvidence,
  ResolveRequest,
  ResolvedStyle,
  ThemeFonts,
} from "./cascade.js";

export {
  parseNumbering,
  resolveListItem,
  isOrderedFormat,
  formatNumber,
  DEEPEST_LEVEL,
  ListCounter,
} from "./numbering.js";
export type { ParsedNumbering, ListItemInfo, ListNumber } from "./numbering.js";
