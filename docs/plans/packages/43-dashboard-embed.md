# Package 43: Embed the dashboard in another application

Status: done (Nov 29, 2026). Planned, corrected against the code before coding, built and reviewed the same day; see "Plan corrections". Not yet committed or released.

## Goal

Let another web application that the operator trusts show the dashboard's run,
compare and lineage views inside a frame, without the dashboard's top bar, by
opening a URL. Nothing changes for a server that does not opt in.

The owner asked for this on Nov 29, 2026, while redesigning research-intern
(the on-prem tool that launches training runs and tracks them with
agenticml-lite): "we should have the agenticml dashboard integrated into the
system", then "we should also have something like, compare runs, and lineage
view". Two ways were on the table: rebuild those views in research-intern, or
frame the dashboard's own pages. The owner chose the second, with the missing
pieces added here first ("upstream first"), so research-intern only picks the
page and frames it.

Three pieces are missing today (checked on `main` at 3.4.0):

- **The dashboard cannot be framed.** `src/agenticml/ui/server.py` sends the
  constant `_CSP`, which ends in `frame-ancestors 'none'`, on every response.
  There is no option.
- **The top bar is always shown.** `index.html` has `<header class="topbar">`
  (breadcrumb, Workspaces, Settings, Admin, session, GitHub, theme). Inside
  another application it is a second navigation bar.
- **The lineage view has no URL.** `#/run/<id>` and `#/compare?runs=…` are
  routes (`route()` in `app.js`). The lineage view is opened only by the
  "Lineage ⤢" button of a task group (`openLineageView(key, task)` inside
  `home()`), so no link can open it.

The requirements from the research-intern side are in that repository:
`plans/ui-07-agenticml-embed-mode.md`. research-intern's tracking tab
(`plans/ui-08-tracking-embed.md` there) waits for the release that contains
this package.

## What the operator and the user see

- **Operator:** `agenticml server serve --frame-ancestors https://lab.example.org`
  (repeatable), or `AGENTICML_SERVER_FRAME_ANCESTORS` with origins separated by
  spaces or commas. Only those origins may show the dashboard page in a frame.
- **User of the embedding application:** a frame whose URL is, for example,
  `https://agenticml.lab.example.org/w/default/?embed=1&theme=dark#/run/<id>`.
  It shows the run page with no top bar, in the dark theme. `#/compare?runs=…`
  and `#/lineage/<run_id>` work the same way.
- **Everyone else:** no change. Without the option the response headers are
  byte-for-byte what they are today, and without `embed=1` the page looks as
  it does today.

## Decisions

- **D1. Only the dashboard page becomes frameable.** The configured ancestors
  apply to the dashboard document of a workspace, which the server serves at
  `/w/<slug>/` (route `workspace_page`, also without the trailing slash).
  `GET /` on the server is a 303 redirect (`routes._home`) and keeps
  `frame-ancestors 'none'`; a frame that loads `/` follows the redirect and the
  browser applies the policy of the final document. `/admin/` serves the same
  `index.html` through the same handler but keeps `'none'`. Sign-in, sign-up,
  invite, the workspace picker, API responses, error responses, redirects and
  static files keep `frame-ancestors 'none'`. A sign-in form must never be
  drawn inside someone else's page.
- **D2. Origins only, from the operator only.** Each value is a web origin
  (`scheme://host[:port]`). `https://` for any host; `http://` only for
  `localhost` and `127.0.0.1`, which is what a
  single-machine install needs. No wildcard, no `'self'`, no scheme-only
  source. No request, cookie or stored setting can add an origin.
- **D3. Embed mode is presentation only.** `embed=1` hides the top bar. It does
  not skip sign-in, roles, read-only mode or any check, and it works whether or
  not the page is actually in a frame.
- **D4. Cookies are not changed.** The session cookie stays `SameSite=Strict`.
  So a framed dashboard is signed in only when the embedding page is on the
  same site as the dashboard, or when sign-in comes from a trusted identity
  proxy header. This is documented, not worked around.
- **D5. The lineage view is addressed by a run id**, not by the task key,
  because a caller that launched a run knows its run id and nothing else.
- **D6. The local dashboard (`agenticml ui`) gets no option** and keeps
  `frame-ancestors 'none'`. **`server up` gets no frame ancestors** (settled
  Nov 29 from the code): `cmd_server_up` (`cli.py` ~787) calls `up()`, which
  calls `serve()` in-process with an explicit `serve_extra` (`up.py` ~780-797)
  and forwards none of the environment-only `serve` settings (`blog_url`,
  `legal_base_url`, `contact_email`, metrics); the installed service runs
  `server up` again. Change neither `cmd_server_up`, `up()` nor the ExecStart
  builder.
