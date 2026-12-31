import { describe, it, expect } from "vitest";
import { encodeEntities, parseXml, textOf } from "../src/index.js";

describe("encodeEntities", () => {
  it("escapes markup", () => {
    expect(encodeEntities(`a < b && c > "d"`)).toBe("a &lt; b &amp;&amp; c &gt; &quot;d&quot;");
  });

  // One of these in any part makes Word refuse the file, escaped or not.
  it("drops characters XML cannot hold and keeps tabs and line breaks", () => {
    const all = Array.from({ length: 0x20 }, (_, i) => String.fromCharCode(i)).join("");
    expect(encodeEntities(`a${all}b\ufffe\uffff`)).toBe("a\t\n\rb");
  });

  it("replaces half a surrogate pair and leaves whole pairs alone", () => {
    const encoded = encodeEntities("\ud83d \ude00 \ud83d\ude00");
    expect(encoded).toBe("\ufffd \ufffd \ud83d\ude00");
    expect(textOf(parseXml(`<t>${encoded}</t>`))).toBe("\ufffd \ufffd \ud83d\ude00");
  });
});
