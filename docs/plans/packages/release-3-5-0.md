# Release 3.5.0

Status: plan ready (Nov 29, 2026). Owner merged #110 and asked to bump the
version to 3.5 and push the tag.

## Goal

Publish everything merged to `main` since `v3.4.0` as agenticml-lite 3.5.0:
package 43, "Embed the dashboard in another application" (#110). Package 42
(#109, the landing page) changed only `website/` and needs no release note.
One PR to `main`; after it merges, the annotated tag `v3.5.0` on the merge
commit starts `publish.yml`, which checks that the tag matches
`pyproject.toml` and `__init__.py` and uploads to PyPI.

## Decisions

- **Same shape as 3.4.0** ([plan](release-3-4-0.md)): one PR, raw URLs and
  tag mentions move from `v3.4.0` to `v3.5.0` in it, and `PUBLISHED_TAGS`
  gains `v3.5.0`. The tag is pushed minutes after the merge, so the links are
  broken only for that short gap.
- **Releases page says "Released Nov 29, 2026"** in this PR, since the facts
  test requires a Released status for the package version.
- The 3.4.0 owner-steps Backlog entry is left as is (its GitHub release was
  published Nov 28; recording that is not part of this package).

## Files to touch

1. `pyproject.toml` `version` and `src/agenticml/__init__.py` `__version__`:
   `3.5.0`.
2. `deploy/aws-self-hosted/agenticml.yaml` `AgenticmlVersion` default and
   `tests/test_deploy_self_hosted.py` (the `3.4.0` literals at lines ~53,
   159, 167, 168, 743): `3.5.0`.
3. Pages that say what pip installs today or the current version: 3.5.0.
   `website/src/content/docs/getting-started/installation.md` (line 15),
   `hosted/quickstart.md` (~102), `server/upgrade.md` (~63),
   `server/deploy-on-aws.md` (~89), `deploy/aws-self-hosted/README.md` (~45),
   `deploy/aws/README.md` (~680), `docs/PROTOCOL.md` (~74, User-Agent
   example).
4. Raw URLs and tag mentions `v3.4.0` → `v3.5.0`: `server/sync.md` (~104),
   `server/install.md` (~92, 94), `deploy/systemd/README.md` (8, 33),
   `deploy/private-network/README.md` (~57 "version 3.4.0", ~59 `TAG=`),
   `deploy/aws/README.md` (~802, 805), `docs/SERVER.md` (84, 87). Add
   `'v3.5.0'` to `PUBLISHED_TAGS` in `tests/test_website_facts.py` (keep the
   old ones).
5. `website/src/content/docs/releases.md`: the three version table rows and
   the sentence under them say 3.5.0; a new `## 3.5.0` section above
   `## 3.4.0`:
   - `**Status:** Released Nov 29, 2026 (tag \`v3.5.0\`). On PyPI.`
   - Upgrade note: only the server needs 3.5.0, and only to be shown inside
     another application. Training machines need nothing new. Nothing in the
     store format or the sync protocol changes. A server started without the
     new option answers with the same headers as 3.4.0.
   - The install command (`pip install -U 'agenticml-lite[system]'`).
   - `### Embed the dashboard in another application` (link
     `https://github.com/agenticML/agenticml-lite/blob/main/docs/SERVER.md#showing-the-dashboard-inside-another-application`
     or the site page that holds it, whichever the other release notes use
     for server docs). Bullets, each checked against `docs/SERVER.md`:
     - **Frame origins:** `--frame-ancestors` on `agenticml server serve`
       (repeatable) or `AGENTICML_SERVER_FRAME_ANCESTORS` (spaces or commas);
       https for any host, http only for `localhost` and `127.0.0.1`; IPv6
       literals refused; a bad value stops the server at startup. Only the
       workspace dashboard page `/w/<slug>/` can be framed; everything else
       keeps `frame-ancestors 'none'`. `server up` and `agenticml ui` have no
       option.
     - **Embed mode and theme:** `?embed=1` hides the top bar and the Contact
       control; `theme=dark|light` sets the theme for that page load only.
       Both also work in `agenticml ui`.
     - **Lineage address:** `#/lineage/<run_id>` opens a task's lineage view
       with that run focused; the Lineage button sets it, so Back closes the
       view and a reload reopens it.
     - **Sign-in:** the session cookie stays `SameSite=Strict`, so a framed
       dashboard is signed in only when the embedding page is on the same
       site; otherwise open it in its own tab and sign in.
6. `docs/plans/on-prem-roadmap.md`:
   - The **3.5** release-table row (line ~48) ends with "released Nov 29,
     2026 as 3.5.0 (tag `v3.5.0`, [plan](packages/release-3-5-0.md))", like
     the 3.4 row.
   - The Backlog intro sentence (~670) adds "3.5.0 was released on Nov 29,
     2026."
   - Line 17 area (plan links per release): add the release plan link next
     to the 3.5 package plan if that list links release plans for 3.4; else
     leave it.

Do not touch `src/agenticml_lite.egg-info/` (untracked build output), the
historical sections of `releases.md`, or plan files under
`docs/plans/packages/` that record past releases.

## Checks

- `git grep -n "3\.4\.0"` shows only history (releases.md 3.4.0 section,
  plan files, roadmap history and Backlog, `PUBLISHED_TAGS`).
- `testbed/.venv/bin/python -m pytest -q tests/test_website_facts.py
  tests/test_deploy_self_hosted.py`, then the full root suite.
- Docs site: `npm run build` and `npm run check:overflow` in `website/`
  (Node 22, `~/.nvm/versions/node/v22.23.4`).
- No dashboard code changes, so the UI suite is not required.

## After merge (supervisor via the git agent)

1. `git tag -a v3.5.0 -m "agenticml-lite 3.5.0" <merge sha>` and push it.
2. Watch the Publish to PyPI run; confirm the PyPI JSON lists 3.5.0.
3. Owner: approve the `pypi` environment if it waits, publish the GitHub
   release (`release-assets.yml` attaches `agenticml.yaml`), approve the
   hosted deploy.
4. research-intern: name 3.5.0 in `plans/ui-07-agenticml-embed-mode.md`.

## Done when

`pip install agenticml-lite==3.5.0` installs a server with
`--frame-ancestors`, and the docs say 3.5.0.
