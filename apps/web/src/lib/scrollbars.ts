const COLOUR = "rgb(100 118 152 / 0.5)";
const POINTED_AT = "rgb(100 118 152 / 0.85)";

/**
 * Every scroll bar, on the site and inside the frames that show a document: slim, rounded, nothing
 * behind it, and a colour that shows on light and on dark. A frame does not inherit the site's
 * styles, so both are given this text. Touch screens keep their own, which take no room.
 */
export const SCROLLBARS = `
@media (hover: hover) and (pointer: fine) {
  @supports selector(::-webkit-scrollbar) {
    ::-webkit-scrollbar { width: 14px; height: 14px; background: transparent; }
    ::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
    ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
    ::-webkit-scrollbar-thumb { min-height: 48px; min-width: 48px; border: 4px solid transparent; border-radius: 99px; background: ${COLOUR} content-box; }
    ::-webkit-scrollbar-thumb:hover, ::-webkit-scrollbar-thumb:active { background-color: ${POINTED_AT}; }
    [role="dialog"]::-webkit-scrollbar-track, [role="listbox"]::-webkit-scrollbar-track { margin-block: 20px; }
  }
  @supports not selector(::-webkit-scrollbar) {
    * { scrollbar-width: thin; scrollbar-color: ${COLOUR} transparent; }
  }
}`;
