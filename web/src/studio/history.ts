import type { LayerName } from './types.ts';

export interface EditCommand {
  label: string;
  dirtyLayers: LayerName[];
  dirtyChunks?: Set<string>;
  execute(): void;
  revert(): void;
}

export class HistoryManager {
  private undoStack: EditCommand[] = [];
  private redoStack: EditCommand[] = [];
  private savedCursor = 0;

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get isDirty(): boolean {
    return this.undoStack.length !== this.savedCursor;
  }

  get undoLabel(): string | null {
    return this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1].label : null;
  }

  get redoLabel(): string | null {
    return this.redoStack.length > 0 ? this.redoStack[this.redoStack.length - 1].label : null;
  }

  executeAndPush(cmd: EditCommand): void {
    cmd.execute();
    this.pushExecuted(cmd);
  }

  pushExecuted(cmd: EditCommand): void {
    if (this.undoStack.length < this.savedCursor) {
      // Saved state lived on redo branch that is now truncated
      this.savedCursor = -1;
    }
    this.undoStack.push(cmd);
    this.redoStack.length = 0;
  }

  undo(): EditCommand | null {
    const cmd = this.undoStack.pop();
    if (!cmd) return null;
    cmd.revert();
    this.redoStack.push(cmd);
    return cmd;
  }

  redo(): EditCommand | null {
    const cmd = this.redoStack.pop();
    if (!cmd) return null;
    cmd.execute();
    this.undoStack.push(cmd);
    return cmd;
  }

  markSaved(): void {
    this.savedCursor = this.undoStack.length;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.savedCursor = 0;
  }
}
