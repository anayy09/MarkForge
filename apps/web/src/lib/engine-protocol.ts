import type {
  AgentProject,
  AgentRules,
  AgentSource,
  BrowserConvertOptions,
  BrowserInputFormat,
  BrowserOutputFormat,
  FileChoice,
  ListedFile,
  MadeFile,
  OutputAsset,
  PreparedProject,
  ProposedRule,
  Review,
  Rule,
} from "@markforge/browser";
import type { Diagnostic, MarkForgeDocument } from "@markforge/ir";
import type { Picture } from "@/lib/pictures";

/** What the page and the engine worker say to each other. */

/** Addresses of the generated files, written by scripts/prepare-assets.mjs with hashed names. */
export interface AssetUrls {
  engine: string;
  worker: string;
  pdf: string;
  typst: string;
  wasm: string;
  /** The two halves of pdf.js, which draws a finished PDF. */
  pdfView: string;
  pdfViewWorker: string;
  fonts: { family: string; url: string }[];
  /** Bytes a first PDF downloads, for the message that asks before fetching them. */
  pdfBytes: number;
}

export interface ConvertRequest {
  kind: "convert";
  bytes: Uint8Array;
  /** Set for a document the server read. Everything after reading runs here. */
  document?: MarkForgeDocument;
  documentDiagnostics?: Diagnostic[];
  from: BrowserInputFormat;
  to: BrowserOutputFormat;
  /** A label, used to find pictures beside the document. */
  path: string;
  options?: Pick<
    BrowserConvertOptions,
    "markdown" | "html" | "docx" | "infer" | "markdownInput" | "referenceDoc"
  >;
  /** How a PDF looks. The writer itself lives in the worker. */
  design?: NonNullable<BrowserConvertOptions["pdf"]>["design"];
  /** Blobs, because sending one costs nothing: the bytes are read only when used. */
  pictures?: Picture[];
  /** The user agreed to download pictures from the web. */
  remotePictures?: boolean;
  /** Where the result goes, when several are packed together: each needs a picture folder of its own. */
  output?: { path: string; takenFolders: string[] };
  /** The document tree is large, so it is sent back only for the view that shows it. */
  includeDocument?: boolean;
}

export interface Finding {
  code: string;
  severity: Diagnostic["severity"];
  lossy: boolean;
  degraded: boolean;
  message: string;
  /** Where it happened, in words: "line 12", or the first words of the paragraph. */
  places: string[];
  count: number;
}

export interface ConvertResponse {
  bytes: Uint8Array;
  assets: OutputAsset[];
  findings: Finding[];
  /** How many of each thing the document has, in the order they are worth mentioning. */
  counts: { label: string; count: number }[];
  document?: MarkForgeDocument;
}

/** The agent files feature. Which files, what is in them, what stands, and the files that come out. */
export type AgentRequest =
  | { kind: "agentChoose"; files: ListedFile[]; ignores: Map<string, string> }
  | { kind: "agentRead"; sources: AgentSource[]; tree: string[]; record?: string }
  | { kind: "agentSettle"; project: PreparedProject; proposed: ProposedRule[]; review?: Review }
  | { kind: "agentWrite"; rules: Rule[]; profiles: unknown[]; project: PreparedProject; without: Map<string, Set<number>>; record?: string };

export interface ZipRequest {
  kind: "zip";
  files: Record<string, Uint8Array>;
}

export interface UnzipRequest {
  kind: "unzip";
  bytes: Uint8Array;
}

export type EngineRequest = ConvertRequest | AgentRequest | ZipRequest | UnzipRequest;

export interface EngineResponses {
  convert: ConvertResponse;
  agentChoose: FileChoice;
  agentRead: AgentProject;
  agentSettle: AgentRules;
  agentWrite: { files: MadeFile[]; record: MadeFile };
  zip: Uint8Array;
  unzip: { files: Record<string, Uint8Array>; skipped: number };
}

export interface Progress {
  received: number;
  total: number;
}

export type ToWorker = { init: AssetUrls } | { id: number; request: EngineRequest };
export type FromWorker =
  | { ready: true }
  | { failed: string }
  | { id: number; progress: Progress }
  | { id: number; value: unknown }
  | { id: number; error: string };
