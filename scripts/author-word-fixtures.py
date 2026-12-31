"""Writes fixtures/word/*.docx with real Word.

Hand-written XML holds what its author expects Word to write. These hold what Word writes:
split runs, proofing marks, list definitions with a dozen levels, two copies of every text box.

    python scripts/author-word-fixtures.py [name ...]

Windows with Word and pywin32 only. Word stamps new ids on every save, so a run changes the
files; rebuild one only when what it holds has to change, and read its .md again afterwards.
Names of people and organisations are removed from each file before it is kept.
"""
import os
import re
import sys
import tempfile
import zipfile

import pythoncom
import win32com.client

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "fixtures", "word")
PICTURE = os.path.join(REPO, "fixtures", "edge-cases", "pic.png")
BULLET, NUMBER, OUTLINE = 1, 2, 3
CASES = []


def case(f):
    CASES.append(f)
    return f


class Doc:
    """The few things a person does in Word, by the names they have for them."""

    def __init__(self, word, d):
        self.word, self.d, self.s = word, d, d.ActiveWindow.Selection

    def p(self, text="", style="Normal"):
        self.s.Style = style
        self.s.TypeText(text)
        self.s.TypeParagraph()
        self.s.Style = "Normal"

    def find(self, text):
        r = self.d.Content
        if not r.Find.Execute(text, True):
            raise ValueError("not found: " + text)
        return r

    def items(self, *texts):
        start = self.s.Start
        for t in texts:
            self.p(t)
        return self.d.Range(start, self.s.Start - 1)

    def list(self, rng, gallery, template=1, go_on=False):
        rng.ListFormat.ApplyListTemplate(self.word.ListGalleries(gallery).ListTemplates(template), go_on, 0)

    def level(self, text, n):
        self.find(text).Paragraphs(1).Range.ListFormat.ListLevelNumber = n

    def table(self, rows, style="Table Grid"):
        t = self.d.Tables.Add(self.s.Range, len(rows), len(rows[0]))
        t.Style = style
        for i, row in enumerate(rows):
            for j, value in enumerate(row):
                t.Cell(i + 1, j + 1).Range.Text = value
        self.s.EndKey(6)
        return t

    def link(self, text, address="", anchor=""):
        self.d.Hyperlinks.Add(self.s.Range, address, anchor, "", text)
        self.s.EndKey(6)

    def picture(self, alt=""):
        x = self.s.InlineShapes.AddPicture(PICTURE, False, True)
        x.AlternativeText = alt
        return x

    def field(self, code):
        self.d.Fields.Add(self.s.Range, -1, code, False)
        self.s.EndKey(6)


@case
def report(w):
    w.p("Harbour Survey", "Title")
    w.p("Summary", "Heading 1")
    w.p("The survey covered three piers and found two in good order.")
    w.find("three piers").Bold = True
    r = w.find("good ")
    r.Italic = True
    w.p("Findings", "Heading 2")
    w.list(w.items("Pier one is sound", "Pier two needs paint", "Railings first", "Pier three is closed"), OUTLINE, 3)
    w.level("Railings first", 2)
    w.p("Costs are below.")
    t = w.table([["Pier", "Work", "Cost"], ["One", "None", "0"], ["Two", "Paint", "1,200"]])
    t.Rows(1).Range.Bold = True
    for i in (1, 2, 3):
        t.Cell(i, 3).Range.ParagraphFormat.Alignment = 2
    w.p("Next steps", "Heading 2")
    w.list(w.items("Order paint", "Book the crew"), NUMBER)


@case
def steps_with_pictures(w):
    w.p("Install the reader", "Heading 1")
    w.p("Open the box")
    w.picture("The open box")
    w.s.TypeParagraph()
    w.p("Connect the cable")
    w.table([["Port", "Use"], ["USB", "Power"]])
    w.p("Press the button")
    w.p("Hold it for two seconds.")
    w.p("Wait for the light")
    first = True
    for t in ("Open the box", "Connect the cable", "Press the button", "Wait for the light"):
        w.list(w.find(t).Paragraphs(1).Range, NUMBER, 1, not first)
        first = False
    w.find("Hold it").ParagraphFormat.LeftIndent = 36


@case
def letter(w):
    for line in ("Example Ltd", "12 Main Street"):
        w.s.TypeText(line)
        w.s.InsertBreak(6)
    w.p("Springfield")
    w.p()
    w.p("Dear Ms Doe,")
    w.p()
    w.p("Thank you for your order.  It will ship on Monday.")
    w.p()
    w.s.TypeText("Regards,")
    w.s.InsertBreak(6)
    w.s.TypeText("Jane Roe")
    w.s.InsertBreak(6)
    w.p()


