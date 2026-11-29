"""Browser coverage for showing the dashboard inside another application (package 43).

Part 43.3, the lineage route: `#/lineage/<run id>` opens the lineage view of the
run's task over the run list, in place when the list is already mounted.
Part 43.2, embed mode: `?embed=1` hides the top bar and the Contact control,
`?theme=dark|light` picks the theme without touching storage, and the three
views (run, compare, lineage) render inside a frame on an allowed origin.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import re
import threading
import time

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import expect

from agenticml.server.app import make_server
from agenticml.server.runs import reconcile
from test_server_dashboard import assert_no_overflow, browser, context, page, server_ui, sign_in
from test_dashboard import home, mock_dashboard
from test_task_groups import _scored, _tasks

pytestmark = [pytest.mark.browser, pytest.mark.ui]

RUNS_REQUEST = re.compile(r"/api/w/[^/]+/runs(\?|$)")


@pytest.fixture
def embed_ui(tmp_path, monkeypatch):
    """Start a server over a store that `build(root)` fills; returns the server dict."""
    monkeypatch.delenv("AGENTICML_SERVER_KEY", raising=False)
    started = []

    def start(build, **kwargs):
        httpd = make_server(tmp_path / f"data-{len(started)}", port=0, **kwargs)
        _, admin = httpd.keys.create("admin", "admin")
        ids = build(httpd.root)
        reconcile(httpd.root, httpd.run_index)
        thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
        thread.start()
        started.append((httpd, thread))
        return {"url": f"http://127.0.0.1:{httpd.server_address[1]}", "admin": admin, "ids": ids}

    yield start
    for httpd, thread in started:
        httpd.shutdown()
        thread.join(timeout=5)
        httpd.server_close()


def dashboard(server, fragment="#/", query=""):
    return f"{server['url']}/w/default/{query}{fragment}"


def open_dashboard(page, server, fragment="#/", query=""):
    """Sign in, then load the dashboard document with a cold page load."""
    sign_in(page, server, server["admin"])
    expect(page.get_by_role("heading", name="Runs", exact=True)).to_be_visible()
    page.goto(dashboard(server, fragment, query))
    page.reload()


def lineage_dialog(page, label):
    dialog = page.get_by_role("dialog")
    expect(dialog).to_have_attribute("aria-label", f"Lineage of {label}")
    return dialog


def focused_run(page, run_id):
    expect(page.locator(".lv-node.is-focused")).to_have_attribute("data-run-id", run_id)


def lineage_hash(run_id):
    return f"#/lineage/{run_id}"


# --- Part 43.3: lineage route -------------------------------------------------


def three_runs(root):
    return _scored(root, [0.5, 0.6, 0.9], parents=(None, 0, 0))


def test_lineage_route_opens_the_run_in_its_task_view(page, embed_ui):
    server = embed_ui(three_runs)
    ids = server["ids"]
    open_dashboard(page, server, lineage_hash(ids[1]))
    dialog = lineage_dialog(page, "demo/asr")
    # The child is focused, not the best run (ids[2]).
    focused_run(page, ids[1])
    expect(dialog.locator(".lv-node")).to_have_count(3)
    expect(page.get_by_role("heading", name="Runs", exact=True)).to_be_visible()
    # A root run works too.
    page.goto(dashboard(server, lineage_hash(ids[0])))
    page.reload()
    lineage_dialog(page, "demo/asr")
    focused_run(page, ids[0])


def test_lineage_route_covers_a_one_run_task(page, embed_ui):
    server = embed_ui(lambda root: _tasks(root, [
        dict(task="asr", task_source="entry", name="a-0"),
        dict(task="asr", task_source="entry", name="a-1"),
        dict(task="solo", task_source="entry", name="only"),
    ], parents=(None, 0, None)))
    open_dashboard(page, server, lineage_hash(server["ids"][2]))
    dialog = lineage_dialog(page, "demo/solo")
    expect(dialog.locator(".lv-node")).to_have_count(1)
    focused_run(page, server["ids"][2])


def test_lineage_route_opens_the_no_task_group(page, embed_ui):
    server = embed_ui(lambda root: _tasks(root, [
        dict(task="asr", task_source="entry", name="a-0"),
        dict(task="", name="loose"),
    ], parents=(None, None)))
    open_dashboard(page, server, lineage_hash(server["ids"][1]))
    dialog = lineage_dialog(page, "demo/no task")
    expect(dialog.locator(".lv-node")).to_have_count(1)
    focused_run(page, server["ids"][1])


def test_lineage_route_opens_the_task_of_a_child_with_a_parent_elsewhere(page, embed_ui):
    server = embed_ui(lambda root: _tasks(root, [
        dict(task="asr", task_source="entry", name="a-0"),
        dict(task="imagegen", task_source="entry", name="img-child"),
    ], parents=(None, 0)))
    open_dashboard(page, server, lineage_hash(server["ids"][1]))
    dialog = lineage_dialog(page, "demo/imagegen")
    expect(dialog.locator(".lv-node")).to_have_count(1)
    focused_run(page, server["ids"][1])


def test_lineage_route_in_another_project_than_the_tab_has_nodes(page, embed_ui):
    server = embed_ui(lambda root: _tasks(root, [
        dict(task="asr", task_source="entry", name="a-0", project="alpha"),
        dict(task="asr", task_source="entry", name="a-1", project="alpha"),
        dict(task="asr", task_source="entry", name="b-0", project="beta"),
        dict(task="asr", task_source="entry", name="b-1", project="beta"),
    ], parents=(None, 0, None, 2)))
    ids = server["ids"]
    open_dashboard(page, server)
    page.get_by_role("tab", name="alpha", exact=True).click()
    expect(page.locator(".project-card")).to_have_count(1)
    # The list stays mounted: the hash change is handled in place.
    page.evaluate("hash => { location.hash = hash; }", lineage_hash(ids[3]))
    dialog = lineage_dialog(page, "beta/asr")
    expect(dialog.locator(".lv-node")).to_have_count(2)
    expect(dialog.get_by_text("Loading lineage…")).to_have_count(0)
    focused_run(page, ids[3])


@pytest.mark.parametrize("fragment, text", [
    ("#/lineage/no-such-run", 'No run with id "no-such-run" was found.'),
    ("#/lineage/%E0", 'No run with id "%E0" was found.'),
])
def test_lineage_route_with_an_unknown_or_malformed_id_shows_a_notice(page, embed_ui, fragment, text):
    server = embed_ui(three_runs)
    open_dashboard(page, server, fragment)
    expect(page.locator(".lineage-notice")).to_have_text(text)
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(page.locator(".task-group")).to_have_count(1)
    expect(page.locator(".run-row")).to_have_count(3)
    # Back to the list clears the notice without a refetch.
    page.evaluate("location.hash = '#/'")
    expect(page.locator(".lineage-notice")).to_be_hidden()
    expect(page.locator(".run-row")).to_have_count(3)


def test_lineage_route_with_an_empty_id_shows_only_the_list(page, embed_ui):
    server = embed_ui(three_runs)
    open_dashboard(page, server, "#/lineage/")
    expect(page.locator(".run-row")).to_have_count(3)
    expect(page.locator(".lineage-notice")).to_be_hidden()
    expect(page.get_by_role("dialog")).to_have_count(0)


def test_lineage_notice_with_a_long_id_does_not_overflow_at_375px(page, embed_ui):
    server = embed_ui(three_runs)
    page.set_viewport_size({"width": 375, "height": 900})
    open_dashboard(page, server, f"#/lineage/{'x' * 200}")
    expect(page.locator(".lineage-notice")).to_be_visible()
    assert_no_overflow(page)


def test_lineage_run_ids_from_the_hash_are_text_not_html(page, embed_ui):
    server = embed_ui(three_runs)
    open_dashboard(page, server, "#/lineage/%3Cimg%20src%3Dx%20onerror%3Dwindow.pwned%3D1%3E")
    expect(page.locator(".lineage-notice")).to_have_text('No run with id "<img src=x onerror=window.pwned=1>" was found.')
    expect(page.locator(".lineage-notice img")).to_have_count(0)
    assert page.evaluate("window.pwned") is None


def test_lineage_button_pushes_the_route_and_back_closes_in_place(page, embed_ui):
    server = embed_ui(lambda root: _scored(
        root, [0.5, 0.6, 0.7, 0.65, 0.9, 0.4, 0.3], parents=(None, 0, 0, 1, 1, 2, 5)))
    ids = server["ids"]
    open_dashboard(page, server)
    expect(page.locator(".run-row")).to_have_count(5)  # the group shows five
    page.get_by_role("checkbox", name="Select run-2", exact=True).check()
    # Mark the mounted list: a rebuild (and with it the scroll, filter and tab
    # state) would drop the mark. The page's own scroll is not a usable check,
    # because the dialog's `has-dialog` class resets it to the top by itself.
    page.evaluate("document.querySelector('.runs-workspace').dataset.mounted = 'yes'")
    requests = []
    page.on("request", lambda request: requests.append(request.url) if RUNS_REQUEST.search(request.url) else None)

    page.get_by_role("button", name="Open lineage of asr", exact=True).click()
    lineage_dialog(page, "demo/asr")
    # The best run is the one the view focuses, and the URL names it.
    focused_run(page, ids[4])
    assert page.url.endswith(lineage_hash(ids[4]))

    page.go_back()
    expect(page.get_by_role("dialog")).to_have_count(0)
    assert page.url.endswith("#/")
    expect(page.get_by_role("checkbox", name="Select run-2", exact=True)).to_be_checked()
    expect(page.get_by_test_id("selection-bar")).to_contain_text("1 run selected")
    expect(page.get_by_role("button", name="Open lineage of asr", exact=True)).to_be_focused()
    expect(page.locator(".runs-workspace")).to_have_attribute("data-mounted", "yes")
    assert requests == []

    # Forward reopens the view in place.
    page.go_forward()
    lineage_dialog(page, "demo/asr")
    focused_run(page, ids[4])
    expect(page.locator(".runs-workspace")).to_have_attribute("data-mounted", "yes")
    assert requests == []


def test_reload_on_the_lineage_route_reopens_the_view(page, embed_ui):
    server = embed_ui(three_runs)
    ids = server["ids"]
    open_dashboard(page, server)
    page.get_by_role("button", name="Open lineage of asr", exact=True).click()
    lineage_dialog(page, "demo/asr")
    page.reload()
    lineage_dialog(page, "demo/asr")
    focused_run(page, ids[2])
    assert page.url.endswith(lineage_hash(ids[2]))
    # Closing after a reload still returns to the list route.
    page.get_by_role("button", name="Close lineage").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(page.locator(".run-row")).to_have_count(3)
    page.wait_for_function("location.hash === '#/'")


@pytest.mark.parametrize("how", ["escape", "close", "backdrop"])
def test_closing_after_the_button_leaves_the_url_at_the_list(page, embed_ui, how):
    server = embed_ui(three_runs)
    open_dashboard(page, server)
    page.get_by_role("button", name="Open lineage of asr", exact=True).click()
    dialog = lineage_dialog(page, "demo/asr")
    expect(page.locator(".lv-node.is-focused .lv-box")).to_be_focused()
    if how == "escape":
        page.keyboard.press("Escape")
    elif how == "close":
        dialog.get_by_role("button", name="Close lineage").click()
    else:
        page.mouse.click(2, 2)
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.wait_for_function("location.hash === '#/'")
    expect(page.get_by_role("button", name="Open lineage of asr", exact=True)).to_be_focused()
    assert page.evaluate("!document.documentElement.classList.contains('has-dialog')")
    # The list was not rebuilt into a loading state, and the button opens again.
    page.get_by_role("button", name="Open lineage of asr", exact=True).click()
    lineage_dialog(page, "demo/asr")


def test_closing_a_view_opened_by_a_cold_load_replaces_the_route(page, embed_ui):
    server = embed_ui(three_runs)
    open_dashboard(page, server, lineage_hash(server["ids"][1]))
    lineage_dialog(page, "demo/asr")
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.wait_for_function("location.hash === '#/'")
    expect(page.locator(".run-row")).to_have_count(3)


def test_lineage_button_focuses_the_first_root_when_the_task_has_no_best_run(page, embed_ui):
    """No metric logged: the view's default focus is the oldest root, not the newest run."""
    server = embed_ui(lambda root: _tasks(root, [
        dict(task="asr", task_source="entry", name=f"r{i}") for i in range(3)
    ], parents=(None, 0, 1)))
    ids = server["ids"]
    open_dashboard(page, server)
    # The task's tree is loaded once the mini lineage has its three dots.
    expect(page.locator(".task-strip-dot")).to_have_count(3)
    page.get_by_role("button", name="Open lineage of asr", exact=True).click()
    lineage_dialog(page, "demo/asr")
    focused_run(page, ids[0])
    assert page.url.endswith(lineage_hash(ids[0]))


