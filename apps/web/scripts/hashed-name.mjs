import { createHash } from "node:crypto";

/** `engine.js` becomes `engine.<hash of its content>.js`, so new content is a new address. */
export function hashedName(name, content) {
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 12);
  const dot = name.lastIndexOf(".");
  return `${name.slice(0, dot)}.${hash}${name.slice(dot)}`;
}