@case
def typed_by_hand(w):
    def heading(text, size):
        w.s.Font.Size = size
        w.s.Font.Bold = True
        w.s.TypeText(text)
        w.s.TypeParagraph()
        w.s.Font.Reset()

    heading("Team Meeting", 20)
    w.p("Everyone was present and the meeting began at nine in the small room.")
    heading("Decisions", 14)
    for t in ("1. Keep the old name", "2. Move the launch to May", "3. Hire one tester"):
        w.p(t)
    heading("Open points", 14)
    for t in ("\u2022\tBudget for travel", "\u2022\tWho writes the manual"):
        w.p(t)
    w.p("1986. That was the year it all began.")


@case
def contract(w):
    w.p("Agreement", "Heading 1")
    w.list(w.items("Terms", "Payment is due in thirty days.", "Late payment adds two percent.", "Refunds are not given.", "Law"), OUTLINE, 2)
    w.level("Payment is", 2)
    w.level("Late payment", 3)
    w.level("Refunds are", 2)
    w.p("Signed by both parties.")


@case
def numbered_headings(w):
    w.p("CONTENTS GO HERE")
    w.p("Introduction", "Heading 1")
    w.p("This work has two parts.")
    w.p("Background", "Heading 2")
    w.p("Earlier work is listed in the last part.")
    w.p("Method", "Heading 1")
    w.s.TypeText("As the part called ")
    w.s.InsertCrossReference("Heading", -1, 1, True)
    w.p(" says, there are two.")
    lt = w.d.ListTemplates.Add(True, "Parts")
    for i in (1, 2):
        level = lt.ListLevels(i)
        level.NumberFormat = ".".join("%%%d" % k for k in range(1, i + 1))
        level.NumberStyle = 0
        level.LinkedStyle = "Heading %d" % i
    r = w.find("CONTENTS GO HERE")
    r.Text = ""
    w.d.TablesOfContents.Add(r, True, 1, 3)


@case
def code(w):
    w.p("Run the script", "Heading 1")
    w.p("Save this as a file:")
    start = w.s.Start
    for t in ("def scale(x):", "    if x:", "", "        return x * 2", "    return None"):
        w.p(t)
    w.d.Range(start, w.s.Start - 1).Font.Name = "Consolas"
    w.p("Then call scale_all from the shell.")
    w.find("scale_all").Font.Name = "Courier New"
    w.p("a  b   c", "HTML Preformatted")


@case
def notes(w):
    w.p("The tide was high.")
    w.p("The wind was low.")
    w.p("The harbour was closed.")
    missing = pythoncom.Missing
    for text, note, kind in (
        ("tide", "Measured at noon.", w.d.Footnotes),
        ("wind", "From the west.", w.d.Endnotes),
        ("closed", "By order of the port.", w.d.Footnotes),
    ):
        r = w.find(text)
        kind.Add(w.d.Range(r.End, r.End), missing, missing).Range.Text = note


@case
def equations(w):
    w.p("Energy", "Heading 1")
    w.p("The rule E=mc^2 is well known.")
    w.p("x=(-b\u00b1\u221a(b^2-4ac))/2a")
    w.p("That was the last one.")
    # Last first, because building one up moves what follows it.
    for start, length in ((w.find("x=(-b").Start, 20), (w.find("E=mc").Start, 6)):
        w.d.OMaths.Add(w.d.Range(start, start + length)).OMaths(1).BuildUp()


@case
def tables(w):
    w.p("Stock", "Heading 1")
    t = w.table([["Item", "Count", "Note"], ["Rope", "12", "blue\x0bred"], ["Bolts | nuts", "300", ""]], "Grid Table 4 - Accent 1")
    for i in (1, 2, 3):
        t.Cell(i, 2).Range.ParagraphFormat.Alignment = 1
    w.p("Prices follow.")
    w.s.InsertCaption("Table", ". Prices in dollars", "", 0)
    w.s.TypeParagraph()
    w.s.Style = "Normal"
    t = w.table([["Item", "Price"], ["Rope", "$5"], ["Bolts", "$10"]])
    t.Rows(1).HeadingFormat = True
    w.p("End of stock.")