- **D7. Embed and theme parameters also work in `agenticml ui`.** `index.html`,
  `app.js` and `app.css` are shared, so `?embed=1`, `?theme=` and
  `#/lineage/<id>` work in the local dashboard too. That is harmless
  (presentation only) and the local dashboard still cannot be framed (D6).
- **D8. In embed mode the Contact control is hidden; the usage banner stays.**
  The embedding application has its own help; the usage banner carries limit
  warnings that matter to the user.

## Part 43.1: `--frame-ancestors` (Sonnet)

Corrected on Nov 29 after checking the code (see "Plan corrections" at the
end). Line numbers are from `main` at 3.4.0.

- `src/agenticml/server/webauth.py` (next to `normalize_legal_base_url` and
  `normalize_blog_url`): `normalize_frame_ancestors(values)` takes an iterable
  of strings and returns a tuple of normalised origins.
  - `None` gives `()`. A `str` (not a list of them) raises `TypeError`, so a
    single string is never iterated character by character.
  - Each value is stripped; empty items are skipped; an empty result is `()`.
  - Allow-list, checked by character on the whole stripped value first: only
    printable ASCII, and none of whitespace, `\ < > " ' ; , * { } | ^ `` ` `` %`
    `? # @`. So a query, a fragment, user info, a wildcard, a quote, a
    semicolon, a comma and an IPv6 zone id are all rejected.
  - It must parse with `urllib.parse.urlsplit` as `https` with a host, or as
    `http` with the host `localhost` or `127.0.0.1`. Any other scheme is
    rejected. The path
    must be `""` or `"/"`.
  - Host: lower-cased, and either DNS labels matching
    `^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$` or an
    IPv4 address. A bracketed IPv6 literal is rejected with a message that
    points to `http://localhost`: Chromium does not accept IPv6 source
    expressions in `frame-ancestors` (checked Nov 29; it logs "does not
    support the source expression" and falls back to `'none'`).
  - Port: read `parts.port` inside `try/except ValueError` (as
    `webauth.py:444-448` does) and re-raise naming the flag. Reject port 0 and
    an empty port (`https://x:`). Keep an explicit port even when it is the
    default (`:443` stays), written as the parsed integer.
  - Output `scheme://host[:port]`, no trailing slash. Drop duplicates, keep
    first-seen order.
  - Every error is `ValueError(f"invalid --frame-ancestors origin {value!r}: <reason>")`
    on one line, flag before the value, value through `repr` (the CLI prints
    only the first line, `cli.py:771`), as `webauth.py:131-132` does.
- `src/agenticml/cli.py`:
  - `p_serve.add_argument("--frame-ancestors", action="append", default=None,
    metavar="ORIGIN", help=…)`; the help names
    `AGENTICML_SERVER_FRAME_ANCESTORS` and says it is repeatable.
  - `_frame_ancestors_from_args(args)`, modelled on `_blog_url_from_args`
    (`cli.py:652-662`): when the flag was given at least once, its values are
    used and the environment is ignored (so `--frame-ancestors ''` means unset
    and still overrides the variable, as `--blog-url ''` does); otherwise
    `re.split(r"[\s,]+", os.environ.get("AGENTICML_SERVER_FRAME_ANCESTORS", ""))`.
    It returns `normalize_frame_ancestors(...)`.
  - Call it inside the existing `try` block of `cmd_server_serve`, next to
    `_blog_url_from_args` (`cli.py` ~747), and set `extra["frame_ancestors"]`
    only when the tuple is non-empty. A bad value makes `cli.main` return 1
    with the message on stderr, the way a bad `--blog-url` does.
- `src/agenticml/server/app.py` (`blog_url` goes to `WebAuth`, not to the
  dashboard server, so this is a new chain):
  - `serve(..., frame_ancestors=())` (~602): `if frame_ancestors:
    extra["frame_ancestors"] = tuple(frame_ancestors)`, next to ~638-639, so
    the default call to `make_server` is unchanged (several tests stub
    `make_server` with fixed signatures).
  - `make_server(..., frame_ancestors=())` (~516) forwards it in the `cls(...)`
    call (~580-585); this covers `IPv6IngestServer`.
  - `IngestServer.__init__(..., frame_ancestors=())` (~269):
    `frame_ancestors = normalize_frame_ancestors(frame_ancestors)` (extend the
    import from `webauth`), then pass `frame_ancestors=...` to
    `super().__init__` (~323-326). Validating here covers Python callers and
    tests, as `WebAuth` does for `blog_url`.
- `src/agenticml/ui/server.py` (must not import `agenticml.server.webauth`:
  `webauth` imports `ui.server`):
  - `DashboardServer.__init__` (~1137) takes `frame_ancestors=()`, an already
    normalised tuple, and stores `self.dashboard_csp`: `None` when empty,
    otherwise `_CSP` with its last directive replaced by
    `frame-ancestors <origins joined by one space>`. Build it once. Guard with
    an explicit check, not `assert` (removed under `python -O`):
    `if not _CSP.endswith("frame-ancestors 'none'"): raise RuntimeError(...)`.
  - `_reset_request_workspace` (~48-50) also sets
    `handler._frameable_document = False`. Handlers are reused across
    keep-alive requests, so this reset is what keeps the flag per request.
  - In the static branch of `_get()` (~2027-2039), after the session-gated
    block and before the `If-None-Match` check: when `name == "index.html"`,
    `getattr(self, "_frameable_document", False)` is true and
    `self.server.dashboard_csp` is set, put it in `headers` as
    `Content-Security-Policy`. The same dict feeds the 200 and the 304
    answers. `_begin` (~1487) already lets a response override the policy this
    way. No other response changes.
  - `serve(root, …)` for `agenticml ui` does not pass the argument.
- `src/agenticml/server/routes.py`: in `_dashboard_get` (~212-215) set
  `handler._frameable_document = (route.name == "workspace_page")` before
  `handler._get()`. This is the only place the flag becomes true. The
  decision comes from the matched route table entry, never from request data.
- `src/agenticml/server/ingest.py`: `_dispatch` (~200-203) resets
  `workspace` and `_effective_path` inline; also reset
  `_frameable_document = False` there (or call `_reset_request_workspace(self)`
  instead of the two inline lines).
- How `/w/<slug>/` reaches the static branch (settled): `IngestHandler._dispatch`
  → `DashboardHandler.do_GET` → `WebAuth.handle` → `routes.dispatch_dashboard`
  → `_dashboard_get` (with `_effective_path = "/"`) → `_get()` → static branch
  with `name == "index.html"`. `/admin/` takes the same path, which is why the
  decision is by route name and not by file name. HEAD is never served for
  these routes (405 or 401), and server mode has no `/static/index.html`.
- Tests, new `tests/test_server_frame_ancestors.py`:
  - Define a local `running(data, **kwargs)` context manager modelled on
    `tests/test_server_web.py:20-30` that forwards kwargs to `make_server`;
    reuse `call`, `login`, `authed`, `csrf` from `test_server_web` and the
    `two`-fixture pattern and `_password_cookie` from
    `tests/test_server_workspace_routes.py:24-37` for the server admin case.
  - Check directives by parsing the policy
    (`dict(p.split(" ", 1) for p in csp.split("; "))`, as
    `tests/test_server_firebase.py:1063` does), not by suffix: the Firebase
    sign-in page widens `script-src` and appends `connect-src`/`frame-src`
    after `frame-ancestors`.
  - `normalize_frame_ancestors`: each accepted form (https host, https with
    port, `:443` kept, `http://localhost:3000`, `http://127.0.0.1`,
    upper-case host lower-cased, trailing slash dropped);
    each rejected form (path, query, fragment, user info, `*`, quote,
    semicolon, comma, whitespace, control character, backslash, `%`,
    non-ASCII host, `https://x:`, port 0, port 65536, `ftp://`, `'self'`,
    `http://[::1]`, `https://[2001:db8::1]`, `https://[v1.x]`,
    `https:`, `http://` on a non-loopback host); duplicates; order; `None`;
    a bare `str` raises `TypeError`; the message contains `--frame-ancestors`
    and the `repr` of the value on its first line.
  - CLI (monkeypatch `agenticml.server.serve` as
    `tests/test_server_firebase.py:1025-1043` does): flag once, flag twice,
    env with spaces, env with commas, env `' , https://a.example ,'`, flag
    over env, `--frame-ancestors ''` with env set means unset, empty env means
    `frame_ancestors` is absent from the kwargs, a bad value makes
    `cli.main(...) == 1` with `--frame-ancestors` and the value in stderr.
  - `make_server(..., frame_ancestors=["https://a.example; script-src *"])`
    raises `ValueError`.
  - Headers through a real server with two origins: authed `GET /w/default/`
    and the document of a second workspace have
    `frame-ancestors <a> <b>` and every other directive equal to `_CSP`'s; a
    conditional `GET` answering 304 carries the same policy. These keep
    `'none'` and otherwise equal `_CSP` exactly: authed `GET /` (303),
    `GET /workspaces`, `GET /admin/` as a server admin, anonymous `GET /login`,
    anonymous `GET /w/default/` (303), `GET /w/nonmember/` (404), an unmatched
    path such as `/api/runs` (404), authed `GET /api/w/default/runs` (200),
    `GET /static/app.js`, `GET /static/login.js`, `GET /healthz`. With
    Firebase configured and the option set, `GET /login` equals
    `firebase_login_csp(...)` unchanged.
  - Keep-alive: on one `http.client.HTTPConnection`, `GET /w/default/` then
    `GET /admin/` (server admin) then `GET /w/default/`: the flag does not
    leak from one request to the next.
  - Without the option, every one of those responses carries exactly today's
    string.
  - `server up` (optional, modelled on `test_cli_up_passes_admin_emails` in
    `tests/test_server_admin_emails.py` ~494): with the variable set, `up`
    does not pass `frame_ancestors`.

## Part 43.2: embed mode and theme parameter (Sonnet)

- New `src/agenticml/ui/static/embed.js`, required (not a fallback): `app.js`
  is a deferred module that waits for its imports, so the parsed top bar can
  paint before it runs, and the dashboard has no blocking theme script today.
  - A classic script (no `type="module"`, no `defer`/`async`) loaded in
    `index.html` `<head>` right after the `app.css` link, before `app.js`.
    An inline script is not allowed by the policy.
  - It reads `new URLSearchParams(location.search)` once. `embed === "1"` sets
    `document.documentElement.dataset.embed = "1"`. `theme` of `"dark"` or
    `"light"` sets `document.documentElement.dataset.theme` to it. Anything
    else does nothing. It never reads or writes storage. No parameters, no
    effect.
  - Serve it in both modes: add `"embed.js": "text/javascript; charset=utf-8"`
    to `_FILES` (`ui/server.py:113-122`); in `routes.py` add
    `_r("GET", r"/static/embed.js", "account", "read", "static_file",
    "static_embed_js", target="embed.js")` next to the `app.js` row (~101);
    add `"static_embed_js": {"method": "GET", "path": "/static/embed.js"}` to
    `EXAMPLES` in `tests/test_server_isolation.py` (~164-167); add
    `"embed.js"` to the pinned file lists in `tests/test_ui.py` (~193, ~205).
- `src/agenticml/ui/static/app.js`:
  - Theme (~545-549): after the stored value is read, when the `theme` query
    parameter is `"dark"` or `"light"` the module's `theme` variable starts
    with that value instead, so `applyTheme()` (~567) keeps what `embed.js`
    set. Nothing is written to `localStorage` at load. The `#theme` button's
    click handler is unchanged: when the button is visible (no `embed=1`) a
    click cycles from the parameter's value and saves as today; on reload the
    parameter wins again.
  - Parse the parameters with the same rule as `embed.js` (fixed values only).
- `src/agenticml/ui/static/app.css` (do not override `--topbar-h`:
  `.focus-overlay > header` uses it as its own `min-height`; the overlays and
  `#app` padding do not depend on the top bar):
  - `[data-embed] .topbar { display: none; }`
  - `[data-embed] .metrics-panel > .toolbar { top: 8px; }` (keep the
    box-shadow mask; `.focus-overlay .metrics-panel > .toolbar { top: 0 }`
    at ~1677 still wins inside the overlay).
  - `[data-embed] .settings-nav { top: var(--s-4); }` and
    `[data-embed] .settings-card { scroll-margin-top: var(--s-4); }`.
  - D8: `[data-embed] .contact-fab { display: none; }` and drop the extra
    bottom padding that `body.has-contact #app` adds, under `[data-embed]`.
    The usage banner stays; add a rule only if its spacing depends on the top
    bar (`app.css` ~3877-3891).
- Navigations (settled from the code): every navigation inside the run,
  compare and lineage views is a hash change or a `#`-relative
  `replaceState`, so `location.search` (and `embed=1`) stays; every full
  navigation leaves the dashboard document (`/login`, `/workspaces`,
  `/w/<other>/`, `/admin/`, from the hidden top bar or from the 401
  handlers). No change is needed. A framed page whose session expires is sent
  to `/login`, which is refused in the frame (D1); 43.4 documents this.
- UI tests, new `testbed/tests/test_server_embed_dashboard.py`
  (`pytestmark = [pytest.mark.browser, pytest.mark.ui]`), importing the
  fixtures from `testbed/tests/test_server_dashboard.py` (`browser`,
  `context`, `page`, `server_ui`, `sign_in`, `assert_no_overflow`) as
  `test_server_signin_theme_dashboard.py:14` does:
  - `?embed=1#/run/<id>`: the top bar is not visible, also on the first
    animation frame (check with `context.add_init_script` recording
    `getComputedStyle(.topbar).display` on the first `requestAnimationFrame`),
    the run page renders, "← All runs" goes to the list, the top bar stays
    hidden and `location.search` still has `embed=1`.
  - `?embed=1#/compare?runs=a&runs=b`: both query strings parse; the compare
    view renders.
  - Without the parameter the top bar and the Contact control are visible.
  - `?theme=dark` and `?theme=light` set `data-theme` before `app.js` runs and
    leave `localStorage["agenticml-theme"]` as it was; `?theme=blue` is
    ignored.
  - `?embed=1` hides the Contact control (D8).
  - Zero horizontal page overflow at 375px for the run and compare views in
    embed mode.
  - Framing (the shared `page` fixture fails on console errors and Chromium
    logs a refused frame as one, so use a fresh page or extend the allowed
    list for that test only): start a parent page first
    (`ThreadingHTTPServer` on `127.0.0.1`, port 0, daemon thread), then the
    dashboard with
    `make_server(..., frame_ancestors=(f"http://127.0.0.1:{parent_port}",))`.
    Both on `127.0.0.1`, so the `SameSite=Strict` cookie is sent (a different
    port is the same site). Sign in at the top level, then open the parent:
    the frame shows the run page without a top bar
    (`page.frame_locator("iframe")`). A second parent on another port, not
    listed, gets a refused frame (the frame never shows `.topbar` or the run
    page; its URL is `chrome-error://…` or the "Refused to frame" console
    message appears).

## Part 43.3: lineage route (Sonnet)

Today every hash change runs the full `route()`: `++epoch`, abort, cleanup,
`app.replaceChildren(loading(...))`, then a new `home()`. Opening the view by
setting `location.hash` would throw away the list (selection, filter, project
tab, collapsed state, scroll) and break the existing lineage tests, which rely
on the button keeping the same DOM. So the route works in place when the list
is already mounted, like the Settings fast path (`app.js` ~6328-6333).

- `const routeLineage = (id) => \`#/lineage/${encodeURIComponent(id)}\`;`
  next to `routeRun`.
- `openLineageView(key, task, focus = null)` (~1739): seeds `focusId = focus`
  when given; the existing `if (!tree.items.has(focusId))` guard (~1891) keeps
  the fallback to the best run.
- `home()` registers a module-level handle once its content is mounted,
  `homeView = { content, openLineage(runId), closeLineage() }`, cleared next
  to `settingsView = null` in `route()` (~6337) and in home's cleanup
  (~2505-2510).
  - `openLineage(runId)` looks the run up in the `runs` array (not in the
    DOM groups, which may be filtered or collapsed; `/api/runs` is not
    paginated), sets `project` to `null` or to the run's project so its
    lineage is fetched, and calls
    `openLineageView(run.project || "", taskName(run), runId)`. A run with no
    task opens its project's "no task" group. An unknown id shows the notice.
  - `closeLineage()` closes the view without touching history; it is
    idempotent.
- `route()`, before `++epoch`, when `homeView?.content.isConnected`:
  `/lineage/<id>` → `homeView.openLineage(id)`, return; `/` or empty →
  `homeView.closeLineage()`, return. Otherwise the full render as today.
- Full render of `/lineage/<id>` (load, reload, Back from a run page): render
  `home()` with `pendingLineage = id`. Consume it once on the success path of
  `refresh()`, after `runs = result; runsLoaded = true; draw();`, and after the
  epoch/seq check, so a stale request is dropped. Do not consume it on the
  error path: a failed first `/api/runs` shows the error as today, and a later
  successful poll still opens the view.
- Decoding: a try/catch helper shaped like `sectionName` (~6151-6158). A
  decode failure is an unknown id (list and notice, raw text as text). An
  empty id (`#/lineage/`) is the list with no notice.
- Notice: its own node outside `content` (next to `selection-slot` in the home
  skeleton, ~1224-1227), so `draw()` and `showError` do not remove it; the
  existing notice or error style; fixed text with the id inserted as text,
  never as HTML.
- The "Lineage ⤢" button (~1684): `history.pushState({ lineageFromList: true },
  "", routeLineage(focusRun.run_id))`, then `openLineageView(key, task,
  focusRun.run_id)` directly. `pushState` fires no `hashchange`, so nothing is
  rebuilt. `focusRun` is the run the view focuses by default today:
  `best || tree.order[0].run` (the oldest root when no run has a metric),
  with `best` already computed in `taskGroup` (~1625-1626); the oldest run of
  the task when its tree is not loaded yet. (Corrected in review: this said
  `best || newest`.) Inside a frame (`window.top !== window`) the button uses
  `replaceState` instead of `pushState`.
- Closing by ✕, Escape or backdrop: inside a frame always
  `history.replaceState(null, "", "#/")` (frames share the tab's joint
  history, so `back()` could undo the embedding page's entry). At the top
  level: if `history.state?.lineageFromList`,
  `history.back()` (the fast path then calls the idempotent `closeLineage()`);
  otherwise `history.replaceState(null, "", "#/")` (no `hashchange`). Keep
  history out of `close(restore)` itself: the auto-close in `render()` when
  the task has no runs left, and programmatic closes from cleanup, use
  `replaceState` at most and never `history.back()`. Focus returns to the
  Lineage button as today.
- `markRoute` needs no change: every non-settings hash already shows the runs
  crumb.
- Polls keep re-rendering the open view as today (`lineageView?.render()`),
  and keyboard focus restoration (`data-focus`) keeps working.
- UI tests, in the same new file (reuse the parent/child run helpers of the
  existing lineage UI tests):
  - `#/lineage/<child run id>` opens the view of the right task with that run
    focused; a root run, a run of a one-run task, a run with no task (opens
    "Lineage of <project>/no task") and a child whose parent is in another
    task (opens the child's task) work too.
  - A run in a project other than the selected tab opens with nodes, not
    "Loading lineage…".
  - An unknown id and a malformed one (`#/lineage/%E0`) show the notice and
    the list; `#/lineage/` shows the list only.
  - Button → URL changes → Back closes the view; the run selection made
    before opening is kept, focus is back on "Open lineage of <task>",
    `/api/runs` was not requested again (count with `page.on("request")`),
    and the scroll position is unchanged. Reload on the route reopens it.
  - Escape and ✕ after opening from the button leave the URL at the list.
  - With `?embed=1`: the view opens with no top bar; 375px overflow check.
  - "Open run" and "Compare" inside the view still navigate to their routes.

## Part 43.4: docs (Sonnet writes; supervisor fact-checks)

- `docs/SERVER.md`: a new top-level section `## Showing the dashboard inside
  another application`, between the end of `### Client CA bundles and host
  trust` (~224) and `## Workspaces and routing` (~226), linking to
  `### Workspace URLs` for the `/w/<slug>/` form. Model it on
  `## Contact and feedback button` (~103-122). Content: the option and the
  variable with one example; the three URLs (run, compare, lineage) with
  `embed=1` and `theme`, using `/w/<slug>/`; only the dashboard page is
  frameable (D1); the same-site note from D4 with the mechanism: a framed
  request with no valid session gets `303` to `/login`, which may not be
  framed, so the browser shows its own refused-frame error, not a sign-in
  form; fix: open the dashboard in its own tab, sign in, then reload the
  embedding page (reset the frame's `src`). This works only when the embedding
  page is on the same site (same registrable domain and scheme) or sign-in
  comes from a trusted identity proxy header. Note that `?embed=1` and
  `?theme=` also work in `agenticml ui` (D7), which cannot be framed.
- `docs/SERVER.md` option table (`### CLI options (agenticml server serve)`,
  ~722): a row after `--contact-email` (~748):
  `| --frame-ancestors ORIGIN | AGENTICML_SERVER_FRAME_ANCESTORS | unset | … |`
  (repeatable; spaces or commas in the variable; only `server serve`).
- `website/src/content/docs/server/install.md` `## Configuration options`
  table (~114-131): a row after `--contact-email` (~130) linking to the
  SERVER.md section.
- `website/src/content/docs/reference/configuration.md`: a row in the
  `AGENTICML_SERVER_*` table (~77-84), alphabetical, "Same as
  `--frame-ancestors`".
- `docs/THREAT_MODEL.md`: `### 14. Framing by another application` after
  threat 13, before `## Out of scope` (~158), in the existing
  `- **Threat**:` / `- **Controls**:` format: a listed origin can draw its
  own interface over the dashboard, so list only origins you operate; one
  bold sub-bullet each for D1, D2 and D4 (cite the `SameSite=Strict` cookie,
  `webauth.py` ~896). Add the option to "Controls by module" for
  `ui/server.py`.
- Facts test (Sonnet, it is code): in `tests/test_website_facts.py`, assert
  that `--frame-ancestors` and `AGENTICML_SERVER_FRAME_ANCESTORS` appear as a
  table row in `docs/SERVER.md`, `server/install.md` and
  `reference/configuration.md`, and that the SERVER.md section names
  `embed=1`, `#/lineage/`, `#/compare?runs=` and `SameSite=Strict`.
- Release notes are written by the release package, not here.

## Constraints

- Default behaviour is unchanged: without the option every response's
  headers, including `Content-Security-Policy`, are byte-for-byte today's;
  without `embed`, `theme` or a `#/lineage/` hash the page renders and behaves
  as today. The static files (`index.html` gains one `<script>` tag for
  `embed.js`; `app.js`, `app.css`) change for everyone, so their ETags change
  once.
- No new dependency in the dashboard or the server.
- The allowed origins never come from request data. The policy string is built
  once at startup.
- Embed mode never changes what a user may see or do.
- All text taken from the URL (run ids, the theme value) is used as text or
  compared against fixed values; nothing from the query or hash is inserted as
  HTML or into a style or script.
- Dashboard changes keep zero horizontal page overflow at 375px.
- The SDK and the local store do not change. `agenticml ui` gets no option
  and keeps `frame-ancestors 'none'`; it shares the page changes (D7).

## Edge cases

- The same origin twice, or once in the flag and once in the variable: the
  flag wins as a whole (the variable is ignored when the flag is given), and
  duplicates inside one source collapse.
- `https://x:443` and `https://x` are different strings: keep the explicit
  port the operator wrote (as the parsed integer); a browser matches the
  policy by its own rules.
- A read-only server (`read_only`) with the option: the page is frameable and
  stays read-only.
- A framed dashboard whose session is missing or expired: the server answers
  `303` to `/login` (`webauth._refuse`), and `/login` keeps
  `frame-ancestors 'none'`, so the browser shows its own refused-frame error.
  A 401 from the API inside an already loaded frame sends the frame to
  `/login` with the same result. That is intended (D1). The embedding
  application offers "open in a new tab" and resets the frame's `src` after
  the user signs in.
- `embed=1` with a hash that has its own query (`#/compare?runs=…`): the two
  query strings are independent.
- The lineage route for a run whose task has one run: the view opens with one
  node. For a run with no task (`no task` group): it opens that group's view.
- The lineage route while the list is still loading, and a second navigation
  before it finished: the `epoch` check in `route()` must drop the stale
  request, as it does for the other routes; `pendingLineage` is consumed only
  by the current `home()`.
- The task of an open lineage view loses its last run during a poll: the view
  closes as today and the hash is replaced with `#/` (never `history.back()`
  from a poll).
- Many server processes: the option is per process and comes from the same
  command line or environment, so all processes send the same policy.

## Tests and checks

- `testbed/.venv/bin/python -m pytest -q tests` from the repository root.
- `.venv/bin/python -m pytest -q -m ui` from `testbed/`.
- Supervisor, by hand against a local `server serve --frame-ancestors
  http://localhost:3000`: `curl -s -D - -o /dev/null` with GET (no route
  answers HEAD) and a session cookie for `/w/default/` shows the configured
  policy; `/`, `/admin/`, `/static/app.js`, `/login` and an anonymous
  `/w/default/` (303) show `'none'`. A one-line parent page on port 3000 shows
  the run, compare and lineage URLs in a frame with no top bar; the same
  parent page on port 3001 is refused.
- Security pass by the supervisor on 43.1 before merge: where the policy is
  built, which responses carry it, that no request data reaches it, and that
  every `webauth` page keeps `'none'`.

## Done when

- The three URLs render inside a frame on an allowed origin with no top bar,
  and are refused on any other origin.
- Without the option and the parameter, the header and page tests that compare
  against today's behaviour pass unchanged.
- The roadmap rows 43 and 43.1–43.4 are `done`. Naming the release that
  contains the package in research-intern's `plans/ui-07-agenticml-embed-mode.md`
  is done in that repository once the release is cut.

## Follow-ups (not in this package)

- A sign-in path that works inside a frame (for example a "sign in in a new
  window" page that is itself frameable and holds no form). Needed only if an
  embedding application on another site must show the dashboard.
- `http://` frame ancestors on non-loopback hosts, if a lab that runs without
  TLS on a private network asks for it.
- An embed mode for the settings pages. Not needed by research-intern.

## Plan corrections (Nov 29, 2026, before coding)

The first version was written from reading the code. A check against `main`
at 3.4.0 (five readers, each correction verified by an independent reviewer
who tried to refute it) changed:

- 43.1: frameability is decided by route (`workspace_page`), not by
  `name == "index.html"`, because `/admin/` serves the same document through
  the same handler. Server-mode `GET /` is a 303 and keeps `'none'`.
- 43.1: the value chain is spelled out (`serve` → `make_server` →
  `IngestServer.__init__`, which validates → `DashboardServer.__init__`);
  `blog_url` never reaches the dashboard server, so "the same places" was
  wrong. `ui/server.py` cannot import `webauth` (import cycle).
- 43.1: validation is an allow-list (host characters, IPv6 with
  `ipaddress`, port 0 and empty port rejected), errors put the flag first and
  the value through `repr`, empty items are skipped, a bare `str` is a
  `TypeError`. A `RuntimeError` check replaces `assert`.
- 43.1: the CLI helper runs inside `cmd_server_serve`'s `try` (a bad value
  returns 1, it does not raise `SystemExit`); D6 is settled: `server up` gets
  nothing.
- 43.1 tests: own `running()` helper, directive parsing instead of suffix
  checks (the Firebase sign-in policy does not end with `frame-ancestors`),
  `/api/w/default/runs` for the API case, a keep-alive case, GET instead of
  `curl -sI`.
- 43.2: `embed.js` is required, not a fallback (deferred module `app.js`,
  no blocking theme script), and also applies `theme`; it needs a route row
  and two pinned test lists. Exact CSS rules (do not override `--topbar-h`).
  D7 (parameters also work in `agenticml ui`) and D8 (Contact control hidden,
  usage banner kept) added. The navigation grep is settled: no change needed.
- 43.2 tests: the framing test's setup and the console-error fixture.
- 43.3: the route works in place when the list is mounted (a full re-render
  would lose selection, scroll and focus and break existing tests); the
  button uses `pushState` and focuses `best || newest` (today's default focus,
  not "the newest run"); close uses `history.back()` only for an entry the
  button pushed; the lookup uses the `runs` array after the first successful
  refresh; decode errors and empty ids are handled; the notice lives outside
  `content`.
- 43.4: the option lists are named (SERVER.md table, `server/install.md`,
  `reference/configuration.md`), the SERVER.md section's place and level, the
  threat number, the refused-frame mechanism, and a facts test.

During review (Nov 29):

- 43.1: an IPvFuture literal (`https://[v1.x]`) was rewritten to the DNS
  host `v1.x`; now rejected (security pass, upheld 2 of 3).
- 43.1/D2: IPv6 literals are rejected. A browser check showed Chromium
  ignores `http://[::1]:<port>` in `frame-ancestors`, so a listed `[::1]`
  parent was refused; accepting a value that cannot work would be a silent
  misconfiguration. `http://` stays for `localhost` and `127.0.0.1`.

- 43.3: inside a frame the button no longer pushes a history entry and
  closing never calls `history.back()` (frames share the tab's joint
  history, so `back()` could undo the embedding page's navigation and later
  reopen a closed view); both use `replaceState`. Top level unchanged.
- 43.3: the button's focus run is the view's real default,
  `best || tree.order[0].run` (the oldest root when no run has a metric), not
  `best || newest` as this plan said.
- 43.2: the embed toolbar offset applies to the page only, not to the compare
  overlay, whose sticky toolbar keeps `top: 0`.

Refuted and not applied: listing every webauth page in the plan as a separate
code change (none needs one; they are covered by the header tests), the
project-tab bug for a full re-render (`project` is reset there), and a
`markRoute` change.

