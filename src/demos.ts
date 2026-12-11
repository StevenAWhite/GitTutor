export interface Demo {
  label: string;
  title: string;
  steps: string[];
}

export const DEMOS: Record<string, Demo> = {
  gitflow: {
    label: 'Gitflow',
    title: 'Gitflow: develop, features, a hotfix and a release',
    steps: [
      'git tag v0.1',
      'git switch -c develop; git commit',
      'git switch -c feature/fuzzy-otter; git commit 2',
      'git switch develop; git commit',
      'git switch -c feature/sleepy-panda; git commit 3',
      'git switch main; git switch -c hotfix/urgent-fix; git commit',
      'git merge hotfix/urgent-fix main --no-ff; git tag v0.2',
      'git merge hotfix/urgent-fix develop --no-ff; git branch -d hotfix/urgent-fix',
      'git merge feature/fuzzy-otter develop --no-ff; git branch -d feature/fuzzy-otter',
      'git switch -c release/1.0; git commit 2',
      'git merge release/1.0 main --no-ff; git tag v1.0',
      'git merge release/1.0 develop --no-ff; git branch -d release/1.0',
    ],
  },
  strategies: {
    label: 'Merge strategies',
    title: 'Three features off a moving main: try merge commit, squash and FF-only',
    steps: [
      'git commit',
      'git switch -c feature/merge-me; git commit 3',
      'git switch main; git switch -c feature/squash-me; git commit 3',
      'git switch main; git switch -c feature/rebase-me; git commit 3',
      'git switch main; git commit 2',
    ],
  },
  starter: {
    label: 'Empty Gitflow',
    title: 'Empty Gitflow: main (v0.1) and develop',
    steps: ['git tag v0.1', 'git switch -c develop; git commit'],
  },
};
