import type { Document } from './types';
import { newDocument } from './model';

export class History {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private limit = 100;

  constructor(private doc: Document) {}

  get document(): Document { return this.doc; }

  setDocument(doc: Document): void {
    this.doc = doc;
    this.undoStack = [];
    this.redoStack = [];
  }

  commit(mutator: (doc: Document) => void): void {
    const snapshot = structuredClone(this.doc);
    mutator(this.doc);
    this.undoStack.push(JSON.stringify(snapshot));
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  canUndo(): boolean { return this.undoStack.length > 0; }
  canRedo(): boolean { return this.redoStack.length > 0; }

  undo(): boolean {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.redoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(s);
    return true;
  }

  redo(): boolean {
    const s = this.redoStack.pop();
    if (!s) return false;
    this.undoStack.push(JSON.stringify(this.doc));
    this.doc = JSON.parse(s);
    return true;
  }

  replace(doc: Document): void {
    const snapshot = structuredClone(this.doc);
    this.undoStack.push(JSON.stringify(snapshot));
    this.doc = doc;
    this.redoStack = [];
  }
}

export function emptyDocument(): Document {
  return newDocument();
}