def test_open_run_and_compare_inside_the_view_still_navigate(page, embed_ui):
    server = embed_ui(three_runs)
    ids = server["ids"]
    open_dashboard(page, server)
    page.get_by_role("button", name="Open lineage of asr", exact=True).click()
    dialog = lineage_dialog(page, "demo/asr")
    dialog.get_by_role("link", name="Open run").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.wait_for_function("location.hash.startsWith('#/run/')")
    expect(page.get_by_role("link", name="← All runs")).to_be_visible()
    # Back from the run page returns to the lineage route, which reopens the view.
    page.go_back()
    lineage_dialog(page, "demo/asr")
    focused_run(page, ids[2])
    page.get_by_role("button", name="Best path", exact=True).click()
    dialog.get_by_role("link", name=re.compile(r"^Compare \d+ runs$")).click()
    expect(page.get_by_role("heading", name=re.compile(r"^Compare \d+ runs$"))).to_be_visible()
    assert "#/compare" in page.url
    expect(page.locator(".lv-dialog")).to_have_count(0)


def test_lineage_route_has_no_overflow_at_375px(page, embed_ui):
    server = embed_ui(three_runs)
    page.set_viewport_size({"width": 375, "height": 900})
    open_dashboard(page, server, lineage_hash(server["ids"][1]))
    lineage_dialog(page, "demo/asr")
    focused_run(page, server["ids"][1])
    assert_no_overflow(page)


