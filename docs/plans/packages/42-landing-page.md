# Package 42: Product landing page at agenticml.xyz

Status: in review (plan ready Nov 29, 2026; built the same day, see "As
built" at the end).

## Goal

Make `https://agenticml.xyz/` a product landing page for the hosted service and
the open-source package. Today `/` is the docs home: a splash page of link
cards. The owner asked on Nov 29, 2026 whether `agenticml.xyz` should point to
the hosted service, with the docs at `/docs`. They agreed instead to keep the
current split, which most products use:

| Host | Serves | Hosting |
| --- | --- | --- |
| `agenticml.xyz` | Landing page at `/`, docs at their current root paths, blog at `/blog/` | GitHub Pages (unchanged) |
| `app.agenticml.xyz` | The hosted app | AWS (unchanged) |

Only `/` changes. Every docs URL (`/getting-started/…`, `/hosted/…`, `/guides/…`,
`/server/…`, `/reference/…`, `/legal/…`, `/releases/`) and every blog URL stays
the same, so nothing published breaks and no redirects are needed. There are no
DNS, AWS or hosting changes.

Reasons the app stays on `app.agenticml.xyz` (recorded so the question is not
reopened without new facts):

- Path routing on one host needs a proxy in front of both Pages and the ALB.
- The docs and the status page stay up when the app is down (Nov 26 outage).
- Docs pages would share the app's origin, cookies and keys.
- Saved sync logins (`--host https://app.agenticml.xyz`), Firebase authorized
  domains and the certificate would all move.

## What the visitor sees

The page is built in order, top to bottom. It is one static page with no
JavaScript of its own.

1. **Header** (Starlight's): logo, search, **Docs**, **Blog**, GitHub icon,
   **Sign in**. *Docs* is new (part 42.2).
2. **Hero:**
   - Title: "Experiment tracking that starts on your laptop".
   - Tagline: "Log every training run as plain files, compare runs side by side
     in a local dashboard, and share them with your team on the hosted service
     or your own server. Open source, MIT licensed."
   - Actions:
     - **Sign up free**: primary, goes to `https://app.agenticml.xyz/login#signup`.
     - **Read the docs**: secondary, goes to `/getting-started/quickstart/`.
     - **GitHub**: minimal, goes to the repo.
   - Image: the dashboard screenshot (`dashboard.png`).
3. **Install strip:** `pip install agenticml-lite` and `agenticml run train.py`
   in one code block, with one line under it: "No code changes. Your args, code,
   model and system metrics are captured. Then run `agenticml ui`." This must
   match the quickstart.
4. **See it in action:** the demo GIF, loaded lazily below the fold. It shows a
   live run, lineage, select and compare, and hover and smoothing. With
   `prefers-reduced-motion: reduce`, the still screenshot shows instead.
5. **Three ways to use it** (cards):
   - **Local:** free, nothing leaves your machine.
   - **Self-hosted server:** your hardware, your network or your AWS account.
   - **Hosted service:** public preview, free plan, no paid plan yet, best
     effort with no SLA.

   Each card links to its docs section (`/getting-started/quickstart/`,
   `/server/`, `/hosted/`). The hosted card has its own **Sign up free** link.
6. **Why agenticml-lite** (feature cards):
   - **Local-first:** links to `/reference/storage/`.
   - **Zero-code tracking:** links to `/guides/zero-code/`.
   - **Compare runs in the dashboard:** links to `/guides/dashboard/`.
   - **Import from TensorBoard, MLflow, W&B and CSV:** links to
     `/guides/import/`.
   - **Fast and small:** about 3 µs per `log()` call and about 8 bytes per
     scalar point. Links to `/reference/storage/`.
   - **Open source:** MIT licensed. Links to the repo.
7. **From the blog:** the three newest posts (title, date, excerpt, link) and
   an "All posts" link. With one post, show one card.
8. **Documentation** (link cards): the current "Start here" cards
   (Installation, Quickstart, Zero-code runs, Python SDK, Dashboard;
   Distributed, resume, disabled) plus Releases and Service status. Anyone
   who bookmarked `/` as the docs home still finds every entry point.
9. **Closing call to action:** "Start tracking in a minute", with
   **Sign up free** and **Read the docs** again.
10. Footer and the Contact us button, unchanged.

The site-wide banner "Hosted service in public preview." stays.

## Part 42.1: landing page (Sonnet)

Files:

- `website/src/content/docs/index.mdx`: rewrite it as above. Keep
  `template: splash`. Set `title` to "Experiment tracking that starts on your
  laptop" and update `description` to match the tagline (at most 160
  characters). Use the Starlight hero `image.file` for the screenshot.
- `website/src/components/landing/`: new Astro components, for example
  `InstallStrip.astro`, `DemoMedia.astro`, `BlogTeaser.astro` and `Cta.astro`.
  Use Starlight's `Card`, `CardGrid` and `LinkCard` wherever they fit.
- `website/src/assets/landing/`: copies of `docs/assets/dashboard.png` and
  `docs/assets/demo.gif`. Do not move the originals, because the README links
  to them. Use `astro:assets` `<Image>`/`<Picture>` for the PNG so the build
  makes WebP and sets width and height. For the GIF:
  - use a plain `<img loading="lazy" decoding="async">` with width and height
    set;
  - wrap it in a `<picture>` with a `<source media="(prefers-reduced-motion:
    reduce)">` pointing to the still image;
  - every image gets a meaningful `alt`.
- `website/public/social-preview.png`: a copy of
  `docs/assets/social-preview.png`. Add `head` entries in the page frontmatter
  for `og:image` and `twitter:image` with the absolute URL
  `https://agenticml.xyz/social-preview.png`, plus `twitter:card` =
  `summary_large_image`. Check first what Starlight already emits, and do not
  emit a tag twice.
- **From the blog:** read the posts with `getCollection('docs')`, filtered to
  ids under `blog/`, sorted by `date` (newest first), first three. Do not
  depend on a `starlight-blog` internal API. Format dates as on the blog (UTC).
  Link to each post's slug. Use the post's `excerpt`; if it is missing, leave
  the excerpt out.
- `website/src/styles/custom.css`: landing styles only, under a `.landing`
  root class or component-scoped `<style>`:
  - Starlight's variables (`--sl-color-*`, `--sl-text-*`), so light and dark
    both work;
  - no new fonts and no external assets;
  - `min-width: 0` and `overflow-wrap: anywhere` where text can be long;
  - the code block in the install strip scrolls inside itself, never the page.
- Remove the line "the current version is 3.4.0" and other version numbers
  from `/`, because they go stale. Version facts live on `/releases/`. First
  check that no facts test reads them from `index.mdx`; if one does, report
  it instead of changing the test.

Copy rules:

- Every claim must match the docs pages it links to. Examples: the free plan
  only, no SLA, MIT, the four import sources, the speed and size numbers from
  `/reference/storage/`.
- Do not quote free-plan limits on `/`. Those numbers are tested on
  `/hosted/` only.
- No "best", "fastest" or comparisons with named competitors. No testimonials,
  user counts or star counts.

## Part 42.2: header Docs link (Sonnet)

- `website/src/components/SocialIcons.astro`: add a **Docs** text link to
  `/getting-started/quickstart/` before the icons, styled like **Sign in**.
  Do not link it to `/`, which is no longer the docs home.
- Check where `starlight-blog` renders its **Blog** link (it overrides
  `ThemeSelect`; see `node_modules/starlight-blog/index.ts`). Put **Docs** next
  to it if that can be done without a second override that clashes with the
  plugin. Otherwise keep it in `SocialIcons`, and report which one you chose.
- **Docs** must show in both the wide header and the mobile menu. Nothing may
  overflow at 375px in either theme.

## Part 42.3: open the Sign up tab from a link (Sonnet)

This is the only change outside `website/`. It ships with the next hosted
deploy. Until then, `#signup` is ignored and the page opens on Sign in, which
is fine.

- `src/agenticml/server/static/firebase-login.js`: on load, if
  `location.hash` is exactly `#signup` and the page is the sign-in page (not
  `/invite`), call `setMode("signup")`. Leave the hash in place, and do not
  change the invite flow's handling of `#token=`. Do nothing when sign-up is
  off or the Sign up tab is hidden.
- UI test in `testbed/tests/test_server_firebase_dashboard.py`:
  - `/login#signup` opens on the Sign up tab;
  - `/login` opens on Sign in;
  - `/login#other` opens on Sign in;
  - `/invite#token=…` behaves as before.
- There is no CSP change and no new request.

## Part 42.4: checks and tests (Sonnet)

- `website/scripts/overflow-check.mjs` already checks every page at 375px in
  both themes. Add a `checkLanding` step for `/`:
  - the hero's Sign up link is `https://app.agenticml.xyz/login#signup`;
  - the Docs header link exists (wide header and mobile menu);
  - there is at least one blog card and its link resolves to a built page;
  - every `<img>` on `/` has non-empty `alt`, and width and height;
  - no horizontal overflow at 1280px either, in both themes;
  - the GIF is not requested before the visitor scrolls (check the network
    log at 375px and at 1280px before scrolling). If lazy loading cannot be
    checked reliably, report it rather than adding a flaky check.
- `tests/test_website_facts.py`: add a test that the landing copies in
  `website/src/assets/landing/` and `website/public/social-preview.png` are
  byte-identical to their originals in `docs/assets/`. When
  `scripts/make_readme_images.py` regenerates the README images, the test then
  says to copy them again. Name that in the failure message.
- Keep the existing guard tests passing: no old github.io URL, no
  `/agenticml-lite` prefix, blog frontmatter, contact address.

## Constraints and conventions

- Starlight 0.42.6, Astro 7.4.0 and starlight-blog 0.30.2 stay as they are.
  **No new npm dependencies.** If one seems needed, stop and report.
- No third-party scripts, analytics, trackers, embeds or web fonts.
- Do not change other docs pages, the sidebar or the blog, apart from what
  part 42.2 needs.
- Page weight: before the visitor scrolls, `/` should load under 400 KB
  (HTML, CSS, JS and the hero image), not counting the lazy GIF. Report the
  measured number.
- Node 22 (`website/.nvmrc`). Build with `npm ci && npm run build && npm run
  check:overflow`.

## Edge cases

- A visitor with JavaScript off sees the whole page. It is static.
- Reduced motion shows the still image instead of the GIF.
- With one blog post, show one card and no empty slots.
- A long post title wraps; it does not overflow.
- Dark and light themes both have readable contrast on the hero and the
  cards. Use the Starlight tokens rather than fixed colors.
- `www.agenticml.xyz/` and the old github.io root still redirect to the new
  `/` (this is the Pages setup and is unchanged).

## Checks

- In `website/` with Node 22: `npm ci && npm run build && npm run
  check:overflow`. The link validator must pass.
- `testbed/.venv/bin/python -m pytest -q tests` from the repo root.
- `.venv/bin/python -m pytest -q -m ui` from `testbed/` (part 42.3).
- `npm run preview`, then look at `/` at 375px and 1280px in both themes.
  The supervisor reviews screenshots of each.

## Review

Parts 42.1, 42.2 and 42.4 are docs-site only. Part 42.3 changes the sign-in
page script but adds no request, CSP or auth change, so it needs no † second
review. The supervisor reviews all of it.

## Done when

- The tests and checks above pass and the PR is merged to `main`.
- After the Docs workflow deploys:
  - `https://agenticml.xyz/` shows the landing page;
  - every old docs and blog URL still returns 200;
  - the header shows **Docs**.
- After the next hosted deploy, the **Sign up free** button opens the Sign up
  tab.

## As built (Nov 29, 2026)

Sonnet built all four parts. The supervisor approved these changes to the plan
during review:

- **Hero and demo are one block.** Starlight's hero `image.file` forces a
  400×400 box, which cropped the wide screenshot. And the screenshot and the
  GIF showed nearly the same dashboard. So `HeroMedia.astro` shows the
  screenshot under the hero text as a `<details>` poster with a **Watch the
  demo** button. Opening it swaps in the GIF in the same box. There is no
  separate "See it in action" section and still no JavaScript.
  - Why: Chromium starts lazy images about 1250px before they reach the
    viewport. On a page this short, `loading="lazy"` alone downloaded the
    1.3 MB GIF on every visit.
  - With the demo behind a click, a fresh browser makes no GIF request on load
    or after scrolling, at 375px and 1280px. `overflow-check.mjs` checks this.
- **The title** may run wider than the tagline (60rem, `text-wrap: balance`),
  so it takes two lines at 1280px.
- **Docs link** is in `SocialIcons.astro`. Next to Blog would need a second
  `ThemeSelect` override that clashes with starlight-blog.
  - The splash template has no mobile menu, so at 375px `/` shows no header
    links (Sign in already behaved this way). The page's own buttons cover it.
  - The mobile-menu check runs on `/getting-started/quickstart/`.
- **Install line** says system metrics need the `system` extra, as
  `installation.md` does.
- **Smaller deviations:**
  - The dashboard card no longer mentions run notes, which the dashboard guide
    says are not shown.
  - The install strip is a plain code block, with no `InstallStrip.astro`.
  - `twitter:card` is not added, because Starlight already emits it.
