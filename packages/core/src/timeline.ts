import { EventEmitter } from 'node:events';

export interface TimelineEntry {
  t: number;
  type: string;
  message: string;
  [key: string]: unknown;
}

export class Timeline extends EventEmitter {
  startedAt = Date.now();
  entries: TimelineEntry[] = [];

  reset(): void {
    this.startedAt = Date.now();
    this.entries = [];
    this.emit('reset');
  }

  record(type: string, message: string, data: Record<string, unknown> = {}): TimelineEntry {
    const entry: TimelineEntry = { t: Date.now() - this.startedAt, type, message, ...data };
    this.entries.push(entry);
    this.emit('entry', entry);
    return entry;
  }

  format(entry: TimelineEntry): string {
    const seconds = (entry.t / 1000).toFixed(2).padStart(7, ' ');
    return `${seconds}s ${entry.type.padEnd(9, ' ')} ${entry.message}`;
  }

  find(predicate: (entry: TimelineEntry) => boolean): TimelineEntry | undefined {
    return this.entries.find(predicate);
  }

  filter(predicate: (entry: TimelineEntry) => boolean): TimelineEntry[] {
    return this.entries.filter(predicate);
  }
}