@case
def pictures(w):
    w.p("Photos", "Heading 1")
    w.picture("The north pier")
    w.s.TypeParagraph()
    w.s.InsertCaption("Figure", ". The north pier at dawn", "", 1)
    w.s.TypeParagraph()
    w.s.Style = "Normal"
    w.s.TypeText("An icon ")
    w.picture("anchor").Width = 20
    w.p(" stands in this line.")
    w.s.TypeText("A picture floats beside this one.")
    x = w.picture("The gull").ConvertToShape()
    x.WrapFormat.Type = 0
    x.Width = x.Height = 60
    w.s.EndKey(6)
    w.s.TypeParagraph()
    x = w.picture("The map")
    w.d.Hyperlinks.Add(x, "https://example.com/map")
    w.s.EndKey(6)
    w.s.TypeParagraph()


@case
def text_boxes(w):
    w.p("Before the box.")
    w.p("After the box.")
    b = w.d.Shapes.AddTextbox(1, 100, 100, 200, 60, w.d.Paragraphs(1).Range)
    b.TextFrame.TextRange.Text = "Text inside the box."
    r = w.d.Shapes.AddShape(1, 100, 200, 120, 50, w.d.Paragraphs(2).Range)
    r.TextFrame.TextRange.Text = "Label on a shape"


@case
def review(w):
    w.p("The quick brown fox jumps.")
    w.p("This paragraph goes away.")
    w.p("Keep this one.")
    w.p("The window is thirty days.")
    w.d.Comments.Add(w.find("thirty days"), "Is this right?")
    w.d.TrackRevisions = True
    w.find("quick ").Delete()
    w.find("fox").InsertAfter(" happily")
    w.find("This paragraph goes away.").Paragraphs(1).Range.Delete()
    w.d.TrackRevisions = False


@case
def links(w):
    w.s.TypeText("See ")
    w.link("the site", "https://example.com/a_b?x=1&y=2")
    w.p(" for more.")
    w.s.TypeText("Read ")
    w.link("part two", "https://example.com/page", "part-two")
    w.p(" as well.")
    w.s.TypeText("Jump to ")
    w.link("the end", "", "Finish")
    w.p(".")
    w.s.TypeText("Or ask ")
    w.field('HYPERLINK "mailto:help@example.com"')
    w.p(" directly.")
    start = w.s.Start
    w.p("The End", "Heading 1")
    w.d.Bookmarks.Add("Finish", w.d.Range(start, w.s.Start - 1))
    w.p("Goodbye.")


@case
def quotes_and_breaks(w):
    w.p("He said:")
    w.p("To be or not to be.", "Quote")
    w.p("That is the question.", "Quote")
    w.p("Somebody disagreed:")
    w.p("It is not.", "Intense Quote")
    w.s.InlineShapes.AddHorizontalLineStandard()
    w.s.TypeParagraph()
    w.s.TypeText("The page ends here.")
    w.s.InsertBreak(7)
    w.p("A new page starts.")
    w.s.InsertBreak(2)
    w.p("New section", "Heading 1")
    w.p("The last words.")


@case
def list_styles(w):
    for text, style in (
        ("Fruit", "List Bullet"), ("Apples", "List Bullet 2"), ("Pears", "List Bullet 2"), ("Bread", "List Bullet"),
    ):
        w.p(text, style)
    w.p("Then in order:")
    for text, style in (
        ("Mix", "List Number"), ("Knead", "List Number"), ("Ten minutes will do.", "List Continue"), ("Bake", "List Number"),
    ):
        w.p(text, style)
    w.p("A second list starts again:")
    w.list(w.items("Eat", "Rest"), NUMBER)


@case
def symbols(w):
    w.s.TypeText("Done ")
    w.s.InsertSymbol(0xF0FC - 0x10000, "Wingdings", True)
    w.s.TypeText(" and next ")
    w.s.InsertSymbol(0xF0E0 - 0x10000, "Wingdings", True)
    w.s.TypeText(" angle ")
    w.s.InsertSymbol(0xF061 - 0x10000, "Symbol", True)
    w.p(".")
    w.p("\u201cSmart\u201d quotes, it\u2019s 10\u00a0km \u00a9")
    w.p("\u4f60\u597d\uff0c\u4e16\u754c\u3002 \u0645\u0631\u062d\u0628\u0627 \U0001F600")
    w.p("A bold word and code.")
    w.find("bold ").Bold = True
    w.p("H2O is water.")
    w.d.Range(w.find("H2O").Start + 1, w.find("H2O").Start + 2).Font.Subscript = True


