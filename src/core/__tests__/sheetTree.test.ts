import { describe, expect, it } from "vitest";
import { parseSheet, type Sheet } from "../project";
import {
  canHoldSheets,
  canMoveSheet,
  keepChildren,
  nestedSheets,
  parentEdit,
  possibleParents,
  sheetTree,
  sheetsInside,
} from "../sheetTree";

/** A sheet of `kind` named `name`, with `in` and other names if given. */
function sheet(kind: string, name: string, options: { in?: string; aliases?: string[] } = {}): Sheet {
  const lines = [`name: ${name}`];
  if (options.aliases) lines.push(`aliases: [${options.aliases.join(", ")}]`);
  if (options.in !== undefined) lines.push(`in: ${options.in}`);
  return parseSheet(`sheets/${kind}/${name}.md`, `---\n${lines.join("\n")}\n---\n`, []);
}

const id = (kind: string, name: string) => `sheets/${kind}/${name}.md`;
const rows = (sheets: Sheet[], kind: string) =>
  nestedSheets(sheets, kind, sheetTree(sheets)).map(({ sheet: s, depth }) => `${"  ".repeat(depth)}${s.name}`);

describe("sheetTree", () => {
  const places = [
    sheet("places", "Aster", { aliases: ["the Kingdom"] }),
    sheet("places", "Harbor Inn", { in: "Lowmere" }),
    sheet("places", "Lowmere", { in: "the Kingdom" }),
    sheet("places", "Sel"),
    sheet("places", "Varn", { in: "Aster" }),
  ];

  it("puts each sheet in the one its `in` names, by name or another name, at any depth", () => {
    expect(rows(places, "places")).toEqual(["Aster", "  Lowmere", "    Harbor Inn", "  Varn", "Sel"]);
    const tree = sheetTree(places);
    expect(tree.parent.get(id("places", "Varn"))?.name).toBe("Aster");
    expect(tree.children.get(id("places", "Aster"))?.map((s) => s.name)).toEqual(["Lowmere", "Varn"]);
    expect([...sheetsInside(id("places", "Aster"), tree)].sort()).toEqual(
      [id("places", "Harbor Inn"), id("places", "Lowmere"), id("places", "Varn")].sort(),
    );
  });

  it("only links sheets of the same type", () => {
    const sheets = [sheet("characters", "Aster"), sheet("places", "Varn", { in: "Aster" })];
    expect(sheetTree(sheets).parent.size).toBe(0);
    expect(rows(sheets, "places")).toEqual(["Varn"]);
    expect(rows(sheets, "characters")).toEqual(["Aster"]);
  });

  it("leaves at the top a sheet whose `in` names no sheet, or more than one", () => {
    const sheets = [
      sheet("places", "Varn", { in: "Nowhere" }),
      sheet("places", "Lowmere", { in: "Twin" }),
      parseSheet("sheets/places/a/Twin.md", "---\nname: Twin\n---\n", []),
      parseSheet("sheets/places/b/Twin.md", "---\nname: Twin\n---\n", []),
    ];
    const tree = sheetTree(sheets);
    expect(tree.parent.size).toBe(0);
    expect(tree.lost.get(id("places", "Varn"))).toBe("missing");
    expect(tree.lost.get(id("places", "Lowmere"))).toBe("ambiguous");
  });

  it("prefers a sheet's name to another sheet's other name", () => {
    const sheets = [sheet("places", "Aster"), sheet("places", "Old Aster", { aliases: ["Aster"] }), sheet("places", "Varn", { in: "Aster" })];
    expect(sheetTree(sheets).parent.get(id("places", "Varn"))?.name).toBe("Aster");
  });

  it("puts every sheet on a circle at the top, with the sheets in them still inside", () => {
    const sheets = [
      sheet("places", "A", { in: "B" }),
      sheet("places", "B", { in: "A" }),
      sheet("places", "C", { in: "B" }),
      sheet("places", "D", { in: "D" }),
    ];
    expect(rows(sheets, "places")).toEqual(["A", "B", "  C", "D"]);
    const lost = sheetTree(sheets).lost;
    expect([...lost.keys()].sort()).toEqual([id("places", "A"), id("places", "B"), id("places", "D")]);
    expect(new Set(lost.values())).toEqual(new Set(["circle"]));
  });

  it("reads a number as a name", () => {
    const sheets = [sheet("notes", "1984"), sheet("notes", "Plot", { in: "1984" })];
    expect(rows(sheets, "notes")).toEqual(["1984", "  Plot"]);
  });
});

