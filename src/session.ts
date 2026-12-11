// A session is a timeline of steps (console lines). The graph is always the result
// of replaying steps[0..cursor). Undo/redo and playback both just move the cursor.

import { createRepo, type MergeMode, type Repo } from './model';
import { execute, isReadOnly, type ExecResult } from './commands';

export interface Step {
  cmd: string;
  via?: 'console' | 'drag' | 'menu';
  note?: string;
  chapter?: string;
  result?: 'error';
}

export interface Settings {
  mergeStrategy: MergeMode;
  showUnreachable: boolean;
  labels: 'minimal' | 'full';
  orientation: 'horizontal' | 'vertical';
}

export interface GitTutorFile {
  format: 'gittutor';
  version: 1;
  title: string;
  created: string;
  settings: Settings;
  steps: Step[];
  /** How many steps were applied when saved (the timeline position). */
  cursor?: number;
  /** Graph after ALL steps. */
  snapshot: Repo;
}

export const DEFAULT_SETTINGS: Settings = { mergeStrategy: 'no-ff', showUnreachable: true, labels: 'minimal', orientation: 'horizontal' };

export interface RunResult extends ExecResult {
  recorded: boolean;
  discarded: number;
}

export class Session {
  title = 'Untitled network';
  created = new Date().toISOString();
  settings: Settings = { ...DEFAULT_SETTINGS };
  steps: Step[] = [];
  cursor = 0;
  /** snapshots[i] = graph after i steps. */
  private snapshots: Repo[] = [createRepo()];

  get repo(): Repo {
    return this.snapshots[this.cursor];
  }

  get canUndo() {
    return this.cursor > 0;
  }

  get canRedo() {
    return this.cursor < this.steps.length;
  }

  run(line: string, via: Step['via'] = 'console'): RunResult {
    const before = this.repo;
    const res = execute(before, line);
    if (isReadOnly(line)) return { ...res, recorded: false, discarded: 0 };
    const changed = JSON.stringify(res.repo) !== JSON.stringify(before);
    // Keep instructive failures (e.g. FF-only refused) in the timeline; drop typos.
    if (!changed && !res.hint) return { ...res, recorded: false, discarded: 0 };
    const discarded = this.steps.length - this.cursor;
    this.steps.length = this.cursor;
    this.snapshots.length = this.cursor + 1;
    const step: Step = { cmd: line };
    if (via && via !== 'console') step.via = via;
    if (!res.ok) step.result = 'error';
    this.steps.push(step);
    this.snapshots.push(res.repo);
    this.cursor++;
    return { ...res, recorded: true, discarded };
  }

  undo(): boolean {
    if (!this.canUndo) return false;
    this.cursor--;
    return true;
  }

  redo(): boolean {
    if (!this.canRedo) return false;
    this.cursor++;
    return true;
  }

  goto(i: number) {
    this.cursor = Math.max(0, Math.min(this.steps.length, i));
  }

  /** Replace the timeline and rebuild every snapshot. Returns false if any step's outcome changed. */
  load(steps: Step[], cursor = steps.length): void {
    this.steps = steps.map((s) => ({ ...s }));
    this.snapshots = [createRepo()];
    for (const s of this.steps) this.snapshots.push(execute(this.snapshots.at(-1)!, s.cmd).repo);
    this.cursor = Math.max(0, Math.min(steps.length, cursor));
  }

  /** Graph after the first i steps. */
  repoAt(i: number): Repo {
    return this.snapshots[Math.max(0, Math.min(this.steps.length, i))];
  }

  /** The whole timeline (never truncated by where the cursor is) plus the cursor. */
  toFile(): GitTutorFile {
    return {
      format: 'gittutor',
      version: 1,
      title: this.title,
      created: this.created,
      settings: { ...this.settings },
      steps: this.steps.map((s) => ({ ...s })),
      cursor: this.cursor,
      snapshot: this.snapshots[this.steps.length],
    };
  }

  /**
   * Load a parsed file. Replays the steps; if the result doesn't match the saved
   * snapshot, the snapshot wins and a warning is returned.
   */
  static fromFile(data: unknown): { session: Session; warning?: string } {
    const f = data as Partial<GitTutorFile>;
    if (!f || f.format !== 'gittutor' || !Array.isArray(f.steps)) throw new Error('Not a GitTutor network file');
    if (f.version !== 1) throw new Error(`Unsupported file version ${String(f.version)}`);
    const steps: Step[] = f.steps.map((s) => {
      if (!s || typeof s.cmd !== 'string') throw new Error('Corrupt step in file');
      const out: Step = { cmd: s.cmd };
      for (const k of ['via', 'note', 'chapter', 'result'] as const) if (typeof s[k] === 'string') (out as any)[k] = s[k];
      return out;
    });
    const session = new Session();
    session.title = typeof f.title === 'string' ? f.title : 'Untitled network';
    if (typeof f.created === 'string') session.created = f.created;
    session.settings = { ...DEFAULT_SETTINGS, ...(f.settings ?? {}) };
    session.load(steps, typeof f.cursor === 'number' ? f.cursor : steps.length);
    let warning: string | undefined;
    if (f.snapshot && canonical(f.snapshot) !== canonical(session.repoAt(steps.length))) {
      warning = 'The saved history no longer replays exactly; showing the saved graph instead (undo history unavailable).';
      session.steps = [];
      session.snapshots = [f.snapshot];
      session.cursor = 0;
    }
    return { session, warning };
  }

  /** Plain-text script: one command per line, "# text" lines become notes on the next step. */
  static fromScript(text: string): Session {
    const steps: Step[] = [];
    let note: string | undefined;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#')) {
        note = (note ? note + ' ' : '') + line.replace(/^#+\s*/, '');
        continue;
      }
      steps.push(note ? { cmd: line, note } : { cmd: line });
      note = undefined;
    }
    const s = new Session();
    s.load(steps);
    return s;
  }
}

function canonical(r: Repo): string {
  const commits = Object.values(r.commits ?? {})
    .map((c) => `${c.id}<${c.parents.join(',')}`)
    .sort();
  return JSON.stringify([commits, r.branches, r.tags, r.head]);
}
