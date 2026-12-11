# GitTutor

**Draw Git networks and talk through merge strategies.** GitTutor is a small drawing program for commit graphs: drag to make commits and branches, drop one branch on another to merge, and watch how **merge commits, squash merges and fast-forward-only** shape history differently over time. It is built for two people at one screen (or a screen share), handing the mouse back and forth.

> **Beta.** Feedback welcome in [Issues](https://github.com/StevenAWhite/GitTutor/issues).

## Using it

| Do this | To get |
|---|---|
| Drag right from a branch tip | more commits on that branch (distance = count) |
| Drag off a commit (up/down) | a new branch with a cute name, e.g. `feature/fuzzy-otter` |
| Drag a commit onto another branch | a merge, using the **Merge** strategy chosen in the toolbar |
| Click / Shift-click / drag a box | select commits |
| Right-click (long-press on touch) | merge into…, squash, rebase onto…, cherry-pick, revert, tag, rename, delete |
| Type in the console | the same thing as git commands, e.g. `git switch -b Feature_1; git commit 5` then `git merge Feature_1 main --ff` |

Every gesture prints the git command it ran, so the console doubles as a transcript. Type `help` for the full command list. Highlights:

- `git commit 5`: five commits on the current branch
- `git merge SRC [TARGET] --ff | --ff-only | --no-ff | --squash`: merge SRC *into* TARGET (a tutor shortcut; real git merges into HEAD)
- `git rebase main feature`: replays feature on top of main, animated, with copies marked `C3'`
- `squash C3..C5`: combine commits (like an interactive rebase)
- `demo gitflow`, `demo strategies`: starter networks

When `--ff-only` can't fast-forward, GitTutor highlights the commits in the way and offers a one-click *rebase, then fast-forward*.

### Files and playback

**Save** writes a `.gittutor` file: JSON holding the list of steps (the console commands, with optional captions) plus a snapshot of the final graph. **Open** it, or drop it on the page, and use the timeline (⏮ ◀ ▶ ▶| ⏭) to replay how the network grew, with captions shown on screen. A plain `.txt` file with one command per line (`# caption` lines allowed) opens too.

In Chrome and Edge, GitTutor can be **installed** as an app (it works offline). Save then writes back to the same file, and double-clicking a `.gittutor` file opens it.

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest)
npm run test:e2e   # browser tests (Playwright)
npm run build      # static site in dist/
```

TypeScript + Vite, no framework. `src/model.ts` is the pure commit graph, `src/commands.ts` the console language, `src/layout.ts` / `src/render.ts` / `src/animate.ts` the SVG drawing, and `src/app.ts` the UI. Pushing to `main` deploys to GitHub Pages.

---

## Branching model: Gitflow

This repository itself follows the [Gitflow workflow](https://www.atlassian.com/git/tutorials/comparing-workflows/gitflow-workflow).

```mermaid
gitGraph
    commit id: "init" tag: "v0.1.0"
    branch develop
    checkout develop
    commit id: "start develop"
    branch feature/example
    checkout feature/example
    commit id: "feature work"
    checkout develop
    merge feature/example
    branch release/1.0
    checkout release/1.0
    commit id: "release prep"
    checkout main
    merge release/1.0 tag: "v1.0.0"
    checkout develop
    merge release/1.0
    checkout main
    branch hotfix/1.0.1
    commit id: "urgent fix"
    checkout main
    merge hotfix/1.0.1 tag: "v1.0.1"
    checkout develop
    merge hotfix/1.0.1
```

| Branch       | Branches off | Merges into         | Purpose                                      |
|--------------|--------------|---------------------|----------------------------------------------|
| `main`       | —            | —                   | Official release history; every commit is tagged with a version |
| `develop`    | `main`       | —                   | Integration branch for features              |
| `feature/*`  | `develop`    | `develop`           | New features, one branch per feature         |
| `release/*`  | `develop`    | `main` and `develop`| Release prep: bug fixes, docs, version bumps; no new features |
| `hotfix/*`   | `main`       | `main` and `develop`| Urgent fixes to production releases          |

### Common commands

```bash
# Start a feature
git checkout develop
git checkout -b feature/my-feature
# ...work, commit...
git checkout develop
git merge --no-ff feature/my-feature

# Cut a release
git checkout develop
git checkout -b release/1.0
# ...final fixes...
git checkout main
git merge --no-ff release/1.0
git tag -a v1.0.0 -m "Release 1.0.0"
git checkout develop
git merge --no-ff release/1.0

# Hotfix
git checkout main
git checkout -b hotfix/1.0.1
# ...fix...
git checkout main
git merge --no-ff hotfix/1.0.1
git tag -a v1.0.1 -m "Hotfix 1.0.1"
git checkout develop
git merge --no-ff hotfix/1.0.1
```

## License

Released under the [MIT License](LICENSE).
