import type { Sheet } from "../core/project";
import { plural } from "./dom";
import { MenuItem } from "./Popover";
import { newSheetInLabel, sheetNoun } from "./sheets";

export interface SheetMenuItemsProps {
  sheet: Sheet;
  /** How many sheets are inside it, at any depth. */
  inside: number;
  onEdit(): void;
  /** Asks, in place, for the name of a new sheet of its type inside it. */
  onNewInside(): void;
  onTrash(): void;
}

/**
 * A sheet's menu, on its row in the binder and in its type's list in the
 * inspector: Edit opens its form in the inspector; New place in Aster (or
 * character, note, sheet) makes a sheet inside it; Move to Trash, after a
 * gap, asks nothing first, since the binder's Trash puts the sheet back. The
 * sheets inside it don't go with it, unlike a part's chapters, so the item
 * says they stay: they stand at the top of their type until it is restored.
 */
export function SheetMenuItems({ sheet, inside, onEdit, onNewInside, onTrash }: SheetMenuItemsProps) {
  const noun = sheetNoun(sheet.kind);
  return (
    <>
      <MenuItem noCheck onSelect={onEdit}>
        Edit
      </MenuItem>
      <MenuItem noCheck onSelect={onNewInside}>
        {newSheetInLabel(sheet)}
      </MenuItem>
      <div className="popover-gap" role="none" />
      <MenuItem noCheck onSelect={onTrash}>
        {inside === 0 ? "Move to Trash" : `Move to Trash, leaving its ${plural(inside, noun, `${noun}s`)}`}
      </MenuItem>
    </>
  );
}
