"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentProject, AgentRules, AgentSource, ChosenFile, FileChoice, MadeFile, Outdated, ProposedRule, Review, Rule, RuleSection } from "@markforge/browser";
import type { MarkForgeDocument } from "@markforge/ir";
import type { TargetSummary } from "@/lib/data";
import { engine } from "@/lib/engine";
import type { Picked } from "@/lib/files";
import { glide } from "@/lib/transition";

/**
 * One project on its way to an AGENTS.md: chosen, sent, worked on, decided about, finished.
 *
 * Reading and checking happen in the engine worker on this device. Only the texts that the person
 * has seen in the list and agreed to are sent, and what comes back is checked here again.
 */

export type Phase = "start" | "send" | "working" | "rules" | "questions" | "done";
export type Step = "settings" | "reading" | "missed" | "checking";

/** Files that only the server can read. They are sent whole, and nothing can be taken out first. */
export const isServerRead = (path: string): boolean => /\.(?:pdf|pptx|xlsx)$/i.test(path);

export interface Decision {
  isUsed: boolean;
  /** What the person made of the line. */
  text?: string;
  /** Set when a rule of one folder was moved to the whole project. */
  isForAll?: boolean;
}

/** A line of the file that is there. */
export const keyOf = (o: Outdated): string => `${o.path}:${o.line}`;

export interface Loaded {
  files: ChosenFile[];
  choice: FileChoice;
  project: AgentProject;
  sources: AgentSource[];
  /** What an earlier run noted about its sources. */
  record?: string;
}

const EMPTY: AgentRules = { rules: [], needless: [], dropped: [], start: [], decide: [] };

