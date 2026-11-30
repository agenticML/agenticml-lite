# Package 44: Remove the hosted service

Status: in progress. 44.0–44.4 and 44.6 done; 44.5 partly done (AWS and
GitHub done Nov 29, 2026; the owner's Namecheap DNS, Firebase project and bill
check are left). The first plan (Nov 29, 2026) was built in draft
[#111](https://github.com/agenticML/agenticml-lite/pull/111); it was rescoped
the same day to full removal, see "Rescope" below. 44.0–44.4 are merged in #111.
Renumbered from 43 on Nov 29, 2026, because the dashboard embed package (#110) took 43.

## Goal

Delete the hosted service at `app.agenticml.xyz` and everything it runs and
stores in our AWS account. Afterwards the repo and the site read as if we
never ran a service: the site is docs only, and nothing in the README, docs,
CI or scripts exists only for our service. It costs about $63–70 a month and
has no real users.

The owner, Nov 29, 2026: "i dont think there is a use in running it", then
"i would rather say we delete the entire stack, and just have docs page. no
hosted service at all in the first place".

After this package agenticml-lite has three ways to run: local tracking, a
self-hosted server, and the AWS template that deploys a server in the user's
own account (`deploy/aws-self-hosted/`, 3.3).

## Rescope (Nov 29, 2026)

The first version of this plan retired the service gently: a `/hosted/`
retirement page, a blog post, legal pages with a notice, `deploy/aws/` kept
as reference, and a 7-day notice. That was built in #111 (commit 4890361).
The owner asked for full removal instead, so the next commit on #111 replaces
it. Decisions, taken by the supervisor with the recommended option:

- **R1. Keep the server's hosted-mode code.** Postgres, S3 objects, Firebase
  sign-in, workspaces with plans and limits, CloudWatch metrics and the
  `[hosted]` extra are documented server options (`server/install.md`,
  `reference/configuration.md`, `server/backups.md`) that any self-hoster can
  use. Removing them is a breaking change and a release, not part of turning
  off our service. Comments in `src/` that name deleted files may be fixed
  (comments and docstrings only, no behaviour change, no release). Removing
  the code is a separate decision for the owner.
- **R2. Delete what only our service used:**
  - `deploy/aws/` (templates, Dockerfile, entrypoint, limits, requirements,
    runbook)
  - `scripts/hosted_check.py`, `scripts/hosted_smoke.sh`,
    `scripts/restore_drill/`
  - `docs/HOSTED.md`
  - `.github/workflows/deploy.yml` (already gone in 4890361)
  - their tests: `tests/test_deploy_cloudformation.py`,
    `tests/test_hosted_check.py`, `tests/test_restore_drill.py`, and any
    other test whose only subject is a deleted file
  Git history keeps all of it.
- **R3. The site has no hosted pages.** Delete `website/src/content/docs/hosted/`,
  `legal/` (the terms and policies only covered the service) and
  `blog/hosted-retired.md`. Old links still land somewhere: Astro
  `redirects` send `/hosted/`, its four sub-pages and the three `/legal/`
  pages to `/server/`. The redirect pages say nothing about a service.
- **R4. No mentions in current docs.** README, `docs/*.md` (other than
  `docs/plans/`), the site pages, the remaining blog post and the site's
  release notes stop naming the hosted service, `app.agenticml.xyz`, the
  "public preview", Sign up or Sign in links. The site's release notes say
  what each version added to the package (for 3.0: workspaces, Postgres, S3
  and Firebase sign-in) without a service. `CHANGELOG.md` and `docs/plans/`
  are the project's record and stay as they are.
- **R5. Keep the weekly link monitor** (`scripts/monitor_site.py`,
  `monitor.yml`, as built in 4890361). Remove `app.agenticml.xyz` from
  `IGNORED_HOSTS`, since no page links to it any more.
- **R6. Owner steps get short.** No retire date, no sign-up switch, no blog
  date. If `/admin` shows real accounts (not the owner's or tests), the owner
  emails them first (wording in Part 44.0). Then the PR merges and the owner
  deletes the stacks and data (44.5). All data is deleted; no copy is kept.

## Order

1. **44.0 (owner):** check `/admin` for real users, email them if any.
2. **44.1–44.4 (Sonnet):** the repo removal on #111. Merge to `main`; Pages
   deploys the docs-only site.
3. **44.5 (owner):** AWS, DNS, GitHub and Firebase teardown.
4. **44.6 (supervisor):** roadmap and memory record, small docs-only PR.

The order of 2 and 3 doesn't matter for users (the site no longer links to
the app), but merging first means the site never mentions a dead app.

## Part 44.0: before the teardown (owner)

1. In the dashboard's `/admin`, list accounts and workspaces with runs or
   stored bytes, and note any that aren't the owner's or test accounts.
2. If there are any, email them (bcc) from `contact@agenticml.xyz`:
   > The agenticml-lite hosted preview at app.agenticml.xyz is shutting down,
   > and all workspaces, runs and accounts on it are deleted. Your runs are
   > still in your local store (`~/.agenticml`) on the machines you trained
   > on. To keep sharing them, run your own server
   > (https://agenticml.xyz/server/) or deploy one in your AWS account
   > (https://agenticml.xyz/server/deploy-on-aws/). Reply with any questions.

## Part 44.1: delete the service files (Sonnet)

- `git rm -r deploy/aws scripts/restore_drill docs/HOSTED.md
  scripts/hosted_check.py scripts/hosted_smoke.sh`, and their tests (R2).
  Before deleting a test file, check it tests nothing else (for example the
  self-hosted template). If it does, keep those tests and drop only the
  hosted ones.
- `test.yml` `deploy-check` job: keep cfn-lint for
  `deploy/aws-self-hosted/agenticml.yaml`. Remove the `deploy/aws/` lint
  target and the image build of `deploy/aws/Dockerfile`. Path filter: the
  job runs for `deploy/aws-self-hosted/` and `test.yml` changes. Rename the
  job to "AWS template static checks" (already done) and fix comments.
- Tests that read `deploy/aws/limits.json` or other deleted files
  (`test_server_limits.py`, `test_server_many_processes.py`,
  `test_website_facts.py`, any others `git grep` finds): point them at
  `docs/examples/limits.json` or another kept file, or drop the assertion if
  its only subject was our deployment. Report each change.
- `scripts/monitor_site.py`: remove `app.agenticml.xyz` from
  `IGNORED_HOSTS` and update its test.
- `.github/`: no workflow, template or label rule may name `deploy/aws/`
  (except `deploy/aws-self-hosted/`) or the hosted service.
- `src/`: fix comments and docstrings that point at deleted files (R1). No
  code change; if one seems needed, stop and report.

## Part 44.2: site pages (Sonnet)

- Delete `website/src/content/docs/hosted/` (just `index.md` now),
  `website/src/content/docs/legal/` and `blog/hosted-retired.md`.
- `website/astro.config.mjs`: `redirects` from `/hosted/`,
  `/hosted/quickstart/`, `/hosted/keys/`, `/hosted/workspaces/`,
  `/hosted/status/`, `/legal/terms/`, `/legal/privacy/`,
  `/legal/acceptable-use/` to `/server/`. Remove any sidebar entry, footer
  link or config that names the deleted pages. Description: no hosted words.
- `blog/new-home.md`: remove the hosted-service sentence and list item; the
  rest of the post stays.
- `releases.md`: rewrite hosted lines as package features (R4); no
  "retired" wording, no `app.agenticml.xyz`.
- Every other page under `website/src/`: no "hosted service", "hosted
  preview", `app.agenticml.xyz`, Sign in or Sign up for our service. Words
  like "hosted mode" or "a hosted (open sign-up) deployment" that describe
  a server option a self-hoster can run are fine.
- `index.mdx`, `Cta.astro`, `SocialIcons.astro` stay as built in 4890361;
  check their text and comments for leftovers.

## Part 44.3: site checks (Sonnet)

- `website/scripts/overflow-check.mjs`: the no-app-links check now allows no
  page at all. Its redirect check covers all eight redirects, landing on
  `/server/`. Keep the 375px and 1280px overflow checks.

## Part 44.4: README, docs and facts tests (Sonnet)

- `README.md`, `docs/SERVER.md`, `docs/THREAT_MODEL.md` and any other
  current doc outside `docs/plans/`: remove our service, `app.agenticml.xyz`,
  the GitHub `hosted` environment and links to deleted files. Keep text about
  the hosted (multi-workspace) mode as a server option. `docs/SERVER.md`
  line 791 (a measurement on the hosted filesystem): keep the numbers, drop
  the link to the deleted runbook. The `ContactEmail` sentence (line 122)
  must not name the deleted template.
- `tests/test_website_facts.py`: replace
  `test_no_live_links_to_retired_hosted_service` with
  `test_site_never_mentions_the_hosted_service`: no file under
  `website/src/`, and not `README.md`, contains `app.agenticml.xyz`, and
  no site page contains "hosted service" (case-insensitive). Drop asserts on
  deleted files; the contact-address test reads a kept file or goes away.

## Part 44.5: teardown (owner)

Delete in us-east-2, after #111 is merged. The old runbook is in git history
(`git show 4890361:deploy/aws/README.md`, section "Teardown").

1. Turn off RDS deletion protection, then delete stack `agenticml-hosted`
   with the CloudFormation role.
2. Delete the retained resources: empty and delete both buckets (all
   versions and delete markers), the EFS file system, the recovery points
   and vault `agenticml-hosted`, the final RDS snapshot and any manual ones,
   and the log groups the stack left.
3. Delete stack `agenticml-hosted-bootstrap`, then ECR repo
   `agenticml/lite-server`, the ACM certificate for `app.agenticml.xyz` and
   SSM parameter `/agenticml/cost-alerts/state`. Keep the GitHub OIDC
   provider if another role uses it.
4. Namecheap: remove the `app` CNAME and its certificate validation CNAME.
   Keep the apex, `www` and mail records.
5. GitHub: delete the `hosted` environment; close any "Hosted monitor
   failed" issue.
6. Firebase: delete the project (the sign-in accounts).
7. Two days later, Cost Explorer shows no ECS, RDS, ELB, EFS or public IPv4
   charges for the project tag.

## Part 44.6: record (supervisor)

Docs-only PR to `main`:

- Roadmap: Product direction drops the hosted half; package 44 rows done;
  close the Backlog entries that only concern our service, one line each
  ("Moot: the hosted service was removed (package 44)"). Mark package 42's
  rows done (#109 is merged).
- Memory: update "Product direction" and the hosted progress notes.

Backlog entries that become moot (check each): admin emails to a secret;
capacity dashboard and metrics; turn on autoscaling; two-task rolling deploy
check; on-demand EFS backup for the operator session; Firebase email and
password sign-in on the real project; the Dec 3 rotation check; lineage
lookup timing on hosted EFS; 42.3's "live after a hosted deploy" note; the
pending hosted deploy approvals; "Release follow-ups" items that name the
service.

## Constraints and conventions

- No behaviour change in `src/` and no new dependencies.
- `CHANGELOG.md` and `docs/plans/` are not edited (apart from this plan and
  the roadmap).
- Docs style: short sentences, active voice, the voice of the surrounding
  pages.
- The 375px rule from AGENTS.md applies to the site.

## Edge cases

- **Links validator and redirects:** links to redirect sources must not
  count as broken. If the validator flags one, change the link to its target
  rather than turning the validator off.
- **Self-hosted template:** `deploy/aws-self-hosted/`,
  `release-assets.yml` and `server/deploy-on-aws.md` stay and must keep
  working; its cfn-lint must still run in CI.
- **Shared limits file:** `docs/examples/limits.json` stays; it is the
  documented example.
- **Images:** the social card, screenshot and demo GIF showed no hosted URL
  (checked Nov 29), so none change.

## Tests and checks

- `testbed/.venv/bin/python -m pytest -q tests` from the repo root.
- `cd website && npm ci && npm run build` (Node 22): the build and links
  validator pass, and the eight redirect pages land on `/server/`.
- `npm run check:overflow` in `website/`: passes with zero overflow at 375px
  and 1280px.
- `git grep -n "app.agenticml.xyz" -- . ':!docs/plans' ':!CHANGELOG.md'`
  shows only lines in `src/` (for example the server's own defaults) or
  nothing; each remaining hit is reported.
- `git grep -nE "deploy/aws/|HOSTED\.md|hosted_check|hosted_smoke|restore_drill"
  -- . ':!docs/plans' ':!CHANGELOG.md'` shows nothing.
- YAML parse of `test.yml` and `monitor.yml`.

## Done when

- #111 is merged to `main`, Pages deploys, and the site has no hosted pages
  or mentions; the redirects work.
- 44.5 is done and the bill shows no hosted resources.
- 44.6 is merged.

## Teardown record (Nov 29, 2026)

Part 44.5 (AWS and GitHub) was done by the supervisor with the owner's
approval, in us-east-2. No copy of the hosted service's data is kept. The
leftovers of the old agenticml-server were deleted the next day, see below.

Deleted:

- CloudFormation stacks `agenticml-hosted` and `agenticml-hosted-bootstrap`.
  The monthly budget alert went with the bootstrap stack.
- Retained data: both S3 buckets (3,567 object versions), the EFS file system,
  backup vault `agenticml-hosted` (34 recovery points), and every RDS snapshot
  of the hosted database.
- ECR repository `agenticml/lite-server`, the ACM certificate for
  `app.agenticml.xyz`, and SSM parameter `/agenticml/cost-alerts/state`.
- GitHub: the `hosted` environment. Two waiting "Deploy hosted service" runs
  were cancelled. No monitor issue was open.
- `app.agenticml.xyz` no longer answers. No copy of the service data is kept.
- Part 44.0: the owner checked `/admin`. There were no other accounts, so no
  email was sent.

Left for the owner:

- Namecheap: remove the `app` CNAME and its certificate-validation CNAME. `app`
  still points at the deleted load balancer. Keep the apex, `www` and mail
  records.
- Firebase: delete the project. It still holds the sign-in accounts.
- Cost Explorer: on Dec 1, 2026 (two days later), check for ECS, RDS, ELB, EFS
  or public IPv4 charges.

Deleted later (Nov 30, 2026), with the owner's approval. These were the
leftovers of the old agenticml-server, in us-east-2, and in us-east-1 for
CloudFront and its certificate:

- Three manual RDS snapshots, and log groups
  `/aws/rds/instance/agenticml-db/postgresql` and `/ecs/agenticml-backend`.
- S3 buckets `agenticml-frontend` and `agenticml-user-artifacts` (no copy
  kept), and ECR repository `agenticml/backend`.
- The disabled CloudFront distribution for `dashboard.agenticml.xyz` and its
  origin access control.
- ACM certificates for `api.agenticml.xyz` and `dashboard.agenticml.xyz`.
- SSM parameters `/agenticml/prod/DB_PASSWORD` and
  `/agenticml/prod/CLICKHOUSE_PASSWORD`.
- Security groups `agenticml-ecs-sg`, `agenticml-db-sg`, `agenticml-alb-sg`
  and `agenticml-vm-sg`.
- IAM roles `agenticml-backend-deploy`, `agenticml-frontend-deploy`,
  `agenticml-ecs-execution-role` and `agenticml-ecs-task-role`, and the unused
  `temp_function-role-hqs319xq` with its policy.
- The GitHub OIDC provider `token.actions.githubusercontent.com`.

A re-check found nothing left in any region except the account's IAM users,
which are kept on purpose. The account has no budget alert. None is needed
while nothing is billed, unless resources are created again.

The server's hosted-mode code (Postgres, S3, Firebase, workspaces) stays in
the MIT package for self-hosters.

The Firebase, DNS and bill-check steps are in the roadmap Backlog under
"Owner steps".
