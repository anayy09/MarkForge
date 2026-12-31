/**
 * For a phone, where a whole page would have letters too small to read. Pages take the width of the
 * screen and follow each other without a gap, and their text flows again, as in Word's mobile view.
 * A table with more columns than fit moves sideways by itself, and the page does not.
 * It goes after the document's own styles.
 */
export const READING_CSS =
  "html,body{background:transparent!important;overflow-x:hidden}.docx-wrapper{display:block!important;padding:12px!important}" +
  "section{width:auto!important;height:auto!important;min-height:0!important;padding:0 22px!important;box-shadow:none!important}" +
  "section:first-of-type{padding-top:26px!important}section:last-of-type{padding-bottom:26px!important}" +
  "header,footer{display:none!important}.notes{margin-block:12px}.separator{max-width:100%}section>div,section>div>div{display:block!important;columns:auto!important}" +
  "p{overflow-wrap:anywhere}td,td p{overflow-wrap:break-word}.wide{display:block!important;overflow-x:auto}.tab{max-width:35%}.eq{justify-content:safe center;overflow-x:auto;overflow-y:hidden}" +
  "table{width:100%!important;max-width:100%!important;table-layout:auto!important;margin-inline:0!important}col{width:auto!important}" +
  "table,.pic,.lost{position:static!important;float:none!important}table.over,.over{margin:8px 0!important}" +
  ".pic,.pic>span,.lost{max-width:100%!important;height:auto!important}img{max-width:100%!important;height:auto!important}";