def test_auto_close_when_the_task_empties_replaces_the_route(page, ui_server):
    """The close from a poll must replace the hash, never move history."""
    page.allow_http_errors = True  # the mocked local API has no account session
    runs = [dict(run_id="a", name="parent", project="demo", status="running", keys=[], task="asr",
                 task_source="explicit", created_at="2026-10-01", summary={"loss": 1.0})]
    mock_dashboard(page, runs)
    page.clock.install()
    home(page, ui_server)
    page.get_by_role("button", name="Open lineage of asr", exact=True).click()
    expect(page.get_by_role("dialog")).to_be_visible()
    assert page.url.endswith(lineage_hash("a"))
    length = page.evaluate("history.length")
    runs.clear()
    page.clock.fast_forward(5000)
    expect(page.get_by_role("dialog")).to_have_count(0)
    page.wait_for_function("location.hash === '#/'")
    assert page.evaluate("history.length") == length


# --- Part 43.2: embed mode ----------------------------------------------------

EMBED = "?embed=1"
FIRST_FRAME = """
(() => {
  const record = () => {
    const bar = document.querySelector(".topbar");
    if (bar) {
      window.__topbarDisplay = getComputedStyle(bar).display;
      window.__embedAttr = document.documentElement.dataset.embed || "";
    } else {
      requestAnimationFrame(record);
    }
  };
  requestAnimationFrame(record);
})();
"""


