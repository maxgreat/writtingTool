import { describe, expect, it } from "vitest";
import { buildProject } from "../project";
import { withLanguage, withTitle } from "../projectSettings";

const project = buildProject({
  root: "/p",
  folderName: "P",
  projectJson: JSON.stringify({ title: "T", language: "en-GB", custom: 1 }),
  files: [],
  skipped: [],
});

describe("the project's title", () => {
  it("is written to project.json with its spaces tidied, keeping what else it holds", () => {
    const write = withTitle(project, "  The   Night\tFerry ")!;
    expect(write.project.title).toBe("The Night Ferry");
    expect(JSON.parse(write.text)).toEqual({ title: "The Night Ferry", language: "en-GB", custom: 1 });
  });

  it("changes nothing when it is the same, and refuses an empty title", () => {
    expect(withTitle(project, " T ")).toBeNull();
    expect(() => withTitle(project, "  ")).toThrow("Give the project a title.");
  });

  it("is written when project.json has none, even if it matches the folder's name", () => {
    const untitled = buildProject({ root: "/p", folderName: "P", projectJson: "{}", files: [], skipped: [] });
    expect(untitled.title).toBe("P");
    expect(JSON.parse(withTitle(untitled, "P")!.text)).toEqual({ title: "P" });
  });

  it("refuses to write a project.json that couldn't be read", () => {
    const broken = buildProject({ root: "/p", folderName: "P", projectJson: "{oops", files: [], skipped: [] });
    expect(() => withTitle(broken, "New")).toThrow();
  });
});

describe("the project's language", () => {
  it("is written to project.json, keeping what else it holds", () => {
    const write = withLanguage(project, " fr-CA ")!;
    expect(write.project.language).toBe("fr-CA");
    expect(JSON.parse(write.text)).toEqual({ title: "T", language: "fr-CA", custom: 1 });
  });

  it("changes nothing when it is the same, and refuses what isn't a language code", () => {
    expect(withLanguage(project, "en-GB")).toBeNull();
    expect(() => withLanguage(project, "")).toThrow("not a language code");
    expect(() => withLanguage(project, "français")).toThrow("not a language code");
  });

  it("refuses to write a project.json that couldn't be read", () => {
    const broken = buildProject({ root: "/p", folderName: "P", projectJson: "{oops", files: [], skipped: [] });
    expect(() => withLanguage(broken, "fr")).toThrow();
  });
});
