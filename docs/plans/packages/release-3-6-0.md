# Release 3.6.0

Status: plan ready (Dec 27, 2026). The owner asked for the version bump in the
same PR as package 45, so that the release can go to PyPI after the merge.

## Goal

Publish package 45 ([plan](45-init-env-metric-direction.md)) as agenticml-lite
3.6.0. Since `v3.5.0`, `main` also removed our hosted service (package 44,
#111); check `git log v3.5.0..origin/main` and the diff of `src/` for anything
else a user would notice, and name it in the notes.

## Decisions

- **Minor version:** `init()` reading more variables is a new feature, and it
  changes behaviour for a script that already runs with them set.
- **Same shape as 3.5.0** ([plan](release-3-5-0.md)), but in the package's own
  PR. Raw URLs and tag mentions move to `v3.6.0`, and `PUBLISHED_TAGS` gains
  it. They are broken only until the owner pushes the tag, so the tag should
  follow the merge directly.
- **Date:** the releases page says Dec 27, 2026, since the facts test needs a
  Released status. If the tag is pushed on another day, change it there and in
  the roadmap.

## Files to touch

1. `pyproject.toml`, `src/agenticml/__init__.py`: `3.6.0`.
2. `deploy/aws-self-hosted/agenticml.yaml` (`AgenticmlVersion` default) and
   the literals in `tests/test_deploy_self_hosted.py`.
3. Every page that names the current version or the `v3.5.0` tag: find them
   with `git grep -n "3\.5\.0"`. Leave history alone: the 3.5.0 section of
   `releases.md`, plan files, roadmap history, older `PUBLISHED_TAGS` entries,
   `website/package-lock.json`.
4. `tests/test_website_facts.py`: add `'v3.6.0'` to `PUBLISHED_TAGS`.
5. `website/src/content/docs/releases.md`: version table, the sentence under
   it, and a `## 3.6.0` section above `## 3.5.0`.
6. `docs/plans/on-prem-roadmap.md`: a 3.6 row in the release table, a
   `### 3.6` section with the package 45 rows, the Backlog intro sentence, and
   an owner step for the tag.

## Checks

- `git grep -n "3\.5\.0"` shows only history.
- The full root suite and the UI suite.
- `python -m build` and `twine check dist/*` (what `publish.yml` runs), and a
  clean-venv install of the wheel reports 3.6.0.
- `npm run build` and `npm run check:overflow` in `website/`.

## After merge (owner)

1. `git tag -a v3.6.0 -m "agenticml-lite 3.6.0" <merge sha>` and push it;
   `publish.yml` uploads to PyPI.
2. Approve the `pypi` environment if it waits; publish the GitHub release.

## Done when

`pip install agenticml-lite==3.6.0` works and the docs say 3.6.0.
