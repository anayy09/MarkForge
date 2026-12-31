"use client";

import { X } from "@phosphor-icons/react";
import { Button, IconButton, Segments } from "@/components/ui/button";
import { Select, Switch, TextField } from "@/components/ui/fields";
import { Popover } from "@/components/ui/popover";
import {
  defaultSettings,
  effectiveMarkdown,
  isDefault,
  type FlavorData,
  type Format,
  type MarkdownSettings,
  type OutputFormat,
  type PageSize,
  type RevisionMode,
  type Settings,
  type WordSettings,
} from "@/lib/formats";

/** Plain names for the kinds of Markdown. The renderer's own names mean something only to those who write it. */
const KIND: Record<string, string> = { gfm: "GitHub and most wikis", commonmark: "Basic", obsidian: "Obsidian" };

const REVISIONS: readonly { value: RevisionMode; label: string }[] = [
  { value: "clean", label: "Accept all" },
  { value: "showInsertions", label: "Show additions" },
  { value: "showAll", label: "Show all" },
];

/** The choices for the chosen result and the opened document, and no others. */
export function Options({
  from,
  to,
  settings,
  flavors,
  region,
  hasTemplate,
  hasPictures,
  onChange,
  onClose,
  className,
}: {
  /** Null for several documents, which can be of any kind. */
  from: Format | null;
  to: OutputFormat;
  settings: Settings;
  flavors: FlavorData;
  region: PageSize;
  hasTemplate: boolean;
  hasPictures: boolean;
  onChange: (next: Settings) => void;
  onClose: () => void;
  className?: string;
}) {
  const isText = from === null || from === "md";
  const isWord = from === null || from === "docx";
  return (
    <Popover label="Options" onClose={onClose} className={className ?? ""}>
      <header className="flex items-center">
        <h2 className="text-[20px] font-bold">Options</h2>
        {isDefault(flavors, settings) ? null : (
          <Button className="ml-auto px-3 text-action" onClick={() => onChange(defaultSettings(flavors))}>Reset</Button>
        )}
        <IconButton label="Close" className="-mr-2.5 [&:nth-child(2)]:ml-auto" onClick={onClose}>
          <X size={18} weight="bold" />
        </IconButton>
      </header>

      {to === "docx" || to === "pdf" ? (
        <PageOptions
          settings={settings.docx}
          region={region}
          hasTemplate={hasTemplate && to === "docx"}
          isPdf={to === "pdf"}
          isText={isText}
          isWord={isWord}
          set={(patch) => onChange({ ...settings, docx: { ...settings.docx, ...patch } })}
        />
      ) : null}
      {to === "md" ? (
        <MarkdownOptions
          settings={settings.markdown}
          flavors={flavors}
          isWord={isWord}
          hasPictures={hasPictures || from === null}
          set={(patch) => onChange({ ...settings, markdown: { ...settings.markdown, ...patch } })}
        />
      ) : null}
      {to === "html" ? (
        <div className="grid gap-2 pt-1">
          <TextField
            label="Page title"
            help="Leave it empty to use the title of your document."
            value={settings.html.title}
            onChange={(title) => onChange({ ...settings, html: { ...settings.html, title } })}
          />
          <Switch
            label="Complete web page"
            help="Turn it off to get only the content, for a page you already have."
            checked={settings.html.fullDocument}
            onChange={(fullDocument) => onChange({ ...settings, html: { ...settings.html, fullDocument } })}
          />
        </div>
      ) : null}

      {isText && to !== "md" ? (
        <Switch
          label="Keep my line breaks"
          checked={settings.keepLineBreaks}
          onChange={(keepLineBreaks) => onChange({ ...settings, keepLineBreaks })}
        />
      ) : null}
      {isText ? (
        <Switch
          label="Clean up AI text"
          help="Removes citation marks and stray symbols."
          checked={settings.tidyAssistant}
          onChange={(tidyAssistant) => onChange({ ...settings, tidyAssistant })}
        />
      ) : null}
      {isWord ? (
        <Switch
          label="Find headings by their look"
          help="For Word files whose headings are only bold or large text."
          checked={settings.infer}
          onChange={(infer) => onChange({ ...settings, infer })}
        />
      ) : null}
    </Popover>
  );
}