describe("where a sheet may go", () => {
  const sheets = [
    sheet("places", "Aster"),
    sheet("places", "Lowmere", { in: "Aster" }),
    sheet("places", "Harbor Inn", { in: "Lowmere" }),
    sheet("places", "Sel"),
    sheet("characters", "Elena"),
  ];

  it("offers the sheets of its type except itself and those inside it", () => {
    const lowmere = sheets[1];
    expect(possibleParents(sheets, lowmere, sheetTree(sheets)).map((s) => s.name)).toEqual(["Aster", "Sel"]);
  });

  it("makes the edit that names the sheet it goes in, or none", () => {
    expect(parentEdit(sheets, id("places", "Sel"), id("places", "Lowmere"))).toEqual({ parent: "Lowmere" });
    expect(parentEdit(sheets, id("places", "Lowmere"), null)).toEqual({ parent: "" });
  });

  it("refuses a place it can't be, saying why", () => {
    expect(() => parentEdit(sheets, id("places", "Aster"), id("places", "Harbor Inn"))).toThrow(
      "Harbor Inn is already part of Aster.",
    );
    expect(() => parentEdit(sheets, id("places", "Aster"), id("places", "Aster"))).toThrow("can’t be part of itself");
    expect(() => parentEdit(sheets, id("places", "Aster"), id("characters", "Elena"))).toThrow("its own type");
    expect(() => parentEdit(sheets, "sheets/places/Gone.md", null)).toThrow("no longer in the project");
  });

  it("refuses a sheet whose name another sheet of its type also has", () => {
    const twins = [...sheets, parseSheet("sheets/places/old/Sel.md", "---\nname: Sel\n---\n", [])];
    expect(canHoldSheets(twins, twins[3])).toBe(false);
    expect(canHoldSheets(twins, twins[0])).toBe(true);
    expect(() => parentEdit(twins, id("places", "Aster"), id("places", "Sel"))).toThrow(
      "More than one sheet is called Sel.",
    );
  });
});

describe("dropping a sheet on another", () => {
  const sheets = [
    sheet("places", "Aster"),
    sheet("places", "Lowmere", { in: "Aster" }),
    sheet("places", "Harbor Inn", { in: "Lowmere" }),
    sheet("places", "Sel"),
    sheet("places", "Varn", { in: "Nowhere" }),
    sheet("characters", "Elena"),
  ];
  const tree = sheetTree(sheets);
  const can = (name: string, into: string | null) =>
    canMoveSheet(sheets, tree, id("places", name), into === null ? null : id(into === "Elena" ? "characters" : "places", into));

  it("moves it into a sheet of its type, or back to the top", () => {
    expect(can("Sel", "Aster")).toBe(true);
    expect(can("Sel", "Harbor Inn")).toBe(true);
    expect(can("Harbor Inn", "Aster")).toBe(true);
    expect(can("Harbor Inn", null)).toBe(true);
  });

  it("does nothing where it already is", () => {
    expect(can("Lowmere", "Aster")).toBe(false);
    expect(can("Sel", null)).toBe(false);
    // `in` names no sheet, so it already stands at the top.
    expect(can("Varn", null)).toBe(false);
  });

  it("refuses itself, a sheet inside it, another type, or a sheet gone", () => {
    expect(can("Aster", "Aster")).toBe(false);
    expect(can("Aster", "Harbor Inn")).toBe(false);
    expect(can("Sel", "Elena")).toBe(false);
    expect(canMoveSheet(sheets, tree, "sheets/places/Gone.md", null)).toBe(false);
    expect(canMoveSheet(sheets, tree, id("places", "Sel"), "sheets/places/Gone.md")).toBe(false);
  });

  it("refuses a sheet whose name another sheet of its type has", () => {
    const twins = [...sheets, parseSheet("sheets/places/old/Sel.md", "---\nname: Sel\n---\n", [])];
    expect(canMoveSheet(twins, sheetTree(twins), id("places", "Varn"), id("places", "Sel"))).toBe(false);
  });
});

describe("keepChildren", () => {
  it("gives the sheets in a renamed sheet its new name", () => {
    const before = [sheet("places", "Aster"), sheet("places", "Varn", { in: "Aster" }), sheet("places", "Sel")];
    const renamed = parseSheet(id("places", "Aster"), "---\nname: Kingdom of Aster\n---\n", []);
    const after = [renamed, before[1], before[2]];
    expect(keepChildren(before, after, id("places", "Aster"))).toEqual([
      { id: id("places", "Varn"), edit: { parent: "Kingdom of Aster" } },
    ]);
  });

  it("leaves alone sheets that still find it, and does nothing for a sheet with none inside", () => {
    const before = [sheet("places", "Aster", { aliases: ["Old"] }), sheet("places", "Varn", { in: "Old" })];
    const after = [sheet("places", "Aster", { aliases: ["Old", "New"] }), before[1]];
    expect(keepChildren(before, after, id("places", "Aster"))).toEqual([]);
    expect(keepChildren(before, after, id("places", "Varn"))).toEqual([]);
  });
});
