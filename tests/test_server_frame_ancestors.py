"""Package 43.1: ``--frame-ancestors`` lets chosen origins frame the dashboard page."""
from contextlib import contextmanager
from types import SimpleNamespace
import http.client
import threading

import pytest

from agenticml import cli
from agenticml.server.app import make_server
from agenticml.server.db.workspaces import WorkspaceRepo
from agenticml.server.webauth import firebase_login_csp, normalize_frame_ancestors
from agenticml.server.workspaces import prepare_store
from agenticml.ui import server as ui_server
from agenticml.ui.server import _CSP, _reset_request_workspace
from test_server_firebase import FIREBASE_CFG, _source
from test_server_web import authed, call
from test_server_workspace_routes import _password_cookie

A = "https://a.example"
B = "https://lab.example.org:8443"
NONE = "frame-ancestors 'none'"


@contextmanager
def running(data, **kwargs):
    httpd = make_server(data, port=0, **kwargs)
    thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
    thread.start()
    try:
        yield httpd
    finally:
        httpd.shutdown()
        thread.join(timeout=5)
        httpd.server_close()


def directives(csp):
    return dict(part.split(" ", 1) for part in csp.split("; "))


def assert_none(headers):
    """The response keeps today's policy exactly."""
    assert headers["Content-Security-Policy"] == _CSP
    assert directives(headers["Content-Security-Policy"])["frame-ancestors"] == "'none'"


def assert_frameable(headers, *origins):
    csp = headers["Content-Security-Policy"]
    expected = directives(_CSP)
    expected["frame-ancestors"] = " ".join(origins)
    assert directives(csp) == expected
    assert csp != _CSP


@pytest.fixture
def two(tmp_path, monkeypatch):
    """A server with the option set, a server admin (alice) and a second workspace."""
    monkeypatch.delenv("AGENTICML_SERVER_KEY", raising=False)
    with running(tmp_path / "data", frame_ancestors=[A, B]) as server:
        yield from _prepare(server)


@pytest.fixture
def plain(tmp_path, monkeypatch):
    """The same server without the option."""
    monkeypatch.delenv("AGENTICML_SERVER_KEY", raising=False)
    with running(tmp_path / "data") as server:
        yield from _prepare(server)


def _prepare(server):
    server.users.add("alice", "admin")
    ws = WorkspaceRepo(server.db).create("alpha", owner="alice")
    prepare_store(server.data_dir, ws["id"])
    cookie = _password_cookie(server, "alice")
    yield server, cookie


# normalize_frame_ancestors

@pytest.mark.parametrize("value, expected", [
    ("https://a.example", "https://a.example"),
    ("https://a.example:8443", "https://a.example:8443"),
    ("https://a.example:443", "https://a.example:443"),
    ("https://A.Example.ORG", "https://a.example.org"),
    ("https://a.example/", "https://a.example"),
    ("http://localhost:3000", "http://localhost:3000"),
    ("http://127.0.0.1", "http://127.0.0.1"),
    ("https://10.0.0.5:9000", "https://10.0.0.5:9000"),
    ("  https://a.example  ", "https://a.example"),
])
def test_accepted_origins(value, expected):
    assert normalize_frame_ancestors([value]) == (expected,)


@pytest.mark.parametrize("value", [
    "https://a.example/path",
    "https://a.example/?q=1",
    "https://a.example?q=1",
    "https://a.example#x",
    "https://u@a.example",
    "https://u:p@a.example",
    "*",
    "https://*.example.org",
    "https://a.example\"",
    "https://a.example'",
    "https://a.example;",
    "https://a.example; script-src *",
    "https://a.example,https://b.example",
    "https://a.example https://b.example",
    "https://a.exa\tmple",
    "https://a.exa\x00mple",
    "https://a.example\\x",
    "https://a%2eexample",
    "https://fe80::1%25eth0",
    "https://[fe80::1%25eth0]",
    "https://bücher.example",
    "https://a.example:",
    "https://a.example:0",
    "https://a.example:65536",
    "https://a.example:abc",
    "ftp://a.example",
    "'self'",
    "https:",
    "https://",
    "a.example",
    "http://a.example",
    "http://10.0.0.5",
    "http://localhost.example.org",
    "https://-a.example",
    "https://a..example",
    "https://[zzz]",
    "https://[2001:db8::1]",
    "https://[2001:DB8::1]:8443",
    "http://[::1]",
    "http://[::1]:8080",
    "http://[::ffff:127.0.0.1]",
    "https://[v1.x]",
    "https://[v1.x]:5",
    "https://[example.com]",
    "https://999.1.1.1",
    "https://a.example:1:2",
])
def test_rejected_origins(value):
    with pytest.raises(ValueError) as caught:
        normalize_frame_ancestors([value])
    first_line = str(caught.value).splitlines()[0]
    assert "--frame-ancestors" in first_line
    assert repr(value) in first_line
    assert first_line.index("--frame-ancestors") < first_line.index(repr(value))


