import type { Step } from './session';

export interface Demo {
  label: string;
  title: string;
  steps: Step[];
}

export const DEMOS: Record<string, Demo> = {
  gitflow: {
    label: 'Gitflow',
    title: 'Gitflow: develop, features, a hotfix and a release',
    steps: [
      { cmd: 'git tag v0.1', note: 'main holds releases only. Every commit on it gets a version tag.' },
      { cmd: 'git switch -c develop; git commit', note: 'develop branches off main and collects finished features.' },
      { cmd: 'git switch -c feature/fuzzy-otter; git commit 2', note: 'Each feature gets its own branch off develop.' },
      { cmd: 'git switch develop; git commit', note: 'develop keeps moving while the feature is in progress.' },
      { cmd: 'git switch -c feature/sleepy-panda; git commit 3', note: 'A second feature starts in parallel.' },
      { cmd: 'git switch main; git switch -c hotfix/urgent-fix; git commit', note: 'A production bug: hotfix branches come off main, not develop.' },
      { cmd: 'git merge hotfix/urgent-fix main --no-ff; git tag v0.2', note: 'The hotfix merges into main and gets tagged v0.2…' },
      { cmd: 'git merge hotfix/urgent-fix develop --no-ff; git branch -d hotfix/urgent-fix', note: '…and into develop too, so the fix is not lost.' },
      { cmd: 'git merge feature/fuzzy-otter develop --no-ff; git branch -d feature/fuzzy-otter', note: 'A finished feature merges back into develop with a merge commit.' },
      { cmd: 'git switch -c release/1.0; git commit 2', note: 'A release branch freezes features; only fixes and version bumps from here.' },
      { cmd: 'git merge release/1.0 main --no-ff; git tag v1.0', note: 'The release merges into main and is tagged v1.0…' },
      { cmd: 'git merge release/1.0 develop --no-ff; git branch -d release/1.0', note: '…and back into develop. feature/sleepy-panda is still in progress.' },
    ],
  },
  strategies: {
    label: 'Merge strategies',
    title: 'Three features off a moving main: try merge commit, squash and FF-only',
    steps: [
      { cmd: 'git commit' },
      { cmd: 'git switch -c feature/merge-me; git commit 3', note: 'Try: drag feature/merge-me onto main with "Merge commit".' },
      { cmd: 'git switch main; git switch -c feature/squash-me; git commit 3', note: 'Try: right-click feature/squash-me, "Merge into… (squash)".' },
      { cmd: 'git switch main; git switch -c feature/rebase-me; git commit 3', note: 'Try: git merge feature/rebase-me main --ff-only' },
      { cmd: 'git switch main; git commit 2', note: 'main has moved on, so none of the features can simply fast-forward.' },
    ],
  },
  starter: {
    label: 'Empty Gitflow',
    title: 'Empty Gitflow: main (v0.1) and develop',
    steps: [
      { cmd: 'git tag v0.1' },
      { cmd: 'git switch -c develop; git commit', note: 'Drag off develop to start a feature.' },
    ],
  },
};
