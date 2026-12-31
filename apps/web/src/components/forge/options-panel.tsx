"use client";

import { useRef, useState } from "react";
import { ArrowCounterClockwise, CaretDown, UploadSimple } from "@phosphor-icons/react";
import { ControlGroup, NumberField, Select, TextField, Toggle } from "@/components/ui/controls";
import {
  defaultSettings,
  effectiveMarkdown,
  isDefault,
  type FlavorData,
  type Format,
  type MarkdownSettings,
  type OutputFormat,
  type PageSize,
  type Settings,
  type WordSettings,
} from "@/lib/formats";
import type { Template } from "@/lib/storage";

/**
 * The choices for the chosen result, and only those.
 *
 * What most people would want to change is on top. Everything that needs an explanation is
 * under "More options", closed, because a panel full of switches reads as work to be done.
 */
export function OptionsPanel({
  from,
  to,
  settings,
  flavors,
  region,
  template,
  onChange,
  onTemplate,
  onRemoveTemplate,
  onForget,
}: {
  from: Format | null;
  to: OutputFormat;
  settings: Settings;
  flavors: FlavorData;
  region: PageSize;
  template: Template | null;
  onChange: (next: Settings) => void;
  onTemplate: (file: File) => void;
  onRemoveTemplate: () => void;
  onForget: () => void;
}) {
  // Closed on a phone, where it would sit between the result and what happened to it.
  const [open, setOpen] = useState(false);
  const setMd = (patch: Partial<MarkdownSettings>) =>
    onChange({ ...settings, markdown: { ...settings.markdown, ...patch } });
  const setWord = (patch: Partial<WordSettings>) =>
    onChange({ ...settings, docx: { ...settings.docx, ...patch } });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="rule-b flex h-10 shrink-0 items-center gap-2 px-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex flex-1 items-center gap-2 py-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-faint lg:hidden"
        >
          <CaretDown size={12} className={open ? "" : "-rotate-90"} />
          Options
        </button>
        <span className="hidden font-mono text-[11px] uppercase tracking-[0.14em] text-ink-faint lg:inline">
          Options
        </span>
        {isDefault(flavors, settings) ? null : (
          <button
            type="button"
            onClick={() => onChange(defaultSettings(flavors))}
            className="ml-auto flex items-center gap-1 rounded-chip px-1.5 py-1 text-[11px] text-ink-muted transition-colors hover:bg-sunken hover:text-ink"
          >
            <ArrowCounterClockwise size={11} />
            Reset
          </button>
        )}
      </header>

      <div className={`min-h-0 flex-1 overflow-y-auto lg:block ${open ? "" : "hidden"}`}>
        {from === null || from === "md" ? (
          <ControlGroup title="Your text">
            <Toggle
              label="Tidy up AI answers"
              help="Removes citation marks and stray symbols from text copied out of an AI chat, and reads its equations."
              checked={settings.tidyAssistant}
              onChange={(tidyAssistant) => onChange({ ...settings, tidyAssistant })}
            />
            {to === "md" ? null : (
              <Toggle
                label="Keep my line breaks"
                help="Markdown joins lines that follow each other into one paragraph. This starts a new line wherever your text does."
                checked={settings.keepLineBreaks}
                onChange={(keepLineBreaks) => onChange({ ...settings, keepLineBreaks })}
              />
            )}
          </ControlGroup>
        ) : null}

        {to === "docx" ? (
          <WordOptions
            settings={settings.docx}
            set={setWord}
            region={region}
            template={template}
            onTemplate={onTemplate}
            onRemoveTemplate={onRemoveTemplate}
          />
        ) : null}

        {to === "md" ? (
          <ControlGroup title="Markdown">
            <Select
              label="Written for"
              value={settings.markdown.flavor}
              options={flavors.presets.map((p) => ({ value: p.id, label: p.displayName }))}
              onChange={(flavor) =>
                onChange({
                  ...settings,
                  markdown: { ...effectiveMarkdown(flavors, flavor), images: settings.markdown.images },
                })
              }
            />
            <Select
              label="Pictures"
              help={
                settings.markdown.images === "embed"
                  ? "One file, but a large one, and some programs do not show such pictures."
                  : settings.markdown.images === "omit"
                    ? "Only their descriptions are kept."
                    : "When there are pictures, the download is a .zip with the text and a folder."
              }
              value={settings.markdown.images}
              options={[
                { value: "files", label: "In a folder beside the text" },
                { value: "embed", label: "Inside the text" },
                { value: "omit", label: "Leave them out" },
              ]}
              onChange={(images) => setMd({ images })}
            />
          </ControlGroup>
        ) : null}

        {to === "html" ? (
          <ControlGroup title="HTML">
            <TextField
              label="Page title"
              help="Empty uses the title of your document."
              value={settings.html.title}
              onChange={(title) => onChange({ ...settings, html: { ...settings.html, title } })}
            />
            <Toggle
              label="Complete web page"
              help="Off gives only the content, to paste into a page you already have."
              checked={settings.html.fullDocument}
              onChange={(fullDocument) =>
                onChange({ ...settings, html: { ...settings.html, fullDocument } })
              }
            />
          </ControlGroup>
        ) : null}

        <details className="rule-t group px-4 py-4">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[12px] font-medium text-ink">
            <CaretDown size={12} className="-rotate-90 text-ink-faint transition-transform group-open:rotate-0" />
            More options
          </summary>
          <div className="mt-4 space-y-3.5">
            {to === "docx" ? <MoreWord settings={settings.docx} set={setWord} /> : null}
            {to === "md" ? <MoreMarkdown settings={settings.markdown} set={setMd} /> : null}
            {to === "html" ? (
              <TextField
                label="Language"
                help="A code such as en or de. Empty uses the one in your document."
                value={settings.html.lang}
                onChange={(lang) => onChange({ ...settings, html: { ...settings.html, lang } })}
              />
            ) : null}
            {/* Only a Word file records how a line looks. Other formats state their headings. */}
            {from === null || from === "docx" ? (
              <Toggle
                label="Find headings by their look"
                help="Treats a short line in large or bold type as a heading, for documents made without heading styles."
                checked={settings.infer}
                onChange={(infer) => onChange({ ...settings, infer })}
              />
            ) : null}
          </div>
        </details>

        <div className="rule-t px-4 py-4">
          <p className="text-[11px] leading-relaxed text-ink-muted">
            Your text, these options and your style file are remembered on this device only.
          </p>
          <button
            type="button"
            onClick={onForget}
            className="mt-1.5 rounded-chip text-[12px] text-accent underline-offset-4 hover:underline"
          >
            Forget everything saved here
          </button>
        </div>
      </div>
    </div>
  );
}