@pytest.mark.parametrize("value", ["http://[::1]:8080", "https://[2001:db8::1]", "http://[v1.x]"])
def test_ipv6_message_names_localhost(value):
    with pytest.raises(ValueError, match="IPv6 addresses do not work") as caught:
        normalize_frame_ancestors([value])
    assert "http://localhost" in str(caught.value)


def test_http_message_lists_the_two_hosts():
    with pytest.raises(ValueError) as caught:
        normalize_frame_ancestors(["http://a.example"])
    assert "localhost and 127.0.0.1 only" in str(caught.value)
    assert "[::1]" not in str(caught.value)


def test_normalize_shapes():
    assert normalize_frame_ancestors(None) == ()
    assert normalize_frame_ancestors([]) == ()
    assert normalize_frame_ancestors(["", "  "]) == ()
    assert normalize_frame_ancestors(
        ["https://b.example", "https://a.example", "https://b.example/", "HTTPS://B.example"]
    ) == ("https://b.example", "https://a.example")
    assert normalize_frame_ancestors(iter([A])) == (A,)
    with pytest.raises(TypeError):
        normalize_frame_ancestors("https://a.example")
    with pytest.raises(TypeError):
        normalize_frame_ancestors([None])


def test_make_server_rejects_injection(tmp_path):
    with pytest.raises(ValueError, match="--frame-ancestors"):
        make_server(tmp_path / "data", port=0, frame_ancestors=["https://a.example; script-src *"])
    with pytest.raises(TypeError):
        make_server(tmp_path / "data2", port=0, frame_ancestors="https://a.example")


def test_dashboard_server_policy_is_built_once(two):
    server, _ = two
    assert server.dashboard_csp == _CSP[:-len("'none'")] + f"{A} {B}"


def test_dashboard_server_guards_the_policy_shape(tmp_path, monkeypatch):
    monkeypatch.setattr(ui_server, "_CSP", "default-src 'self'; frame-ancestors 'self'")
    with pytest.raises(RuntimeError):
        ui_server.DashboardServer(tmp_path, "127.0.0.1", 0, frame_ancestors=(A,))


def test_local_dashboard_has_no_option(tmp_path):
    httpd = ui_server.DashboardServer(tmp_path, "127.0.0.1", 0)
    try:
        assert httpd.dashboard_csp is None
    finally:
        httpd.server_close()


# CLI

class Seen(dict):
    pass


@pytest.fixture
def cli_seen(tmp_path, monkeypatch):
    seen = Seen()
    monkeypatch.setattr("agenticml.server.serve", lambda *a, **kw: seen.update(kw))
    monkeypatch.delenv("AGENTICML_SERVER_FRAME_ANCESTORS", raising=False)
    seen.argv = ["server", "serve", "--data", str(tmp_path), "--port", "0"]
    return seen


def test_cli_flag_once_and_twice(cli_seen):
    assert cli.main(cli_seen.argv + ["--frame-ancestors", A]) == 0
    assert cli_seen["frame_ancestors"] == (A,)
    cli_seen.clear()
    assert cli.main(cli_seen.argv + ["--frame-ancestors", A, "--frame-ancestors", "http://localhost:3000/"]) == 0
    assert cli_seen["frame_ancestors"] == (A, "http://localhost:3000")


@pytest.mark.parametrize("env", [
    "https://a.example https://b.example",
    "https://a.example,https://b.example",
    " , https://a.example ,\thttps://b.example,\n",
])
def test_cli_env_separators(cli_seen, monkeypatch, env):
    monkeypatch.setenv("AGENTICML_SERVER_FRAME_ANCESTORS", env)
    assert cli.main(cli_seen.argv) == 0
    assert cli_seen["frame_ancestors"] == ("https://a.example", "https://b.example")