def topbar_hidden(page):
    expect(page.locator(".topbar")).to_be_hidden()
    assert page.evaluate("getComputedStyle(document.querySelector('.topbar')).display") == "none"


def compare_hash(ids):
    return f"#/compare?runs={ids[0]}&runs={ids[1]}"


def test_embed_hides_the_top_bar_from_the_first_frame_and_keeps_navigation(context, page, embed_ui):
    server = embed_ui(three_runs)
    run_id = server["ids"][0]
    sign_in(page, server, server["admin"])
    expect(page.get_by_role("heading", name="Runs", exact=True)).to_be_visible()
    # Without the parameter the bar is shown.
    page.goto(dashboard(server, f"#/run/{run_id}"))
    expect(page.locator(".topbar")).to_be_visible()
    context.add_init_script(FIRST_FRAME)
    page.goto(dashboard(server, f"#/run/{run_id}", EMBED))
    page.reload()
    expect(page.get_by_role("link", name="← All runs")).to_be_visible()
    topbar_hidden(page)
    page.wait_for_function("window.__topbarDisplay !== undefined")
    assert page.evaluate("window.__embedAttr") == "1"
    assert page.evaluate("window.__topbarDisplay") == "none"
    page.get_by_role("link", name="← All runs").click()
    expect(page.locator(".run-row")).to_have_count(3)
    topbar_hidden(page)
    assert page.evaluate("location.search") == EMBED
    assert page.url.endswith(f"{EMBED}#/")


