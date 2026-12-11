# GitTutor

**A drawing program for Git networks, built for talking through merge strategies.**

Two people share one screen (in the room or over a screen share) and pass the mouse back and forth. You drag out commits and branches, drop one branch onto another to merge, and watch how **merge commits, squash merges and fast-forward-only** shape history differently, and how complexity builds up as a network grows. Most sessions are simple Gitflow networks, so that is what GitTutor makes easy.

> **Beta.** Ideas and bugs welcome in [Issues](https://github.com/StevenAWhite/GitTutor/issues).

It is a single-user, offline web app. There is no server and no account, and nothing leaves your machine. A network is a file you open, edit, save and play back.

---

## Quick start

1. Open the app and pick **Demos → Gitflow**.
2. Press **⏮** then **▶** to watch the network grow, step by step, with captions.
3. Drag from any commit to add your own work, or type in the console at the bottom:

```text
git switch -b Feature_1; git commit 5
git merge Feature_1 main --ff
```

## Drawing

| Gesture | Result |
|---|---|
| Drag forward from a branch tip | Adds commits to that branch. The farther you drag, the more commits. |
| Drag sideways off any commit | Starts a new branch with a cute name, such as `feature/fuzzy-otter` or `hotfix/sleepy-panda`. |
| Drag a commit onto another branch | Merges it, using the **Merge** strategy chosen in the toolbar. |
| Click, Shift-click, or drag a box | Selects commits. |
| Right-click (long-press on touch) | Opens the menu: merge into…, squash, rebase onto…, cherry-pick, revert, reset, tag, rename, delete. |
| Double-click | Switches to that branch or commit. |
| **⇄ / ⇅** button | Flips between horizontal (time left → right) and vertical (main on the left, newest at the top). |
| **Labels** | *Minimal* shows quiet branch names, with commit ids on hover. *Full* shows labelled pills. |

Every gesture prints the git command it ran, so the console is always a transcript of the discussion.

## The console

The `git` prefix is optional, and commands can be chained with `;` or `&&`. Type `help` in the app for the full list.

| Command | Meaning |
|---|---|
| `git commit 5` | Five commits on the current branch. |
| `git switch -c NAME [start]` | Create a branch and switch to it. `-b`, `checkout -b` and `branch -b` work too. Leave out NAME for a cute name. |
| `git merge SRC [TARGET] --ff` | Merge SRC **into** TARGET. This is a tutor shortcut; real git merges into HEAD. |
| `--no-ff` / `--squash` / `--ff-only` | Always make a merge commit / make one squashed commit / only move the label. |
| `git rebase UPSTREAM [BRANCH]` | Replay a branch onto UPSTREAM. Rebased copies are marked `C3'`, and the move is animated. |
| `squash 3` / `squash C3..C5` | Combine commits into one, like an interactive rebase. |
| `cherry-pick`, `revert`, `reset --hard`, `tag`, `branch -d/-m`, `log`, `status`, `gc` | The usual. |
| `demo gitflow` / `demo strategies` / `new` | Load a starter network, or start a blank one. |

## The three strategies it is built to compare

| Strategy | What you see | Trade-off |
|---|---|---|
| **Merge commit** (`--no-ff`) | A new commit with two parents joins the branch back. | Shows exactly when work came together, but history branches out. |
| **Squash** (`--squash`) | One new single-parent commit on the target, with a dashed link back to the branch. | Keeps main linear, but the branch still looks unmerged and its commits stay separate. |
| **Fast-forward only** (`--ff-only`) | The target's label simply moves forward. | Perfectly linear, but it **fails** once the target has moved on. GitTutor then highlights the commits in the way and offers a one-click, animated **rebase, then fast-forward**. |

Commits left behind by a rebase, squash or reset stay on screen in a faded "unreachable" row (toggle **Unreachable**). This shows that rewriting history makes copies rather than moving the originals.

## Files and playback

- **Save / Open** use a `.gittutor` file. You can also drop a file onto the page to open it. Chrome and Edge save straight back to the same file; other browsers download a copy.
- The **timeline** (⏮ ◀ ▶ ▶| ⏭, plus a scrubber) steps through the network's history. Each step replays its console output, and a step can carry a caption, which is shown on screen during playback.
- Changing the network partway through the timeline asks before it throws away the later steps.
- A plain **text file** with one command per line also opens, which is an easy way to write a lesson. `# lines` become captions.
- In Chrome and Edge the app can be **installed** and runs offline. Double-clicking a `.gittutor` file then opens it.

---

## Design

### Principles

1. **One language for everything.** Every mouse action is translated into the same command text the console accepts, and that text is what runs. Learners see the real git equivalent of every gesture, and there is only one code path to get right.
2. **The history is the document.** A network is stored as its list of steps, not as a picture. Undo/redo, playback, saving and loading all come from replaying steps. Nothing about positions is saved, so a file can never contain a stale layout.
3. **Deterministic.** Commit ids (`C1`, `C2`, and `C3'` for a rebased copy) and generated branch names come from fixed sequences, so replaying a file always rebuilds exactly the same picture.
4. **Gitflow-first layout, no jitter.** The layout is a fixed set of swim lanes ordered like a Gitflow diagram: main, hotfix/\*, release/\*, develop, then feature/\*. Time runs along one axis. Lanes that don't overlap in time share a row, so the tree tidies itself without ever jumping around the way a force-directed layout would during a screen share.
5. **Teach through failure.** Instructive failures such as an FF-only refusal are kept in the timeline and replayed during playback, because the failure is the lesson. Typos are not kept.

### How it fits together

```text
 gesture / console line
          │  (gestures become command text)
          ▼
   commands.ts ── parse ──► model.ts (pure commit graph: commit, branch, merge,
          │                  rebase, squash, cherry-pick, revert, reset, tag…)
          ▼
   session.ts  timeline of steps + snapshot after each step
          │      (undo / redo / playback = move a cursor)
          ▼
   layout.ts   logical positions: x = depth in history, y = lane row
          │      + a View that maps them to horizontal or vertical
          ▼
   animate.ts  tween old → new positions (rebased copies fly from their originals)
          ▼
   render.ts   SVG: edges, nodes, labels (text is never rotated)
          ▼
   app.ts      toolbar, pointer and touch gestures, menus, console, timeline, files
```

| File | Responsibility |
|---|---|
| `src/model.ts` | Commit graph as plain JSON: commits `{id, parents, lane, …}`, branches, tags, HEAD. All git operations and ref parsing (`HEAD~2`, `C5^2`). No DOM. |
| `src/commands.ts` | Tokenizer, aliases, and the console grammar. `execute()` runs a whole line against a copy of the graph. |
| `src/session.ts` | The timeline: steps, cursor and snapshots. Reads and writes `.gittutor` files and plain-text scripts. |
| `src/layout.ts` | Lane assignment and packing. `View` handles horizontal and vertical orientation. |
| `src/render.ts` / `src/animate.ts` | Drawing and motion. Geometry is computed in logical space and mapped through the View. |
| `src/names.ts` | Cute branch names with a Gitflow prefix chosen from where the branch starts. |
| `src/demos.ts` | Captioned starter timelines. |
| `src/app.ts`, `index.html`, `src/style.css` | The UI, with light and dark themes and phone-width layout. |
| `public/` | PWA manifest (including the `.gittutor` file handler), service worker, icon. |

### The `.gittutor` file

```json
{
  "format": "gittutor",
  "version": 1,
  "title": "Squash vs merge commit",
  "settings": { "mergeStrategy": "no-ff", "showUnreachable": true, "labels": "minimal", "orientation": "horizontal" },
  "steps": [
    { "cmd": "demo strategies" },
    { "cmd": "git merge feature/squash-me main --squash", "via": "drag", "note": "Squash keeps main linear" },
    { "cmd": "git merge feature/rebase-me main --ff-only", "result": "error" }
  ],
  "cursor": 3,
  "snapshot": { "commits": { "…": "…" }, "branches": { "…": "…" }, "tags": {}, "head": { "branch": "main" } }
}
```

- `steps` is the whole timeline. It is always saved in full, even if you were scrolled back when you saved. `cursor` records where you were.
- `snapshot` is the graph after the last step. On open, the steps are replayed and compared with it. If a future version of GitTutor replays them differently, the saved snapshot is shown instead, with a warning.

### Merge semantics

Merges follow real git, with one convenience: `git merge SRC TARGET` switches to TARGET first.

- `--ff` fast-forwards when it can, and makes a merge commit otherwise.
- `--ff-only` refuses when the branches have diverged, and offers the rebase.
- `--no-ff` always makes a merge commit.
- `--squash` makes a new single-parent commit and deliberately does *not* mark the source branch as merged, just like git.

---

## Development

Requires Node 20 or later.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest): model, commands, session, files, layout
npm run test:e2e   # browser tests (Playwright): gestures, playback, files, phone width, vertical
npm run build      # static site in dist/
```

TypeScript + Vite, with no UI framework. CI runs the build and both test suites on every push and pull request. A push to `main` deploys the site to GitHub Pages (set *Settings → Pages → Source* to **GitHub Actions** once).

### Branching model

This repository itself uses [Gitflow](https://www.atlassian.com/git/tutorials/comparing-workflows/gitflow-workflow):

| Branch | Branches off | Merges into | Purpose |
|---|---|---|---|
| `main` | — | — | Released versions, tagged. Deploys the site. |
| `develop` | `main` | — | Integration branch. |
| `feature/*` | `develop` | `develop` | One branch per feature. |
| `release/*` | `develop` | `main` and `develop` | Release prep: fixes and version bumps only. |
| `hotfix/*` | `main` | `main` and `develop` | Urgent fixes to a release. |

## License

Released under the [MIT License](LICENSE).