def test_cli_flag_beats_env_and_empty_flag_means_unset(cli_seen, monkeypatch):
    monkeypatch.setenv("AGENTICML_SERVER_FRAME_ANCESTORS", "https://env.example")
    assert cli.main(cli_seen.argv) == 0
    assert cli_seen["frame_ancestors"] == ("https://env.example",)
    cli_seen.clear()
    assert cli.main(cli_seen.argv + ["--frame-ancestors", A]) == 0
    assert cli_seen["frame_ancestors"] == (A,)
    cli_seen.clear()
    assert cli.main(cli_seen.argv + ["--frame-ancestors", ""]) == 0
    assert "frame_ancestors" not in cli_seen


def test_cli_without_option_passes_nothing(cli_seen, monkeypatch):
    assert cli.main(cli_seen.argv) == 0
    assert "frame_ancestors" not in cli_seen
    monkeypatch.setenv("AGENTICML_SERVER_FRAME_ANCESTORS", "")
    assert cli.main(cli_seen.argv) == 0
    assert "frame_ancestors" not in cli_seen
    monkeypatch.setenv("AGENTICML_SERVER_FRAME_ANCESTORS", " , ")
    assert cli.main(cli_seen.argv) == 0
    assert "frame_ancestors" not in cli_seen


@pytest.mark.parametrize("value", ["https://a.example/x", "*", "http://a.example", "https://a.example;b"])
def test_cli_bad_value_returns_one(cli_seen, capsys, value):
    assert cli.main(cli_seen.argv + ["--frame-ancestors", value]) == 1
    err = capsys.readouterr().err
    assert "--frame-ancestors" in err and repr(value) in err
    assert not cli_seen


def test_cli_bad_env_value_returns_one(cli_seen, monkeypatch, capsys):
    monkeypatch.setenv("AGENTICML_SERVER_FRAME_ANCESTORS", "https://a.example, ftp://x")
    assert cli.main(cli_seen.argv) == 1
    assert "--frame-ancestors" in capsys.readouterr().err


def test_server_up_passes_no_frame_ancestors(tmp_path, monkeypatch):
    seen = {}
    monkeypatch.setattr("agenticml.server.up.serve", lambda *a, **kw: seen.update(kwargs=kw))
    monkeypatch.setattr("agenticml.server.up.check_tailscale", lambda: "https://ex.ts.net")
    monkeypatch.setattr("agenticml.server.up.bootstrap_admin", lambda *a, **k: tmp_path)
    monkeypatch.setattr("agenticml.server.up.ensure_funnel_443_free", lambda port: None)
    monkeypatch.setattr("agenticml.server.up.funnel_on", lambda port: None)
    monkeypatch.setattr("agenticml.server.up.funnel_off", lambda: None)
    monkeypatch.setenv("AGENTICML_SERVER_FRAME_ANCESTORS", A)
    assert cli.main(["server", "up", "--data", str(tmp_path), "--port", "0",
                     "--firebase-project", "demo-project", "--firebase-api-key", "AIzaSyUp"]) == 0
    assert "frame_ancestors" not in seen["kwargs"]


# Headers through a real server

def test_workspace_pages_are_frameable(two):
    server, cookie = two
    for path in ("/w/default/", "/w/default", "/w/alpha/"):
        status, headers, body = authed(server, path, cookie=cookie)[:3]
        assert status == 200, path
        assert b"<html" in body.lower()
        assert_frameable(headers, A, B)


def test_conditional_get_carries_the_same_policy(two):
    server, cookie = two
    status, headers, _ = authed(server, "/w/default/", cookie=cookie)[:3]
    assert status == 200
    status304, headers304, body = authed(
        server, "/w/default/", extra={"If-None-Match": headers["ETag"]}, cookie=cookie)[:3]
    assert status304 == 304 and body == b""
    assert_frameable(headers304, A, B)
    assert headers304["Content-Security-Policy"] == headers["Content-Security-Policy"]


def test_everything_else_keeps_none(two):
    server, cookie = two
    for path, want in (("/", 303), ("/workspaces", 200), ("/admin/", 200), ("/w/nonmember/", 404),
                       ("/api/runs", 404), ("/api/w/default/runs", 200), ("/static/app.js", 200),
                       ("/static/login.js", 200), ("/static/app.css", 200), ("/healthz", 200)):
        status, headers, _ = authed(server, path, cookie=cookie)[:3]
        assert status == want, path
        assert_none(headers)
    for path, want in (("/login", 200), ("/w/default/", 303), ("/", 303), ("/static/login.js", 200), ("/static/app.js", 303),
                       ("/healthz", 200), ("/admin/", 303)):
        status, headers, _ = call(server, path)
        assert status == want, path
        assert_none(headers)


