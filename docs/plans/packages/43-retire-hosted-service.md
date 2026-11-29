# Package 43: Retire the hosted service

Status: in progress (plan ready Nov 29, 2026; 43.1–43.4 built the same day in
draft [#111](https://github.com/agenticML/agenticml-lite/pull/111); see "As built" at the end).

## Goal

Shut down the hosted service at `app.agenticml.xyz` and delete everything it
runs and stores in our AWS account. Afterwards nothing on the site, in the
README or in CI points people at it or depends on it. On Nov 29, 2026 the owner
said: "i dont think there is a use in running it". It costs about $63–70 a
month ([cost estimate](../../../deploy/aws/README.md#cost-estimate)).

After this package agenticml-lite has three ways to run: local tracking, a
self-hosted server, and the AWS template that deploys a server in the user's
own account (3.3). The server code does not change.

## Decisions

Taken by the supervisor with the recommended option, as the owner asked
(see "Decide recommended options"). The owner can overturn any of them before
the build starts.

- **D1. Keep the server code.** Hosted mode (Postgres, S3 objects, Firebase
  sign-in, workspaces with plans and limits, self-serve sign-up, CloudWatch
  metrics, the `[hosted]` extra) is part of the MIT server, and anyone can run
  it. Removing it would be a large, risky change that saves no money.
  `src/` and the wheel are not touched, so no release is needed.
- **D2. Keep `deploy/aws/` as reference.** Keep the template, Dockerfile,
  runbook, `scripts/hosted_check.py`, `scripts/hosted_smoke.sh` and
  `scripts/restore_drill/`, each with a one-paragraph "retired" note at the
  top. With them, the service could come back by running the bootstrap and
  the first deploy again. Keep their static CI (cfn-lint and the image build in
  `test.yml`) and `tests/test_deploy_cloudformation.py`, so they don't rot.
- **D3. Remove the deploy workflow.** `.github/workflows/deploy.yml` deploys
  to our account through the `hosted` environment. That environment is deleted
  in 43.5, and after that every push that touches `src/**` would queue a run
  that can't succeed. Git history keeps the file.
- **D4. Keep the weekly link check and drop the health check.**
  `monitor.yml` and `scripts/monitor_hosted.py` also check the docs site's
  external links every week, and that check is still useful. Remove the
  `/healthz` check. Rename the script to `scripts/monitor_site.py` (and its
  test to `tests/test_monitor_site.py`) and the workflow to "Site link
  monitor". Failures open an issue titled "Site monitor failed" with the
  existing `documentation` label instead of `hosted`. `app.agenticml.xyz`
  stays in `IGNORED_HOSTS`, because history pages still name it.
- **D5. `/hosted/` becomes a retirement page.** It's the URL that went out in
  posts and the README, so it must not 404. The four other hosted pages
  (`quickstart`, `keys`, `workspaces`, `status`) are deleted and redirect to
  `/hosted/` through Astro's `redirects` option. On GitHub Pages these build
  as static pages with a meta refresh. The sidebar's "Hosted service" group
  goes away.
- **D6. Legal pages stay, with a notice at the top.** Terms, Acceptable use
  and Privacy applied to the service while it ran. Each gets a notice: the
  service was retired on the retire date, these terms applied while it ran,
  and service data was deleted on the deletion date. The deletion date is
  filled in by 43.6 once the owner confirms that the data is deleted. The
  policy text is not rewritten.
- **D7. Delete all data and keep no copy.** No export service is offered:
  users' runs are still in their local stores on their training machines,
  because sync copies runs and doesn't move them. The owner deletes the
  final RDS snapshot, the AWS Backup recovery points, every S3 object version,
  the EFS file system, the log groups and the Firebase project, which holds
  the sign-in accounts.
- **D8. Notice to users.** The Terms allow retiring the service "with or
  without notice" ([terms.md](../../../website/src/content/docs/legal/terms.md)).
  If `/admin` shows accounts that aren't the owner's or a test account, the
  owner emails them 7 days before the retire date from
  `contact@agenticml.xyz`, with the wording in Part 43.0. Without such
  accounts, the retire date is the day 43.0 is done.

## Order

The site must not point at a dead app, and the deploy workflow has to stay
until the service is stopped.

1. **43.0 (owner):** check users, send notice if needed, turn sign-up off,
   then stop the service (`desired_count: 0`) on the retire date.
2. **43.1–43.4 (Sonnet):** repo changes on one branch, draft PR to `main`.
   Merge after 43.0, which Pages then deploys.
3. **43.5 (owner):** AWS, DNS, GitHub and Firebase teardown.
4. **43.6 (supervisor, docs):** record the deletion date and the roadmap
   status in a small follow-up PR.

## Part 43.0: before the shutdown (owner)

1. In the dashboard's `/admin`, list accounts and workspaces with runs or
   stored bytes, and note any that aren't the owner's or test accounts.
2. If there are any, email them (bcc) 7 days ahead:
   > The agenticml-lite hosted service at app.agenticml.xyz shuts down on
   > <retire date>. On that date all workspaces, runs and accounts on it are
   > deleted. Your runs are still in your local store (`~/.agenticml`) on the
   > machines you trained on. To keep sharing them, run your own server
   > (https://agenticml.xyz/server/) or deploy one in your AWS account
   > (https://agenticml.xyz/server/deploy-on-aws/). Reply to this email with
   > any questions.
3. Turn open sign-up off: set `HOSTED_OPEN_SIGNUP` to `false` in the `hosted`
   environment and run the deploy workflow (approval as usual).
4. On the retire date, run the deploy workflow with `desired_count: 0`. The
   app stops answering. The load balancer and database keep billing until
   43.5.

## Part 43.1: CI and scripts (Sonnet)

- Delete `.github/workflows/deploy.yml`.
- `test.yml` `deploy-check` job: drop `deploy` from the path filter
  (`\.github/workflows/(deploy|test)\.yml$` becomes `\.github/workflows/test\.yml$`),
  rename the job to "AWS template static checks", and update the comments.
  The steps don't change.
- `git mv scripts/monitor_hosted.py scripts/monitor_site.py` and
  `git mv tests/test_monitor_hosted.py tests/test_monitor_site.py`. Remove the
  health check (`--host`, `AGENTICML_HOST`, `/healthz`, the health constants,
  `check_health`, the health section of the report) and keep the link check.
  Remove `--no-links` too: its help text says "only check /healthz", so
  without the health check it would check nothing. Remove the `host`
  parameters of `run_checks` and `render_report`. Update the docstring and
  the report title ("Site monitor report"). Keep `IGNORED_HOSTS` as it is.
- `monitor.yml`: workflow name "Site link monitor", concurrency group
  `site-monitor`, call the new script, issue title "Site monitor failed",
  label `documentation`. Fix the comments. Keep the weekly schedule.
- `tests/test_website_facts.py`: its exceptions list names
  `scripts/monitor_hosted.py`; change it to the new name.
- `.github/ISSUE_TEMPLATE/bug_report.yml`: remove the "Hosted service
  (app.agenticml.xyz)" option. Leave `release-assets.yml` alone: its hits are
  the self-deploy template (`deploy/aws-self-hosted/`), which stays.
- `deploy/aws/README.md`, `docs/HOSTED.md`, `scripts/restore_drill/README.md`:
  add a short note at the top: "The hosted service at app.agenticml.xyz was
  retired on <retire date>. This is kept as a reference for running hosted
  mode. Our stacks no longer exist, and `deploy.yml` was removed (restore it
  from git history to deploy again)." Add the same one-line note to the
  docstrings of `scripts/hosted_check.py` and `scripts/hosted_smoke.sh`.
  Their default host may stay.

## Part 43.2: site pages (Sonnet)

- `website/src/content/docs/hosted/index.md`: replace the page with a short
  retirement page (title "Hosted service (retired)"). It says what the
  service was and the retire date, that all its data was deleted (no date
  yet; 43.6 adds it), that synced runs remain in users' local stores, and
  what to use now: [self-hosted server](/server/),
  [deploy on AWS](/server/deploy-on-aws/), local tracking. It links to the
  legal pages as they applied and gives the contact address. No limits,
  plans or sign-up.
- Delete `hosted/quickstart.md`, `hosted/keys.md`, `hosted/workspaces.md`
  and `hosted/status.md`. In `website/astro.config.mjs`, add `redirects` from
  `/hosted/quickstart/`, `/hosted/keys/`, `/hosted/workspaces/` and
  `/hosted/status/` to `/hosted/`. Remove the "Hosted service" sidebar group.
  `hosted/index.md` stays reachable through links. If Starlight needs it in
  the sidebar to build, add it as a single entry under "On-prem server" and
  report that.
- Fix every internal link to the deleted pages. Today these pages link into
  `/hosted/`: `releases.md`, `server/index.md`, `server/sync.md`,
  `server/deploy-on-aws.md`, `index.mdx` and `blog/new-home.md`. In the blog
  post, only change link targets, not its text. Also fix anything else the
  links validator flags. Point them at `/hosted/` or drop the link. History stays
  historical: release notes keep saying 3.0 added the hosted service.
- `releases.md` top table: remove the "Hosted service" row and the "includes
  the server and hosted service support" and "2.2 client against the hosted
  service" sentences. In the 3.0 entry, add "(retired <retire date>)" after the
  hosted service bullet.
- `server/sync.md` line 20: remove the "Using the hosted service…" sentence.
- `legal/terms.md`, `legal/privacy.md`, `legal/acceptable-use.md`: add the
  D6 notice as the first block (a Starlight `:::note` aside). Don't edit
  the policy text. Use "Service data is deleted by <deletion date>" with
  a placeholder that 43.6 replaces. Use the planned date from 43.0, the
  retire date plus 7 days, and keep it literal. 43.6 corrects it if the
  owner finishes earlier or later.
- `website/src/content/docs/blog/`: add a short post (`hosted-retired.md`,
  dated the retire date, same frontmatter as `new-home.md`) that says the
  hosted service is retired, why (low use, the cost of running a service
  for few users), that nothing changes for local tracking or self-hosted
  servers, and what to use instead. Keep it under 250 words, in the voice
  of the other posts.

## Part 43.3: landing page, header and banner (Sonnet)

- `index.mdx`:
  - Change the description and hero tagline to "…share them with your team on
    your own server." Remove "on the hosted service or".
  - First hero action: "Get started" → `/getting-started/quickstart/`, with
    `right-arrow`. Second: "Run a server" → `/server/`, secondary. Keep
    GitHub.
  - "Three ways to use it": replace the Hosted service card with "In your AWS
    account" (icon `rocket`, or whichever Starlight icon fits): one stack
    deploys the server with sign-up and sign-in, linking
    [Deploy on AWS](/server/deploy-on-aws/). Change the Self-hosted card text
    to "on your own hardware or inside your network", because AWS now has its
    own card.
  - Documentation cards: replace "Service status" with a card for the
    self-hosted server (`/server/`) or Import (`/guides/import/`). Keep
    eight cards.
- `components/landing/Cta.astro`: "Get started" → quickstart, "Run a server"
  → `/server/`. Remove `SIGN_UP_URL` and update the header comment.
- `components/SocialIcons.astro`: remove the "Sign in" header link and its
  comment. Keep the Docs link from 42.2.
- `routeData.ts`: it only sets the "Hosted service in public preview."
  banner, so delete the file and its `routeMiddleware: './src/routeData.ts'`
  line in `astro.config.mjs`.
- `public/social-preview.png` and the landing images: check whether any
  shows "Sign up" or the hosted URL. If one does, report it and don't edit
  the image. The owner replaces it.
- `website/scripts/overflow-check.mjs`: remove the banner, Sign-in and
  Sign-up checks (`BANNER_TEXT`, `SIGN_IN_URL`, `SIGN_UP_URL` and their
  assertions). Add one check that no built page under `dist/` links to
  `https://app.agenticml.xyz` apart from `/hosted/`, `/legal/*`, `/blog/*`
  and `/releases/`. Keep the 375px and 1280px overflow checks.

## Part 43.4: README, docs and tests (Sonnet)

- `README.md`: remove the hosted bullet, the "Or use the hosted service…"
  line and the Hosted service docs link. In the comparison table, change
  "Hosted option" to "No (self-host, or deploy the AWS template in your
  account)", or the shortest truthful cell the table's style allows.
- `docs/SERVER.md`: describe "Hosted" (line 7) as the multi-workspace
  deployment mode in general, not our service. Line 122 (the hosted service
  sets `contact@`) becomes "The AWS template in `deploy/aws/` sets…" or is
  dropped. Lines 504 and 791 stay (the reference files and the measurement
  are still true).
- `docs/THREAT_MODEL.md`: line 74 says "the hosted service". Make it "a hosted
  (open sign-up) deployment". Line 118 (the protected GitHub `hosted`
  environment) gets "(our retired service)" or goes away. Keep the threat
  analysis.
- `tests/test_website_facts.py`: remove the asserts on the deleted pages
  (`hosted/quickstart.md`, `hosted/workspaces.md`, `hosted/keys.md`, and the
  limits facts on `hosted/index.md`). Keep the asserts on `README.md`,
  `docs/SERVER.md` and `docs/HOSTED.md` if they're still true, and adjust them
  if not. Keep the contact address test, which reads `hosted.yaml` (D2).
  Add `test_no_live_links_to_retired_hosted_service`: no file under
  `website/src/` except `content/docs/hosted/index.md`, `content/docs/legal/`,
  `content/docs/blog/`, `content/docs/releases.md` and `README.md` contains
  `app.agenticml.xyz`.
- `tests/test_monitor_site.py`: drop the health-check tests and keep the
  link-check tests.

## Part 43.5: teardown (owner)

Follows [deploy/aws/README.md, Teardown](../../../deploy/aws/README.md#teardown),
plus the deletions D7 adds. Do this after the 43.1–43.4 PR is merged and
the site is live without hosted links.

1. Turn off RDS deletion protection, then delete stack `agenticml-hosted`
   with the CloudFormation role.
2. Delete the stack's retained resources:
   - Empty both buckets (objects, versions and delete markers), then delete
     them.
   - Delete the EFS file system.
   - Delete the recovery points in vault `agenticml-hosted`, then the vault.
   - Delete the final RDS snapshot and any manual snapshots.
   - Delete the `/aws/ecs/…` and any other log groups the stack left behind.
3. Delete stack `agenticml-hosted-bootstrap`, then its retained resources:
   - ECR repo `agenticml/lite-server`
   - the ACM certificate for `app.agenticml.xyz`
   - SSM parameter `/agenticml/cost-alerts/state`

   Leave the shared GitHub OIDC provider unless no other role uses it.
4. Namecheap: remove the `app` CNAME and the certificate validation CNAME.
   Keep the records for the apex, `www` and mail.
5. GitHub:
   - Delete the `hosted` environment, which removes its variables, secrets
     and reviewer rule.
   - Close any open "Hosted monitor failed" issue.
   - Keep the `hosted` label for history.
6. Firebase: delete the project, which removes the sign-in accounts.
7. Check the bill: Cost Explorer for the next two days shows no ECS, RDS,
   ELB, EFS or VPC public IPv4 charges for the project tag. Note the date
   all data was gone.

## Part 43.6: record (supervisor; docs)

Small docs-only PR to `main`:

- Legal notices and `/hosted/`: set the real deletion date from 43.5.7.
- Roadmap:
  - Product direction: Hosted becomes "retired <date> (package 43)", and
    the revenue line becomes "support and managed installs".
  - Package 43 rows become done.
  - Close the Backlog entries that only concern our hosted service (list
    below), each with one line: "Moot: the hosted service was retired
    (package 43)."
- Memory: update "Product direction" and the hosted progress notes.

Backlog entries that become moot (check each when doing 43.6):
- Move the admin emails to a secret
- Capacity dashboard and metrics
- Turn on autoscaling
- Two-task rolling deploy check
- On-demand EFS backup refused for the operator session
- Check Firebase email and password sign-in on the real project
- Confirm the rotation fix on the Dec 3 rotation
- Time the lineage lookup on hosted EFS
- Package 42.3's "live after a hosted deploy" note
- The hosted deploy approvals still pending for 3.4.0 and package 42
- The "Release follow-ups" items that name the hosted service

Package 42 is merged ([#109](https://github.com/agenticML/agenticml-lite/pull/109)).
Its roadmap rows still say "in review", so mark them done in the same edit.

## Constraints and conventions

- Make no changes to `src/` or the wheel. If a step seems to need one, stop
  and report it.
- Docs style: short sentences, active voice, same voice as the surrounding
  pages. History pages (release notes, blog, past plans in `docs/plans/`)
  are not rewritten, and the old plans keep their hosted text.
- Use a literal date in place of every `<retire date>` and
  `<deletion date>` placeholder before merge. The supervisor sets them from
  the owner's 43.0 date. The coder uses `December 8, 2026` (retire) and
  `December 15, 2026` (deletion) as working values and lists every place
  they appear, so they can be changed in one pass.
- The 375px rule from AGENTS.md applies to the landing page and the
  retirement page.
- Pin nothing new and add no dependencies.

## Edge cases

- **Redirects and the links validator:** redirected paths must not count
  as broken internal links. If `starlight-links-validator` flags links to
  redirect sources, change those links to `/hosted/` rather than turning
  the validator off.
- **Links in old blog posts** to `app.agenticml.xyz`: they stay. The monitor
  ignores the host (D4), and the facts test allows `blog/`.
- **`deploy-check` path filter:** after deploy.yml is gone, a change to
  `deploy/aws/**` must still trigger cfn-lint and the image build.
- **Monitor label:** `documentation` exists in the repo (checked Nov 29,
  2026). `gh issue create --label` fails on a missing label.
- **Merge timing:** if the PR merges before 43.0.4, `deploy.yml` is gone and
  `desired_count: 0` can't be set through the workflow. Then stop the
  service with `aws ecs update-service --desired-count 0` (see the
  runbook's "Manual updates and caveats"). The PR description says
  "merge after 43.0".
- **Sign-in page code (42.3, 40)** stays in the server (D1), and its UI
  tests stay.

## Tests and checks

- `testbed/.venv/bin/python -m pytest -q tests` from the repo root.
- `cd website && npm ci && npm run build`: the build succeeds, the links
  validator passes, and `dist/hosted/quickstart/index.html` (and the other
  three) redirect to `/hosted/`.
- `npm run check:overflow` in `website/` (as `docs.yml` runs it): passes,
  including the new no-hosted-links check, with zero horizontal overflow at
  375px and 1280px.
- `python scripts/monitor_site.py` runs locally and reports links only
  (no `Host:` line, no health section).
- `actionlint` (if available) or a YAML parse of `monitor.yml` and `test.yml`.
- `grep -rn "app.agenticml.xyz" website/src README.md` shows only the
  allowed files.
- The UI tests (`-m ui` from `testbed/`) are not needed: no dashboard
  change.

## Review

The supervisor reviews the diff against this plan, opens the built site
locally at 375px and 1280px (landing, `/hosted/`, a redirect, a legal page),
and checks every `app.agenticml.xyz` hit that remains. No † second review is
needed: nothing touches security code, and the teardown is the owner's.

## Done when

- 43.0 done by the owner, with the retire date recorded.
- The 43.1–43.4 PR is merged to `main` and Pages is deployed. The site
  has no Sign up, Sign in or banner pointing at the app, and `/hosted/`
  and the four redirects work.
- 43.5 done. The bill shows no hosted resources, and DNS for `app` is gone.
- 43.6 merged: deletion date on the legal pages and `/hosted/`, roadmap
  rows done, moot Backlog entries closed.

## As built (Nov 29, 2026)

Sonnet built 43.1–43.4, and the supervisor reviewed them in one round (four
wording fixes). Deviations, all accepted:

- `tests/test_deploy_cloudformation.py`: the `test_deploy_workflow_*` tests
  and their helpers went with `deploy.yml`. The template, cfn-lint and
  pinned-actions tests stay.
- The blog post's front-matter date is `2026-11-29`, because
  `test_blog_posts_have_required_frontmatter` refuses future dates. Set it to
  the retire date at merge, together with the other dates.
- `/hosted/` already states the planned deletion date, like the legal notices.
- Extra wording fixes so the pages stay true: `getting-started/installation.md`,
  `server/keys.md`, the 3.0 status line in `releases.md`, and two
  `app.agenticml.xyz` examples in `docs/SERVER.md`.
- The images (social card, dashboard screenshot, demo GIF) show no Sign up
  and no hosted URL, so none were replaced.

**Before merge:** replace the working dates (`December 8, 2026` and
`December 15, 2026`) and the blog date. Find them with
`grep -rn "December 8, 2026\|December 15, 2026" deploy docs/HOSTED.md scripts website/src`
and `website/src/content/docs/blog/hosted-retired.md:3`.
