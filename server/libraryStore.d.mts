type Row = { id: string } & Record<string, unknown>;
type Entry = { key: string; rev: number; data: Row | null };

export class LibraryStore {
  constructor(options?: { file?: string | null });
  rev: number;
  epoch: string;
  entries: Map<string, Entry>;
  onChange(listener: () => void): void;
  version(): { epoch: string; rev: number };
  sync(request: { epoch: string | null; since: number; changes: { key: string; baseRev: number; data: object | null }[] }): {
    epoch: string;
    rev: number;
    full: boolean;
    accepted: { key: string; rev: number }[];
    changes: Entry[];
  };
}