def test_embed_compare_view_renders_with_both_query_strings(page, embed_ui):
    server = embed_ui(three_runs)
    open_dashboard(page, server, compare_hash(server["ids"]), EMBED)
    expect(page.get_by_role("heading", name=re.compile(r"^Compare 2 runs$"))).to_be_visible()
    topbar_hidden(page)
    assert page.evaluate("location.search") == EMBED
    assert page.evaluate("new URLSearchParams(location.hash.split('?')[1]).getAll('runs').length") == 2


def test_top_bar_and_contact_control_show_without_the_parameter(page, embed_ui):
    server = embed_ui(three_runs, contact_email="help@lab.example.org")
    open_dashboard(page, server)
    expect(page.locator(".topbar")).to_be_visible()
    expect(page.locator("#contact")).to_be_visible()
    assert page.evaluate("document.documentElement.dataset.embed") is None


def test_embed_hides_the_contact_control_and_keeps_the_page_padding(page, embed_ui):
    server = embed_ui(three_runs, contact_email="help@lab.example.org")
    open_dashboard(page, server, "#/", EMBED)
    expect(page.locator("body.has-contact")).to_have_count(1)
    expect(page.locator("#contact")).to_be_hidden()
    expect(page.locator(".run-row")).to_have_count(3)
    # The extra room for the Contact button is gone: the usual bottom padding.
    padding, usual = page.evaluate("""() => {
      const probe = document.createElement("div");
      probe.style.height = "var(--s-7)";
      document.body.append(probe);
      const usual = getComputedStyle(probe).height;
      probe.remove();
      return [getComputedStyle(document.querySelector("#app")).paddingBottom, usual];
    }""")
    assert padding == usual


def test_embed_not_one_does_nothing(page, embed_ui):
    server = embed_ui(three_runs)
    open_dashboard(page, server, "#/", "?embed=0")
    expect(page.locator(".topbar")).to_be_visible()
    assert page.evaluate("document.documentElement.dataset.embed") is None


@pytest.mark.parametrize("value", ["dark", "light"])
def test_theme_parameter_is_set_before_the_app_runs_and_not_stored(page, embed_ui, value):
    server = embed_ui(three_runs)
    open_dashboard(page, server)
    page.evaluate("localStorage.setItem('agenticml-theme', 'system')")
    # With app.js replaced by an empty module only embed.js can have set it.
    page.route("**/static/app.js", lambda route: route.fulfill(
        status=200, content_type="text/javascript", body=""))
    page.goto(dashboard(server, "#/", f"?theme={value}"))
    page.reload()
    assert page.evaluate("document.documentElement.dataset.theme") == value
    assert page.evaluate("localStorage.getItem('agenticml-theme')") == "system"
    page.unroute("**/static/app.js")
    page.reload()
    expect(page.locator(".run-row")).to_have_count(3)
    assert page.evaluate("document.documentElement.dataset.theme") == value
    assert page.evaluate("localStorage.getItem('agenticml-theme')") == "system"
    expect(page.locator("#theme")).to_have_text(f"Theme: {value}")


def test_theme_parameter_beats_a_stored_theme_and_the_button_cycles_from_it(page, embed_ui):
    server = embed_ui(three_runs)
    open_dashboard(page, server)
    page.evaluate("localStorage.setItem('agenticml-theme', 'light')")
    page.goto(dashboard(server, "#/", "?theme=dark"))
    page.reload()
    expect(page.locator(".run-row")).to_have_count(3)
    assert page.evaluate("document.documentElement.dataset.theme") == "dark"
    assert page.evaluate("localStorage.getItem('agenticml-theme')") == "light"
    # dark -> system (cycle order system, light, dark) and saved as today.
    page.locator("#theme").click()
    expect(page.locator("#theme")).to_have_text("Theme: system")
    assert page.evaluate("localStorage.getItem('agenticml-theme')") == "system"
    # On reload the parameter wins again.
    page.reload()
    assert page.evaluate("document.documentElement.dataset.theme") == "dark"