const REVISIONS = [
  { value: "clean", label: "Accept all changes" },
  { value: "showInsertions", label: "Mark what was added" },
  { value: "showAll", label: "Mark what was added and removed" },
] as const;

const PAGE: Record<PageSize, string> = { letter: "US Letter", a4: "A4" };

function WordOptions({
  settings,
  set,
  region,
  template,
  onTemplate,
  onRemoveTemplate,
}: {
  settings: WordSettings;
  set: (patch: Partial<WordSettings>) => void;
  region: PageSize;
  template: Template | null;
  onTemplate: (file: File) => void;
  onRemoveTemplate: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const sizes = (["letter", "a4"] as const).map((value) => ({ value, label: PAGE[value] }));

  return (
    <ControlGroup title="Word file">
      {template ? (
        <div>
          <p className="text-[12px] font-medium text-ink">Style</p>
          <p className="mt-1 break-words rounded-panel bg-accent-wash px-2.5 py-2 text-[12px] leading-snug text-ink">
            From your file {template.name}
          </p>
          <div className="mt-1.5 flex gap-3 text-[12px] text-accent">
            <button type="button" className="underline-offset-4 hover:underline" onClick={() => input.current?.click()}>
              Change
            </button>
            <button type="button" className="underline-offset-4 hover:underline" onClick={onRemoveTemplate}>
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div>
          <Select
            label="Style"
            value={settings.look}
            options={[
              { value: "report", label: "Report", note: "blue headings" },
              { value: "academic", label: "Academic", note: "serif, black" },
              { value: "minimal", label: "Minimal", note: "plain" },
            ]}
            onChange={(look) => set({ look })}
          />
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="mt-2 flex items-center gap-1.5 rounded-chip text-[12px] text-accent underline-offset-4 hover:underline"
          >
            <UploadSimple size={12} />
            Use my own Word file as the style
          </button>
        </div>
      )}
      <input
        ref={input}
        type="file"
        tabIndex={-1}
        aria-hidden
        className="hidden"
        accept=".docx,.dotx"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onTemplate(file);
          e.target.value = "";
        }}
      />

      {template ? (
        <Select
          label="Page size"
          value={settings.pageSize}
          options={[{ value: "auto", label: "As in my Word file" }, ...sizes]}
          onChange={(pageSize) => set({ pageSize })}
        />
      ) : (
        <Select
          label="Page size"
          value={settings.pageSize === "auto" ? region : settings.pageSize}
          options={sizes}
          onChange={(pageSize) => set({ pageSize })}
        />
      )}
      <Toggle
        label="Page numbers"
        checked={settings.pageNumbers}
        onChange={(pageNumbers) => set({ pageNumbers })}
      />
      <Toggle
        label="Table of contents"
        help="Word fills in the page numbers when the file is opened."
        checked={settings.tableOfContents}
        onChange={(tableOfContents) => set({ tableOfContents })}
      />
    </ControlGroup>
  );
}

