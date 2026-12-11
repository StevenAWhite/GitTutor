# GitTutor

A project for learning and practicing Git workflows, starting with **Gitflow**.

## Branching model: Gitflow

This repository follows the [Gitflow workflow](https://www.atlassian.com/git/tutorials/comparing-workflows/gitflow-workflow).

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