def test_unknown_theme_is_ignored(page, embed_ui):
    server = embed_ui(three_runs)
    open_dashboard(page, server)
    page.evaluate("localStorage.removeItem('agenticml-theme')")
    page.route("**/static/app.js", lambda route: route.fulfill(
        status=200, content_type="text/javascript", body=""))
    page.goto(dashboard(server, "#/", "?theme=blue"))
    page.reload()
    assert page.evaluate("document.documentElement.dataset.theme") is None
    page.unroute("**/static/app.js")
    page.reload()
    expect(page.locator(".run-row")).to_have_count(3)
    # The context prefers light and nothing is stored: the system theme applies.
    assert page.evaluate("document.documentElement.dataset.theme") == "light"
    assert page.evaluate("localStorage.getItem('agenticml-theme')") is None
    expect(page.locator("#theme")).to_have_text("Theme: system")


@pytest.mark.parametrize("view", ["run", "compare", "lineage"])
def test_embed_views_have_no_overflow_at_375px(page, embed_ui, view):
    server = embed_ui(three_runs)
    ids = server["ids"]
    page.set_viewport_size({"width": 375, "height": 900})
    if view == "run":
        open_dashboard(page, server, f"#/run/{ids[1]}", EMBED)
        expect(page.get_by_role("link", name="← All runs")).to_be_visible()
    elif view == "compare":
        open_dashboard(page, server, compare_hash(ids), EMBED)
        expect(page.get_by_role("heading", name=re.compile(r"^Compare 2 runs$"))).to_be_visible()
    else:
        open_dashboard(page, server, lineage_hash(ids[1]), EMBED)
        lineage_dialog(page, "demo/asr")
        focused_run(page, ids[1])
    topbar_hidden(page)
    assert_no_overflow(page)


def test_embed_lineage_view_opens_with_no_top_bar(page, embed_ui):
    server = embed_ui(three_runs)
    open_dashboard(page, server, lineage_hash(server["ids"][2]), EMBED)
    dialog = lineage_dialog(page, "demo/asr")
    expect(dialog.locator(".lv-node")).to_have_count(3)
    topbar_hidden(page)
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)
    topbar_hidden(page)
    assert page.evaluate("location.search") == EMBED


# --- Framing ------------------------------------------------------------------


class Parent:
    """A throwaway page on 127.0.0.1 that frames the URL in `frame`."""

    def __init__(self):
        self.frame = "about:blank"
        parent = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                body = (f'<!doctype html><title>parent</title>'
                        f'<iframe id="dash" src="{parent.frame}" style="width:900px;height:700px"></iframe>'
                        ).encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.httpd.server_address[1]
        self.origin = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
        self.thread.start()

    def close(self):
        self.httpd.shutdown()
        self.thread.join(timeout=5)
        self.httpd.server_close()


@pytest.fixture
def parents():
    made = []

    def make():
        made.append(Parent())
        return made[-1]

    yield make
    for parent in made:
        parent.close()


@pytest.fixture
def free_page(context):
    """A page without the console-error check: a refused frame logs an error."""
    tab = context.new_page()
    yield tab
    tab.close()


def framed_server(embed_ui, parents, build=three_runs):
    allowed, other = parents(), parents()
    server = embed_ui(build, frame_ancestors=(allowed.origin,))
    return server, allowed, other


@pytest.mark.parametrize("view", ["run", "compare", "lineage"])
def test_the_three_views_render_in_a_frame_on_an_allowed_origin(free_page, embed_ui, parents, view):
    server, allowed, _ = framed_server(embed_ui, parents)
    ids = server["ids"]
    fragment = {"run": f"#/run/{ids[1]}", "compare": compare_hash(ids),
                "lineage": lineage_hash(ids[1])}[view]
    sign_in(free_page, server, server["admin"])
    expect(free_page.get_by_role("heading", name="Runs", exact=True)).to_be_visible()
    allowed.frame = dashboard(server, fragment, EMBED)
    free_page.goto(allowed.origin + "/")
    frame = free_page.frame_locator("#dash")
    if view == "run":
        expect(frame.get_by_role("link", name="← All runs")).to_be_visible()
    elif view == "compare":
        expect(frame.get_by_role("heading", name=re.compile(r"^Compare 2 runs$"))).to_be_visible()
    else:
        expect(frame.get_by_role("dialog")).to_have_attribute("aria-label", "Lineage of demo/asr")
    expect(frame.locator(".topbar")).to_be_hidden()
    assert frame.locator(".topbar").evaluate("el => getComputedStyle(el).display") == "none"


