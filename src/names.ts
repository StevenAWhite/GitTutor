import { findBranch, type Repo } from './model';

const ADJ = ['fuzzy', 'sleepy', 'sparkly', 'brave', 'wobbly', 'cosmic', 'tiny', 'jolly', 'sneaky', 'bouncy',
  'grumpy', 'snazzy', 'zippy', 'cuddly', 'dizzy', 'fancy', 'mighty', 'silly', 'sunny', 'witty',
  'plucky', 'breezy', 'crispy', 'dapper', 'gentle', 'happy', 'lucky', 'nimble', 'quirky', 'toasty']; // 30
const ANIMALS = ['otter', 'panda', 'wombat', 'narwhal', 'koala', 'penguin', 'hedgehog', 'llama', 'sloth', 'axolotl',
  'capybara', 'quokka', 'fox', 'puffin', 'lemur', 'alpaca', 'badger', 'gecko', 'owl', 'raccoon',
  'walrus', 'yak', 'marmot', 'platypus', 'beaver', 'corgi', 'dolphin', 'ferret', 'kiwi']; // 29 (coprime with 30)

/** Gitflow-flavoured prefix based on where the branch starts. */
export function prefixFor(repo: Repo, startId: string): string {
  const lane = (repo.commits[startId]?.lane ?? '').toLowerCase();
  if (/^(main|master|trunk)$/.test(lane)) return findBranch(repo, 'develop') ? 'hotfix/' : 'feature/';
  if (lane.startsWith('release')) return 'bugfix/';
  if (lane.startsWith('hotfix')) return 'hotfix/';
  return 'feature/';
}

/** First unused cute name in a fixed sequence, so replays are deterministic. */
export function autoBranchName(repo: Repo, startId: string): string {
  const prefix = prefixFor(repo, startId);
  for (let k = 0; k < 30 * 29; k++) {
    const name = `${prefix}${ADJ[(k * 7) % 30]}-${ANIMALS[(k * 11) % 29]}`;
    if (!findBranch(repo, name)) return name;
  }
  return `${prefix}branch-${Object.keys(repo.branches).length + 1}`;
}