function PageOptions({
  settings,
  region,
  hasTemplate,
  isPdf,
  isText,
  isWord,
  set,
}: {
  settings: WordSettings;
  region: PageSize;
  hasTemplate: boolean;
  isPdf: boolean;
  isText: boolean;
  isWord: boolean;
  set: (patch: Partial<WordSettings>) => void;
}) {
  return (
    <>
      <Select
        label="Page size"
        value={settings.pageSize === "auto" && !hasTemplate ? region : settings.pageSize}
        options={[
          ...(hasTemplate ? [{ value: "auto", label: "As in my file" } as const] : []),
          { value: "letter", label: "US Letter" },
          { value: "a4", label: "A4" },
        ]}
        onChange={(pageSize) => set({ pageSize })}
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
      <Segments
        label="Direction"
        value={settings.orientation}
        options={[
          { value: "portrait", label: "Portrait" },
          { value: "landscape", label: "Landscape" },
        ]}
        onChange={(orientation) => set({ orientation })}
        className="my-1.5"
      />
      <Switch label="Page numbers" checked={settings.pageNumbers} onChange={(pageNumbers) => set({ pageNumbers })} />
      <Switch label="Table of contents" checked={settings.tableOfContents} onChange={(tableOfContents) => set({ tableOfContents })} />
      {isWord && !isPdf ? (
        <Select label="Tracked changes" value={settings.revisionMode} options={REVISIONS} onChange={(revisionMode) => set({ revisionMode })} />
      ) : null}
      <div className="grid gap-3 py-2">
        <TextField label="Header on every page" value={settings.header} onChange={(header) => set({ header })} />
        <TextField label="Footer on every page" value={settings.footer} onChange={(footer) => set({ footer })} />
      </div>
      {isText ? (
        <Switch
          label="Title, author and date"
          help="Uses the details between --- lines at the top of your Markdown, if there are any."
          checked={settings.titleBlock}
          onChange={(titleBlock) => set({ titleBlock })}
        />
      ) : null}
    </>
  );
}

function MarkdownOptions({
  settings,
  flavors,
  isWord,
  hasPictures,
  set,
}: {
  settings: MarkdownSettings;
  flavors: FlavorData;
  isWord: boolean;
  hasPictures: boolean;
  set: (patch: Partial<MarkdownSettings>) => void;
}) {
  return (
    <>
      <Select
        label="Made for"
        value={settings.flavor}
        options={flavors.presets.map((p) => ({ value: p.id, label: KIND[p.id] ?? p.displayName }))}
        onChange={(flavor) => set({ ...effectiveMarkdown(flavors, flavor), images: settings.images })}
      />
      {hasPictures ? (
        <Select
          label="Pictures"
          help={
            settings.images === "embed"
              ? "One file, but a large one. Some programs do not show such pictures."
              : settings.images === "omit"
                ? "Only their descriptions are kept."
                : "The download is a .zip with the text and the pictures."
          }
          value={settings.images}
          options={[
            { value: "files", label: "Separate files" },
            { value: "embed", label: "Inside the text" },
            { value: "omit", label: "Leave out" },
          ]}
          onChange={(images) => set({ images })}
        />
      ) : null}
      <Select
        label="Merged cells"
        value={settings.tables}
        options={[
          { value: "auto", label: "Keep merged" },
          { value: "gfm", label: "Split" },
          { value: "html", label: "All tables as HTML" },
        ]}
        onChange={(tables) => set({ tables })}
      />
      {isWord ? (
        <>
          <Select label="Tracked changes" value={settings.revisionMode} options={REVISIONS} onChange={(revisionMode) => set({ revisionMode })} />
          <Switch
            label="Keep comments"
            help="As hidden text. They can hold people's names."
            checked={settings.comments}
            onChange={(comments) => set({ comments })}
          />
        </>
      ) : null}
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center font-semibold text-action">How the Markdown is written</summary>
        <Select
          label="Bullets"
          value={settings.bullet}
          options={[{ value: "-", label: "- item" }, { value: "*", label: "* item" }, { value: "+", label: "+ item" }]}
          onChange={(bullet) => set({ bullet })}
        />
        <Select
          label="Headings"
          value={settings.headings}
          options={[{ value: "atx", label: "# Title" }, { value: "setext", label: "Underlined" }]}
          onChange={(headings) => set({ headings })}
        />
        <Select
          label="Italic"
          value={settings.emphasis}
          options={[{ value: "_", label: "_text_" }, { value: "*", label: "*text*" }]}
          onChange={(emphasis) => set({ emphasis })}
        />
        <Select
          label="Bold"
          value={settings.strong}
          options={[{ value: "*", label: "**text**" }, { value: "_", label: "__text__" }]}
          onChange={(strong) => set({ strong })}
        />
        <Select
          label="Code blocks"
          value={settings.fence}
          options={[{ value: "`", label: "```" }, { value: "~", label: "~~~" }]}
          onChange={(fence) => set({ fence })}
        />
        <Select
          label="List indent"
          value={settings.listIndent}
          options={[{ value: "one", label: "Narrow" }, { value: "tab", label: "Wide" }, { value: "mixed", label: "Mixed" }]}
          onChange={(listIndent) => set({ listIndent })}
        />
      </details>
    </>
  );
}