def test_a_frame_on_an_unlisted_origin_is_refused(free_page, embed_ui, parents):
    server, allowed, other = framed_server(embed_ui, parents)
    sign_in(free_page, server, server["admin"])
    expect(free_page.get_by_role("heading", name="Runs", exact=True)).to_be_visible()
    messages = []
    free_page.on("console", lambda message: messages.append(message.text))
    other.frame = dashboard(server, f"#/run/{server['ids'][0]}", EMBED)
    free_page.goto(other.origin + "/")
    deadline = time.time() + 10
    while time.time() < deadline:
        child = [frame for frame in free_page.frames if frame != free_page.main_frame]
        if child and child[0].url.startswith("chrome-error://"):
            break
        if any("Refused to frame" in text for text in messages):
            break
        time.sleep(.1)
    child = [frame for frame in free_page.frames if frame != free_page.main_frame]
    refused = any("Refused to frame" in text for text in messages)
    assert refused or (child and child[0].url.startswith("chrome-error://")), (child and child[0].url, messages)
    frame = free_page.frame_locator("#dash")
    expect(frame.locator(".topbar")).to_have_count(0)
    expect(frame.get_by_role("link", name="← All runs")).to_have_count(0)
    # The listed origin still works with the same server.
    allowed.frame = other.frame
    free_page.goto(allowed.origin + "/")
    expect(free_page.frame_locator("#dash").get_by_role("link", name="← All runs")).to_be_visible()


def test_a_framed_lineage_view_never_moves_the_embedding_page_history(free_page, embed_ui, parents):
    """Frames share the tab's session history, so the dashboard must not pop an entry."""
    server, allowed, _ = framed_server(embed_ui, parents, lambda root: _tasks(root, [
        dict(task="asr", task_source="entry", name="a-0"),
        dict(task="imagegen", task_source="entry", name="img-0"),
    ], parents=(None, None)))
    sign_in(free_page, server, server["admin"])
    expect(free_page.get_by_role("heading", name="Runs", exact=True)).to_be_visible()
    allowed.frame = dashboard(server, "#/", EMBED)
    free_page.goto(allowed.origin + "/")
    frame = free_page.frame_locator("#dash")
    child = lambda: [item for item in free_page.frames if item != free_page.main_frame][0]
    frame.get_by_role("button", name="Open lineage of asr", exact=True).click()
    expect(frame.get_by_role("dialog")).to_have_attribute("aria-label", "Lineage of demo/asr")
    # The embedding page pushes its own entry while the view is open.
    free_page.evaluate("history.pushState(null, '', '/start?tab=other')")
    frame.get_by_role("button", name="Close lineage").click()
    expect(frame.get_by_role("dialog")).to_have_count(0)
    assert free_page.url.endswith("/start?tab=other")
    deadline = time.time() + 5
    while not child().url.endswith("#/") and time.time() < deadline:
        time.sleep(.05)
    assert child().url.endswith("#/"), child().url
    # Opening and closing another task does not bring the first view back.
    frame.get_by_role("button", name="Open lineage of imagegen", exact=True).click()
    expect(frame.get_by_role("dialog")).to_have_attribute("aria-label", "Lineage of demo/imagegen")
    frame.get_by_role("button", name="Close lineage").click()
    expect(frame.get_by_role("dialog")).to_have_count(0)
    free_page.wait_for_timeout(300)
    expect(frame.get_by_role("dialog")).to_have_count(0)
    assert free_page.url.endswith("/start?tab=other")
    assert child().url.endswith("#/")


def test_embed_compare_overlay_toolbar_keeps_top_zero(page, embed_ui):
    server = embed_ui(three_runs)
    ids = server["ids"]
    open_dashboard(page, server, compare_hash(ids), EMBED)
    expect(page.get_by_role("heading", name=re.compile(r"^Compare 2 runs$"))).to_be_visible()
    toolbar = page.locator(".focus-overlay .metrics-panel > .toolbar")
    expect(toolbar).to_be_visible()
    assert toolbar.evaluate("el => getComputedStyle(el).top") == "0px"
    # The run page keeps the embed offset, because its toolbar sits in the page.
    page.goto(dashboard(server, f"#/run/{ids[1]}", EMBED))
    page.reload()
    page_toolbar = page.locator("#app .metrics-panel > .toolbar")
    expect(page_toolbar).to_be_visible()
    assert page_toolbar.evaluate("el => getComputedStyle(el).top") == "8px"