export function useAgentProject(targets: readonly TargetSummary[]) {
  const [phase, setPhase] = useState<Phase>("start");
  const [step, setStep] = useState<Step>("settings");
  const [message, setMessage] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [found, setFound] = useState<AgentRules>(EMPTY);
  const [own, setOwn] = useState<Rule[]>([]);
  const [decisions, setDecisions] = useState<ReadonlyMap<string, Decision>>(new Map());
  const [answers, setAnswers] = useState<readonly string[]>([]);
  const [isWithModel, setIsWithModel] = useState(true);
  /** Outdated lines that were settled: true to take the line out. */
  const [settled, setSettled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [made, setMade] = useState<{ files: MadeFile[]; record: MadeFile } | null>(null);
  // What was found and decided is in this page only, so leaving it is asked about.
  const isWorkAtRisk = phase === "working" || phase === "rules" || phase === "questions";
  useEffect(() => {
    if (!isWorkAtRisk) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [isWorkAtRisk]);
  const [isModelThere, setIsModelThere] = useState<boolean | null>(null);
  const working = useRef<AbortController | null>(null);

  // Asked once the page is open, because the site can run without a model.
  useEffect(() => {
    fetch("/api/agents").then((r) => r.json() as Promise<{ available: boolean }>).then((r) => setIsModelThere(r.available), () => setIsModelThere(false));
  }, []);

  const go = useCallback((next: Phase) => glide(() => setPhase(next)), []);

  /** Chooses among the files, and reads the chosen ones on this device. */
  const open = useCallback(async (picked: readonly Picked[]) => {
    if (picked.length === 0) return;
    setMessage(null);
    setIsReading(true);
    try {
      const files = withoutTop(picked);
      const byPath = new Map(files.map((f) => [f.path, f.file]));
      const ignores = new Map<string, string>();
      for (const f of files) if (/(?:^|\/)\.gitignore$/.test(f.path) && !/node_modules\//.test(f.path)) ignores.set(f.path.split("/").slice(0, -1).join("/"), await f.file.text());
      const choice = await engine.run({ kind: "agentChoose", files: files.map((f) => ({ path: f.path, size: f.file.size })), ignores });
      if (choice.chosen.length === 0) {
        setMessage("Nothing in there says how to work on the project. Add its README, its guides or its settings files.");
        return;
      }
      const sources = await Promise.all(choice.chosen.map(async (c): Promise<AgentSource> => ({ ...c, bytes: new Uint8Array(await byPath.get(c.path)!.arrayBuffer()) })));
      const here = sources.filter((s) => !isServerRead(s.path));
      const record = await byPath.get(".markforge/agent-rules.json")?.text();
      const project = await engine.run({ kind: "agentRead", sources: here, tree: choice.tree, ...(record !== undefined ? { record } : {}) });
      setLoaded({ files: choice.chosen, choice, project, sources, ...(record !== undefined ? { record } : {}) });
      go("send");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "This project could not be read.");
    } finally {
      setIsReading(false);
    }
  }, [go]);

  const settle = useCallback(async (project: AgentProject["project"], proposed: ProposedRule[], review?: Review) => {
    const result = await engine.run({ kind: "agentSettle", project, proposed, ...(review ? { review } : {}) });
    setFound(result);
    return result;
  }, []);

  /** `without` holds the files the person took off the list. */
  const start = useCallback(async (withModel: boolean, without: ReadonlySet<string> = new Set()) => {
    if (!loaded) return;
    const mine = new AbortController();
    working.current?.abort();
    working.current = mine;
    setMessage(null);
    setFound(EMPTY);
    setOwn([]);
    setAnswers([]);
    setDecisions(new Map());
    setSettled(new Map());
    setIsWithModel(withModel);
    setStep("settings");
    go("working");
    try {
      const wanted = loaded.sources.filter((s) => (!without.has(s.path) || isOwnFile(s.path)) && (withModel || !isServerRead(s.path)));
      const sources = await Promise.all(wanted.map(async (s) => (isServerRead(s.path) && withModel ? { ...s, document: await readOnServer(s, mine.signal) } : s)));
      const read = await engine.run({ kind: "agentRead", sources, tree: loaded.choice.tree, ...(loaded.record !== undefined ? { record: loaded.record } : {}) }, { signal: mine.signal });
      setLoaded({ ...loaded, project: read });
      let result = await settle(read.project, []);
      if (withModel) {
        // Their own agent file is needed here even when it is not to be sent, or it would be written over.
        const files = read.sent.filter((f) => !without.has(f.path));
        const already = result.rules.map((r) => r.text);
        setStep("reading");
        const first = await ask<{ rules: ProposedRule[]; model: string }>({ step: "find", files, already }, mine.signal);
        await settle(read.project, first.rules);
        setStep("missed");
        // What was found already stands when the second look fails.
        const more = await ask<{ rules: ProposedRule[] }>({ step: "missed", files, already, lines: first.rules.map((r) => r.text) }, mine.signal).catch((e: unknown) => {
          if (mine.signal.aborted) throw e;
          return { rules: [] };
        });
        const all = [...first.rules, ...more.rules];
        result = await settle(read.project, all);
        setStep("checking");
        const review = await ask<Review>({ step: "review", files, lines: result.rules.map((r) => r.text), writer: first.model }, mine.signal).catch((e: unknown) => {
          if (mine.signal.aborted) throw e;
          setMessage("The last check did not finish: a second model reads every line again, and it did not answer. Read the lines with care, or start over to try again.");
          return undefined;
        });
        if (review) result = await settle(read.project, all, review);
      }
      const chosen = new Set(result.start);
      setDecisions(new Map(result.rules.filter((r) => !result.decide.includes(r.id)).map((r) => [r.id, { isUsed: chosen.has(r.id) }])));
      go("rules");
    } catch (e) {
      if (mine.signal.aborted) return;
      setMessage(e instanceof Error ? e.message : "Something went wrong. Try again.");
      go("send");
    }
  }, [loaded, go, settle]);

  const stop = useCallback(() => {
    working.current?.abort();
    go("send");
  }, [go]);

  const decide = useCallback((id: string, change: Partial<Decision>) => {
    setDecisions((now) => new Map(now).set(id, { isUsed: true, ...now.get(id), ...change }));
  }, []);

  const addOwn = useCallback((section: RuleSection, text: string) => {
    const rule = written(section, text);
    setOwn((now) => [...now, rule]);
    decide(rule.id, { isUsed: true });
    return rule.id;
  }, [decide]);

  const rules = [...found.rules, ...own];
  const undecided = found.decide.filter((id) => !decisions.has(id));
  const outdated = loaded?.project.outdated ?? [];
  const decideLine = useCallback((o: Outdated, isOut: boolean) => setSettled((now) => new Map(now).set(keyOf(o), isOut)), []);

  const finish = useCallback(async () => {
    if (!loaded) return;
    const used = [...found.rules, ...own].flatMap((r) => {
      const d = decisions.get(r.id);
      const text = (d?.text ?? r.text).replace(/\s+/g, " ").trim();
      if (!d?.isUsed || text === "") return [];
      const { folder, ...rest } = r;
      return [{ ...rest, text, ...(folder !== undefined && !d.isForAll ? { folder } : {}) }];
    });
    const said = questionsFor(found.rules, theirs(loaded)).flatMap((q, i) => (answers[i] ?? "").split("\n").map((l) => l.trim()).filter((l) => l !== "").map((l) => written(q.section, q.say(l))));
    const without = new Map<string, Set<number>>();
    for (const o of loaded.project.outdated) if (settled.get(keyOf(o))) (without.get(o.path) ?? without.set(o.path, new Set()).get(o.path)!).add(o.line);
    try {
      const result = await engine.run({ kind: "agentWrite", rules: [...used, ...said], project: loaded.project.project, without, profiles: targets.filter((t) => t.id === "agents-md"), ...(loaded.record !== undefined ? { record: loaded.record } : {}) });
      if (result.files.length === 0) {
        setMessage("Your files would stay as they are. Choose a line, or answer a question, to change something.");
        return;
      }
      setMade(result);
      setMessage(null);
      go("done");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The file could not be made.");
    }
  }, [answers, decisions, found, own, go, loaded, settled, targets]);

  const reset = useCallback(() => {
    working.current?.abort();
    setMessage(null);
    glide(() => {
      setPhase("start");
      setLoaded(null);
      setFound(EMPTY);
      setOwn([]);
      setDecisions(new Map());
      setAnswers([]);
      setSettled(new Map());
      setMade(null);
    });
  }, []);

  return { phase, step, message, setMessage, isReading, isModelThere, isWithModel, loaded, found, rules, undecided, decisions, answers, setAnswers, outdated, settled, decideLine, made, open, start, stop, decide, addOwn, finish, reset, go };
}

const isOwnFile = (path: string): boolean => /^(?:[^./][^/]*\/)*(?:AGENTS|CLAUDE)\.md$/.test(path);

/** A line a person wrote. It has no source, and needs none. */
const written = (section: RuleSection, text: string): Rule => ({ id: `own_${Math.random().toString(36).slice(2, 12)}`, section, text, sources: [], from: "person", doubts: [] });

export interface Question {
  section: RuleSection;
  ask: string;
  example: string;
  say: (answer: string) => string;
}

const sentence = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);
const isCommand = (s: string): boolean => /^[\w./-]+(?:\s[\w./:<>@="'*-]+)*$/.test(s) && !s.includes("`") && /\s/.test(s);
const quoted = (s: string): string => (isCommand(s) ? `\`${s}\`` : s);

/** What no file can answer, and what these files happen not to say. Five at most. */
/** What the agent files that are there say. Nobody is asked about something they wrote down already. */
export const theirs = (loaded: Loaded | null): string => (loaded?.project.project.existing ?? []).map((f) => f.text).join("\n");

export function questionsFor(rules: readonly Rule[], written = ""): Question[] {
  const all = `${rules.map((r) => r.text).join("\n")}\n${written}`;
  const asks: (Question & { isAsked: boolean })[] = [
    { isAsked: !/\b(?:never|do not|don't) (?:touch|edit|change|modify)\b/i.test(written), section: "rules", ask: "What should an AI tool never touch?", example: "For example: the billing folder", say: (a) => (/^(?:never|do not|don't)\b/i.test(a) ? sentence(a) : `Never touch ${sentence(a.replace(/^(The|My|Our|Any|All|Anything|Everything)\b/, (w) => w.toLowerCase()))}`) },
    { isAsked: true, section: "rules", ask: "What do newcomers get wrong most often?", example: "For example: they forget to run the code generator", say: (a) => `Often done wrong: ${sentence(a)}` },
    { isAsked: !/\bone (?:test|file)|single test|specific test|test (?:file|<)|<file>|<path>/i.test(all), section: "testing", ask: "Nothing says how to run a single test. How do you do it?", example: "For example: pnpm test src/cart.test.ts", say: (a) => `Run a single test like this: ${quoted(a)}.`.replace("..", ".") },
    { isAsked: !/\bRun the tests\b|\btests? with\b|\b(?:npm|pnpm|yarn|bun|make|just|cargo|go|composer|mix|dotnet|mvn|gradlew?|rake)\s+(?:run\s+)?tests?\b|\b(?:pytest|tox|rspec|phpunit|ctest)\b/i.test(all), section: "commands", ask: "Nothing says how to run the tests. How do you do it?", example: "For example: make test", say: (a) => `Run the tests like this: ${quoted(a)}.`.replace("..", ".") },
    { isAsked: !rules.some((r) => r.section === "pullRequests") && !/\bpull requests?\b/i.test(written), section: "pullRequests", ask: "What has to be true before a change is accepted?", example: "For example: a test, and one approval", say: (a) => `Before a change is accepted: ${sentence(a)}` },
  ];
  return asks.filter((q) => q.isAsked).map(({ isAsked: _, ...q }) => q);
}

/** The folder's own name is not part of the project's paths. */
function withoutTop(picked: readonly Picked[]): Picked[] {
  const files = picked.map((p) => ({ ...p, path: p.path.replace(/\\/g, "/") }));
  const top = files[0]!.path.split("/")[0]!;
  return files.every((f) => f.path.startsWith(`${top}/`)) ? files.map((f) => ({ ...f, path: f.path.slice(top.length + 1) })) : files;
}

async function ask<T>(body: object, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/agents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal }).catch((e: unknown) => {
    if (signal.aborted) throw e;
    throw new Error("The server could not be reached. Check your connection and try again.");
  });
  const answer = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(answer.error ?? "The language model did not answer. Try again in a minute, or go on without it.");
  return answer;
}

async function readOnServer(s: AgentSource, signal: AbortSignal): Promise<MarkForgeDocument> {
  const response = await fetch(`/api/read?from=${s.path.split(".").pop()!.toLowerCase()}`, { method: "POST", body: s.bytes as Uint8Array<ArrayBuffer>, signal });
  const answer = (await response.json().catch(() => ({}))) as { document?: MarkForgeDocument; error?: string };
  if (!answer.document) throw new Error(`${s.path.split("/").pop()}: ${answer.error ?? "The server could not read this file."} Take it off the list to go on without it.`);
  return answer.document;
}
