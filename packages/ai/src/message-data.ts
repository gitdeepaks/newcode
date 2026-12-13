import { undoNoteSchema } from "./checkpoints/undo-note";
import { checksSchema } from "./checks/result";

/** The `data-*` parts a message can have, by what follows `data-`. */
export const messageDataSchemas = {
  undo: undoNoteSchema,
  checks: checksSchema,
};