@case
def form(w):
    w.p("Checklist", "Heading 1")
    r = w.items("Buy milk", "Pay rent")
    w.list(r, BULLET)
    for text, checked in (("Buy milk", False), ("Pay rent", True)):
        at = w.find(text).Start
        w.d.Range(at, at).InsertBefore(" ")
        w.d.ContentControls.Add(8, w.d.Range(at, at)).Checked = checked
    w.s.EndKey(6)
    w.s.TypeText("Name: Alice.")
    w.d.ContentControls.Add(1, w.find("Alice"))
    w.s.EndKey(6)
    w.s.TypeParagraph()


@case
def curriculum_vitae(w):
    t = w.table([["", ""]])
    t.Borders.Enable = False
    left, right = t.Cell(1, 1).Range, t.Cell(1, 2).Range
    left.Text = "Skills\rPhotography\rDrawing"
    left.Paragraphs(1).Style = "Heading 2"
    right.Text = "Annie Case\rGraphic designer\rLogos\rPosters"
    right.Paragraphs(1).Style = "Title"
    w.list(w.d.Range(w.find("Logos").Start, w.find("Posters").End), BULLET)
    w.s.EndKey(6)
    w.p("Education", "Heading 1")
    start = w.s.Start
    for row in ("Course\tSchool\tMarks", "Design\tLeeds\t72", "Drawing\tHull\t64"):
        w.p(row)
    r = w.d.Range(start, w.s.Start - 1)
    r.ParagraphFormat.TabStops.Add(200, 0)
    r.ParagraphFormat.TabStops.Add(400, 2)
    w.s.ParagraphFormat.Reset()
    w.p("Conditions", "Heading 1")
    for text in ("(a) Work from home", "(b) Send an invoice", "(c) "):
        w.s.TypeText(text)
        if text.endswith(" "):
            at = w.s.Start
            w.s.TypeText("npm start")
            w.d.Range(at, w.s.Start).Font.Name = "Consolas"
            w.s.Font.Reset()
        w.s.TypeParagraph()
    w.p("Clause (b) applies.")


def scrub(source, target, names):
    """Copies a package without the names of whoever ran this."""
    with zipfile.ZipFile(source) as z, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as out:
        for info in sorted(z.infolist(), key=lambda i: i.filename):
            data = z.read(info)
            if info.filename.endswith((".xml", ".rels")):
                text = data.decode("utf-8")
                if info.filename == "docProps/core.xml":
                    text = re.sub(r"(<(dc:creator|cp:lastModifiedBy)>)[^<]*", r"\1", text)
                    text = re.sub(r"(W3CDTF\">)[^<]*", r"\g<1>2026-01-01T00:00:00Z", text)
                if info.filename == "docProps/app.xml":
                    text = re.sub(r"<(Company|Manager)>[^<]*</\1>", "", text)
                if info.filename == "word/people.xml":
                    text = re.sub(r"<w15:presenceInfo[^>]*/>", "", text)
                text = re.sub(r'(w(?:15)?:author|w:initials)="[^"]*"', r'\1="Reviewer"', text)
                text = re.sub(r'(w:date|w16du:dateUtc|w16cex:dateUtc)="[^"]*"', r'\1="2026-01-01T00:00:00Z"', text)
                for name in names:
                    if name in text:
                        raise SystemExit(f"{info.filename} still holds a name")
                data = text.encode("utf-8")
            out.writestr(zipfile.ZipInfo(info.filename, (1980, 1, 2, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)


def main():
    only = set(sys.argv[1:])
    os.makedirs(OUT, exist_ok=True)
    word = win32com.client.DispatchEx("Word.Application")
    word.Visible = False
    word.DisplayAlerts = 0
    names = [n for n in {word.UserName, *re.split(r"[ ,]+", word.UserName), os.environ.get("USERNAME", "")} if len(n) > 3]
    try:
        with tempfile.TemporaryDirectory() as tmp:
            for f in CASES:
                name = f.__name__.replace("_", "-")
                if only and name not in only:
                    continue
                d = word.Documents.Add()
                try:
                    f(Doc(word, d))
                    path = os.path.join(tmp, name + ".docx")
                    d.SaveAs2(path, 16)
                finally:
                    d.Close(0)
                scrub(path, os.path.join(OUT, name + ".docx"), names)
                print(name, flush=True)
    finally:
        word.Quit(0)


main()