def test_admin_page_serves_the_same_document_but_stays_none(two):
    server, cookie = two
    _, _, ws_body = authed(server, "/w/default/", cookie=cookie)[:3]
    status, headers, admin_body = authed(server, "/admin/", cookie=cookie)[:3]
    assert status == 200 and admin_body == ws_body
    assert_none(headers)


def test_keep_alive_sequence_does_not_leak_the_flag(two):
    server, cookie = two
    name, value = cookie.split(";")[0].split("=", 1)
    conn = http.client.HTTPConnection(*server.server_address[:2], timeout=5)
    try:
        seen = []
        for path in ("/w/default/", "/admin/", "/w/default/", "/static/app.js"):
            conn.request("GET", path, headers={"Cookie": f"{name}={value}"})
            response = conn.getresponse()
            response.read()
            seen.append((response.status, response.getheader("Content-Security-Policy")))
    finally:
        conn.close()
    assert [status for status, _ in seen] == [200, 200, 200, 200]
    assert [csp == _CSP for _, csp in seen] == [False, True, False, True]


def test_reset_clears_the_flag_on_a_reused_handler():
    handler = SimpleNamespace(workspace=object(), _effective_path="/x", _frameable_document=True)
    _reset_request_workspace(handler)
    assert handler._frameable_document is False
    assert handler.workspace is None and handler._effective_path is None


def test_ingest_dispatch_clears_the_flag(two):
    from agenticml.server.ingest import IngestHandler

    server, _ = two
    seen = {}

    class Probe(IngestHandler):
        def __init__(self):
            self._frameable_document = True
            self.server = server
            self.command = "BREW"
            self.raw_requestline = b"BREW /nothing HTTP/1.1"
            self.close_connection = True

        def _dashboard_request(self):
            seen["flag"] = self._frameable_document
            raise RuntimeError("stop")

    with pytest.raises(RuntimeError):
        Probe()._dispatch()
    assert seen["flag"] is False


def test_no_request_data_reaches_the_policy(two):
    server, cookie = two
    for path in ("/w/default/?frame-ancestors=https://evil.example",
                 "/w/default/?embed=1#x"):
        headers = authed(server, path, cookie=cookie, extra={
            "Origin": "https://evil.example", "Referer": "https://evil.example/",
            "X-Forwarded-Host": "evil.example",
        })[1]
        assert "evil" not in headers["Content-Security-Policy"]
        assert_frameable(headers, A, B)


def test_without_the_option_every_header_is_today(plain):
    server, cookie = plain
    assert server.dashboard_csp is None
    for path, want in (("/w/default/", 200), ("/w/default", 200), ("/w/alpha/", 200), ("/", 303),
                       ("/workspaces", 200), ("/admin/", 200), ("/w/nonmember/", 404),
                       ("/api/w/default/runs", 200), ("/static/app.js", 200), ("/healthz", 200)):
        status, headers, _ = authed(server, path, cookie=cookie)[:3]
        assert status == want, path
        assert_none(headers)
    status, headers, _ = authed(server, "/w/default/", cookie=cookie)[:3]
    status304, headers304, _ = authed(
        server, "/w/default/", extra={"If-None-Match": headers["ETag"]}, cookie=cookie)[:3]
    assert status304 == 304
    assert_none(headers304)
    for path in ("/login", "/w/default/"):
        assert_none(call(server, path)[1])


def test_firebase_login_page_is_unchanged(tmp_path, monkeypatch):
    monkeypatch.delenv("AGENTICML_SERVER_KEY", raising=False)
    kwargs = {"firebase": FIREBASE_CFG, "cert_source": _source()}
    with running(tmp_path / "off", **kwargs) as off:
        expected = call(off, "/login")[1]["Content-Security-Policy"]
    with running(tmp_path / "on", frame_ancestors=[A], **kwargs) as on:
        got = call(on, "/login")[1]["Content-Security-Policy"]
        assert got == expected == firebase_login_csp(FIREBASE_CFG.auth_domain)
        assert directives(got)["frame-ancestors"] == "'none'"