function MoreWord({ settings, set }: { settings: WordSettings; set: (patch: Partial<WordSettings>) => void }) {
  return (
    <>
      <Toggle
        label="Title, author and date at the top"
        help="Taken from the block between --- lines at the start of the Markdown, when there is one."
        checked={settings.titleBlock}
        onChange={(titleBlock) => set({ titleBlock })}
      />
      <Select
        label="Direction"
        value={settings.orientation}
        options={[
          { value: "portrait", label: "Portrait" },
          { value: "landscape", label: "Landscape" },
        ]}
        onChange={(orientation) => set({ orientation })}
      />
      <Select
        label="Margins"
        value={settings.margins}
        options={[
          { value: "normal", label: "Normal" },
          { value: "narrow", label: "Narrow" },
          { value: "wide", label: "Wide" },
        ]}
        onChange={(margins) => set({ margins })}
      />
      <TextField
        label="Text at the top of every page"
        value={settings.header}
        onChange={(header) => set({ header })}
      />
      <TextField
        label="Text at the bottom of every page"
        value={settings.footer}
        onChange={(footer) => set({ footer })}
      />
      <Select
        label="Tracked changes"
        value={settings.revisionMode}
        options={REVISIONS}
        onChange={(revisionMode) => set({ revisionMode })}
      />
    </>
  );
}

function MoreMarkdown({
  settings,
  set,
}: {
  settings: MarkdownSettings;
  set: (patch: Partial<MarkdownSettings>) => void;
}) {
  return (
    <>
      <Select
        label="Tables with merged cells"
        help="Markdown tables cannot merge cells. HTML inside the Markdown can."
        value={settings.tables}
        options={[
          { value: "auto", label: "Keep the merge, as HTML" },
          { value: "gfm", label: "Split the cells" },
          { value: "html", label: "Write every table as HTML" },
        ]}
        onChange={(tables) => set({ tables })}
      />
      <Select
        label="Tracked changes"
        value={settings.revisionMode}
        options={REVISIONS}
        onChange={(revisionMode) => set({ revisionMode })}
      />
      <Toggle
        label="Keep reviewer comments"
        help="Comments can name people. They are written where a Markdown viewer does not show them."
        checked={settings.comments}
        onChange={(comments) => set({ comments })}
      />
      <div className="grid grid-cols-2 gap-3">
        <Select
          label="Bullets"
          value={settings.bullet}
          options={[
            { value: "-", label: "- item" },
            { value: "*", label: "* item" },
            { value: "+", label: "+ item" },
          ]}
          onChange={(bullet) => set({ bullet })}
        />
        <Select
          label="Headings"
          value={settings.headings}
          options={[
            { value: "atx", label: "# Title" },
            { value: "setext", label: "Underlined" },
          ]}
          onChange={(headings) => set({ headings })}
        />
        <Select
          label="Italic"
          value={settings.emphasis}
          options={[
            { value: "_", label: "_text_" },
            { value: "*", label: "*text*" },
          ]}
          onChange={(emphasis) => set({ emphasis })}
        />
        <Select
          label="Bold"
          value={settings.strong}
          options={[
            { value: "*", label: "**text**" },
            { value: "_", label: "__text__" },
          ]}
          onChange={(strong) => set({ strong })}
        />
        <Select
          label="Code blocks"
          value={settings.fence}
          options={[
            { value: "`", label: "```" },
            { value: "~", label: "~~~" },
          ]}
          onChange={(fence) => set({ fence })}
        />
        <Select
          label="List indent"
          value={settings.listIndent}
          options={[
            { value: "one", label: "Narrow" },
            { value: "tab", label: "Wide" },
            { value: "mixed", label: "Mixed" },
          ]}
          onChange={(listIndent) => set({ listIndent })}
        />
      </div>
    </>
  );
}
