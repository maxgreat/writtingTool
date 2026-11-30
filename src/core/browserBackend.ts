import type { Backend, GrammarProblem, Version } from "./backend";
import type { BookLayout } from "./exportSettings";
import { applyChange, type MemoryTree } from "./memoryFiles";
import { buildProject, type ProjectSnapshot } from "./project";

/**
 * Stand-in for the Rust core when the interface runs in a plain browser. It
 * serves the bundled sample project from memory; edits last until the page
 * reloads and never reach the disk.
 */
const PREFIX = "../../sample-project/Example project/";

const sources = import.meta.glob<string>("../../sample-project/Example project/**/*.{md,json,txt}", {
  query: "?raw",
  import: "default",
  eager: true,
});

const tree: MemoryTree = { files: new Map(), folders: new Set() };
for (const [key, text] of Object.entries(sources)) {
  const path = key.slice(PREFIX.length);
  tree.files.set(path, text);
  for (let slash = path.indexOf("/"); slash !== -1; slash = path.indexOf("/", slash + 1)) {
    tree.folders.add(path.slice(0, slash));
  }
}

const ROOT = "(browser preview)";

const inBinder = (path: string) => ["manuscript", "trash"].some((top) => path === top || path.startsWith(`${top}/`));

/** The same rules as the Rust core: keep 20 versions, at most one per ten minutes of editing. */
const VERSIONS_KEPT = 20;
const VERSION_INTERVAL_MS = 10 * 60 * 1000;
/** Versions of each chapter, oldest first. */
let versions = new Map<string, Version[]>();

function keepVersion(chapter: string, text: string, force: boolean): void {
  const kept = versions.get(chapter) ?? [];
  const newest = kept.at(-1);
  const now = Date.now();
  if (newest && ((!force && now - newest.savedAt < VERSION_INTERVAL_MS) || newest.text === text)) return;
  kept.push({ savedAt: newest ? Math.max(now, newest.savedAt + 1) : now, text });
  versions.set(chapter, kept.slice(-VERSIONS_KEPT));
}

function checkRoot(root: string): void {
  if (root !== ROOT) throw new Error("That project is no longer open.");
}

function checkChapter(root: string, chapter: string): string {
  checkRoot(root);
  const text = tree.files.get(chapter);
  if (!chapter.startsWith("manuscript/") || text === undefined) {
    throw new Error(`${chapter} is not a chapter of the example project.`);
  }
  return text;
}

/** The project's own words for the spelling check, as in the Rust core. */
const DICTIONARY = "dictionary.txt";

/**
 * The spelling check, from the dev server (scripts/dev-spelling.mjs): there
 * is no Rust core here. Absent from a build, which has no dev server.
 */
async function devSpelling<T>(request: "check" | "suggest", body: object): Promise<T> {
  const response = await fetch(`/__dev/spelling/${request}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`The dev server couldn't check spelling (${response.status}).`);
  return (await response.json()) as T;
}

/** The grammar check, from the dev server's copy of the Rust core (scripts/dev-core.mjs). */
async function devGrammar(body: object): Promise<GrammarProblem[][] | null> {
  const response = await fetch("/__dev/core/grammar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await response.json()) as { result?: GrammarProblem[][] | null; error?: string };
  if (!response.ok || answer.error) throw new Error(answer.error ?? `The dev server couldn't check grammar (${response.status}).`);
  return answer.result ?? null;
}

/** The export preview's pages, from the dev server's copy of the Rust core. */
async function devCore<T>(request: "layout" | "page", body: object): Promise<T> {
  const response = await fetch(`/__dev/core/${request}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await response.json()) as { result?: T; error?: string };
  if (!response.ok || answer.error !== undefined || answer.result === undefined) {
    throw new Error(answer.error ?? `The dev server couldn't lay out the pages (${response.status}).`);
  }
  return answer.result;
}

/** What the dev server answers for the preview (spelling, grammar, export pages); nothing in a build. */
const devServer: Pick<Backend, "checkWords" | "suggestWords" | "checkGrammar" | "layOutBook" | "bookPage"> = import.meta.env.DEV
  ? {
      checkWords: async (language, words) =>
        (await devSpelling<{ correct: boolean[] | null }>("check", { language, words })).correct,
      suggestWords: async (language, word) =>
        (await devSpelling<{ suggestions: string[] | null }>("suggest", { language, word })).suggestions,
      checkGrammar: (language, paragraphs, server) => devGrammar({ language, paragraphs, server }),
      layOutBook: (book, settings) => devCore<BookLayout>("layout", { book, settings }),
      bookPage: (generation, index) => devCore<string>("page", { generation, index }),
    }
  : {};

function snapshot(): ProjectSnapshot {
  return {
    root: ROOT,
    folderName: "Example project",
    projectJson: tree.files.get("project.json") ?? null,
    dictionary: tree.files.get(DICTIONARY) ?? null,
    files: [...tree.files]
      .filter(([path]) => path.endsWith(".md") && (inBinder(path) || path.startsWith("sheets/")))
      .map(([path, text]) => ({ path, text })),
    folders: [...tree.folders].filter(inBinder).sort(),
    skipped: [],
  };
}

export const browserBackend: Backend = {
  ...devServer,
  kind: "browser",
  canOpenFolders: false,
  canCreateProjects: false,
  openSampleProject: async () => snapshot(),
  openProject: async () => {
    throw new Error("The browser preview can only open the example project.");
  },
  pickProjectFolder: async () => null,
  async listProjects() {
    const { title } = buildProject(snapshot());
    return [{ path: ROOT, title, inAppFolder: true }];
  },
  createProject: async () => {
    throw new Error("The browser preview can only open the example project.");
  },
  async writeFile(root, path, text) {
    checkRoot(root);
    const current = tree.files.get(path);
    if (current === undefined && path !== DICTIONARY) throw new Error(`${path} is not part of the example project.`);
    if (path.startsWith("manuscript/") && current !== undefined && current !== text) keepVersion(path, current, false);
    tree.files.set(path, text);
    return null;
  },
  async applyChanges(root, change) {
    checkRoot(root);
    applyChange(tree, change);
    // Versions follow their chapter or part, as in the Rust core.
    const moved = new Map<string, Version[]>();
    for (const [path, kept] of versions) {
      const move = change.moves.find((m) => path === m.from || path.startsWith(`${m.from}/`));
      moved.set(move ? move.to + path.slice(move.from.length) : path, kept);
    }
    versions = moved;
    return snapshot();
  },
  async listVersions(root, chapter) {
    checkChapter(root, chapter);
    return [...(versions.get(chapter) ?? [])].reverse();
  },
  async restoreVersion(root, chapter, savedAt) {
    const current = checkChapter(root, chapter);
    const version = versions.get(chapter)?.find((v) => v.savedAt === savedAt);
    if (!version) throw new Error("That version is no longer kept.");
    keepVersion(chapter, current, true);
    tree.files.set(chapter, version.text);
    return version.text;
  },
  onCloseRequested: async () => () => undefined,
};
