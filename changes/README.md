# Unreleased changes

Each pull request that changes what users see adds one file here instead of
editing `CHANGELOG.md`, so pull requests merged one after another never
conflict. Name it after the branch (`fix-pivot-total.md`) and write the
changelog's sections in it:

```markdown
### Fixed

- What a user sees now, in a sentence or two.
```

The sections are `Added`, `Changed`, `Fixed` and `Removed`. CI checks every
file with `node scripts/changelog.mjs --check`. A release moves them under
`## Unreleased` in `CHANGELOG.md` with `node scripts/changelog.mjs --fold`,
which also deletes them, and then dates that section.
