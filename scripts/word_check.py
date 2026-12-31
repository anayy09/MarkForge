"""Opens DOCX files in real Word and reports what Word sees.

    python scripts/word_check.py OUTDIR file.docx [file.docx ...]

Not a CI gate: it needs Windows, Word and pywin32. It is the check to run before a release,
because `check-docx-integrity.mjs` knows only the faults already met, and Word knows the rest.

Everything runs in one private Word instance, so a document the user has open is never touched.
Word opens with repair turned off, so a corrupt package fails here instead of being fixed
quietly. For each file OUTDIR receives:

    <name>.word.txt  counts, then the text with the list numbers Word computed
    <name>.pdf       what Word would print
    <name>-N.png     the first six pages, when pdftoppm is available

Exits 1 if Word refused any file.
"""
import shutil
import sys, os, subprocess, glob, time
sys.stdout.reconfigure(encoding="utf-8")
import win32com.client as w32
out = os.path.abspath(sys.argv[1]); files = [os.path.abspath(f) for f in sys.argv[2:]]
os.makedirs(out, exist_ok=True)
PPM = shutil.which("pdftoppm") or r"C:\Program Files\MiKTeX\miktex\bin\x64\pdftoppm.exe"
word = w32.DispatchEx("Word.Application")
word.Visible = False; word.DisplayAlerts = 0; word.AutomationSecurity = 3
procs = []; refused = 0
try:
    for f in files:
        b = os.path.splitext(os.path.basename(f))[0]; t = time.time(); doc = None; lines = []
        try:
            doc = word.Documents.Open(FileName=f, ConfirmConversions=False, ReadOnly=True, AddToRecentFiles=False,
                                      PasswordDocument="x", Visible=False, OpenAndRepair=False, NoEncodingDialog=True)
            lines.append("OPENED pages=%d paragraphs=%d tables=%d equations=%d images=%d shapes=%d links=%d footnotes=%d endnotes=%d comments=%d revisions=%d" % (
                doc.ComputeStatistics(2), doc.Paragraphs.Count, doc.Tables.Count, doc.OMaths.Count, doc.InlineShapes.Count,
                doc.Shapes.Count, doc.Hyperlinks.Count, doc.Footnotes.Count, doc.Endnotes.Count, doc.Comments.Count, doc.Revisions.Count))
            pdf = os.path.join(out, b + ".pdf")
            doc.ExportAsFixedFormat(pdf, 17)
            if os.path.exists(PPM): procs.append(subprocess.Popen([PPM, "-r", "70", "-l", "6", "-png", pdf, os.path.join(out, b)]))
            try: doc.ConvertNumbersToText()
            except Exception: pass
            lines.append(doc.Content.Text.replace("\r", "\n").replace("\x0b", "<BR>\n").replace("\x0c", "<PAGE>\n").replace("\x07", "|"))
        except Exception as e:
            refused += 1; lines.append("FAILED: %r" % (e,))
        finally:
            if doc is not None:
                try: doc.Close(SaveChanges=0)
                except Exception as e: lines.append("close: %r" % (e,))
        open(os.path.join(out, b + ".word.txt"), "w", encoding="utf-8").write("\n".join(lines))
        print("%s (%.1fs): %s" % (b, time.time() - t, lines[0]), flush=True)
finally:
    word.Quit(SaveChanges=0)
for p in procs: p.wait()
sys.exit(1 if refused else 0)
