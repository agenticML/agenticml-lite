/* AgenticML local dashboard. Store strings enter the DOM only as text. */
import { MetricChart, emaSmooth, colorForId, formatNumber } from "./charts.js";
import { createCodeViewer } from "./code.js";
import { createCodeDiff } from "./codediff.js";

const app = document.querySelector("#app");
const fmt = (value) =>
  typeof value === "number"
    ? formatNumber(value)
    : value == null
      ? "—"
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
const date = (value) =>
  Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "—";
// Server dashboard pages live at /w/<slug>/ and prefix APIs with /api/w/<slug>.
// The local `agenticml ui` (pathname `/`) keeps /api/... so it stays unchanged.
const WORKSPACE_PAGE = /^\/w\/([^/]+)/;
function api(path) {
  const queryAt = path.indexOf("?");
  const pathname = queryAt < 0 ? path : path.slice(0, queryAt);
  const query = queryAt < 0 ? "" : path.slice(queryAt);
  const rest = pathname.replace(/^\/+/, "");
  if (rest === "account" || rest.startsWith("account/"))
    return `/api/${rest}${query}`;
  const match = WORKSPACE_PAGE.exec(location.pathname);
  if (match)
    return `/api/w/${encodeURIComponent(match[1])}${rest ? `/${rest}` : ""}${query}`;
  return `/api${rest ? `/${rest}` : ""}${query}`;
}
function currentWorkspaceSlug() {
  const match = WORKSPACE_PAGE.exec(location.pathname);
  return match ? decodeURIComponent(match[1]) : null;
}
function isAdminPath() {
  return location.pathname.replace(/\/+$/, "") === "/admin";
}
function currentWorkspaceRole(session) {
  const slug = currentWorkspaceSlug();
  const role = typeof session?.role === "string" ? session.role : "";
  if (!slug) return role;
  const row = sessionWorkspaces(session).find((item) => item.slug === slug);
  return row && typeof row.role === "string" && row.role ? row.role : role;
}
function setWorkspaceCookie(slug) {
  const parts = [
    `aml_ws=${encodeURIComponent(slug)}`, "Path=/", "SameSite=Lax", "Max-Age=31536000",
  ];
  if (location.protocol === "https:") parts.push("Secure");
  document.cookie = parts.join("; ");
}
function sessionWorkspaces(session) {
  if (!Array.isArray(session?.workspaces)) return [];
  return session.workspaces.filter(
    (row) => row && typeof row.slug === "string" && row.slug,
  );
}
const ROLE_RANK = { viewer: 0, member: 1, admin: 2, owner: 3 };
const ACTION_ROLE = {
  read: "viewer", password: "viewer",
  notes: "member", sync: "member", own_keys: "member",
  admin_keys: "admin", all_keys: "admin", users: "admin", audit: "admin",
  rename: "admin",
};
function roleAllows(role, action) {
  const have = ROLE_RANK[role];
  const need = ROLE_RANK[ACTION_ROLE[action]];
  return Number.isInteger(have) && Number.isInteger(need) && have >= need;
}
function workspaceCan(session) {
  const none = { notes: false, own_keys: false, all_keys: false, users: false, audit: false, rename: false };
  const slug = currentWorkspaceSlug();
  if (!slug) return none;
  const row = sessionWorkspaces(session).find((item) => item.slug === slug);
  const role = row && typeof row.role === "string" ? row.role : "";
  return {
    notes: roleAllows(role, "notes"),
    own_keys: roleAllows(role, "own_keys"),
    all_keys: roleAllows(role, "all_keys"),
    users: roleAllows(role, "users"),
    audit: roleAllows(role, "audit"),
    rename: roleAllows(role, "rename"),
  };
}
function switchWorkspace(slug) {
  setWorkspaceCookie(slug);
  location.assign(`/w/${encodeURIComponent(slug)}/`);
}
function formatGb(bytes) {
  if (bytes == null) return "unlimited";
  return `${(Number(bytes) / 1e9).toFixed(1)} GB`;
}
function formatLimitCount(value) {
  return value == null ? "unlimited" : String(value);
}
function usageBannerMessages(data) {
  const items = [];
  const consider = (used, limit, warn, reached) => {
    if (limit == null || !Number.isFinite(used)) return;
    if (used >= limit)
      items.push({ text: reached, tone: "danger" });
    else if (used >= 0.8 * limit)
      items.push({ text: warn(Math.floor((100 * used) / limit)), tone: "warn" });
  };
  consider(
    data?.storage?.used, data?.storage?.limit,
    (pct) => `Storage ${pct}% used`,
    "Storage limit reached: syncing is paused",
  );
  consider(
    data?.uploads_today?.used, data?.uploads_today?.limit,
    (pct) => `Daily uploads ${pct}% used`,
    "Daily upload limit reached: resets at 00:00 UTC",
  );
  return items;
}
function usageBannerHost() {
  let node = document.querySelector("#usage-banner");
  if (node) return node;
  node = el("div", { id: "usage-banner", class: "usage-banners", hidden: true });
  document.querySelector("header.topbar")?.after(node);
  return node;
}
async function loadUsageBanner() {
  const host = usageBannerHost();
  if (!serverMode || isAdminPath() || !currentWorkspaceSlug()) {
    host.replaceChildren();
    host.hidden = true;
    return;
  }
  try {
    const response = await fetch(api("/usage"), { credentials: "same-origin" });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.limits === null) {
      host.replaceChildren();
      host.hidden = true;
      return;
    }
    const items = usageBannerMessages(data);
    if (!items.length) {
      host.replaceChildren();
      host.hidden = true;
      return;
    }
    host.hidden = false;
    host.replaceChildren(...items.map((item) => el("p", {
      class: `callout callout-${item.tone} usage-banner`,
      role: "status",
      text: item.text,
    })));
  } catch {
    host.replaceChildren();
    host.hidden = true;
  }
}
function newWorkspaceForm(session, { card = false } = {}) {
  if (!session.open_signup) return null;
  const error = el("p", { class: "error", role: "alert", hidden: true });
  const slug = el("input", {
    id: "switcher-new-slug", class: "field", required: true, maxLength: 40,
    pattern: "[a-z0-9][a-z0-9\\-]{0,39}", autocomplete: "off",
  });
  const name = el("input", {
    id: "switcher-new-name", class: "field", required: true, maxLength: 256,
    autocomplete: "off",
  });
  const save = el("button", { type: "submit", class: "btn btn-primary btn-sm", text: "Create" });
  const form = el("form", { class: "stack workspace-new" },
    card ? null : el("h3", { class: "eyebrow", text: "New workspace" }),
    el("label", { class: "field-label", htmlFor: slug.id, text: "Slug" }), slug,
    el("label", { class: "field-label", htmlFor: name.id, text: "Name" }), name,
    save, error);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    save.disabled = true;
    try {
      const response = await fetch(api("/account/workspaces"), {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-AgenticML-Request": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ slug: slug.value.trim(), name: name.value.trim() }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(
        (typeof data?.error === "string" && data.error) || `Request failed (${response.status})`);
      if (typeof data?.slug !== "string" || !data.slug)
        throw new Error("workspace was not created");
      switchWorkspace(data.slug);
    } catch (reason) {
      error.textContent = reason.message;
      error.hidden = false;
      save.disabled = false;
    }
  });
  if (!card) return form;
  return el("details", { class: "settings-details" },
    el("summary", { text: "New workspace" }), form);
}
function workspaceSwitcher(session, { card = false } = {}) {
  const workspaces = sessionWorkspaces(session);
  if (workspaces.length <= 1 && !session.server_admin && !session.open_signup) return null;
  const current = currentWorkspaceSlug();
  const items = workspaces.map((row) => {
    const name = typeof row.name === "string" && row.name ? row.name : row.slug;
    const role = typeof row.role === "string" ? row.role : "";
    const isCurrent = row.slug === current;
    if (card) {
      return el("li", {},
        el("span", { class: "settings-row-name", "data-slug": row.slug, text: name }),
        role ? el("span", { class: "settings-row-role", text: role }) : null,
        el("span", { class: "settings-row-slot" },
          isCurrent
            ? el("span", { class: "chip ok", "aria-current": "true", text: "current" })
            : el("button", {
                type: "button",
                class: "btn btn-ghost btn-sm",
                "aria-label": `Switch to ${name}`,
                text: "Switch",
                onclick: () => switchWorkspace(row.slug),
              })));
    }
    return el(
      "li",
      {},
      el(
        "button",
        {
          type: "button",
          class: "btn btn-ghost btn-sm workspace-switcher-item",
          ...(isCurrent
            ? {
                "aria-current": "true",
                disabled: true,
                "aria-label": `Current workspace: ${name}`,
              }
            : {
                "aria-label": `Switch to ${name}`,
                onclick: () => switchWorkspace(row.slug),
              }),
        },
        el("span", { class: "workspace-switcher-name", text: name }),
        role
          ? el("span", { class: "workspace-switcher-role", text: role })
          : null,
        isCurrent ? chip("current") : null,
      ),
    );
  });
  return el(
    "div",
    { class: `workspace-switcher stack${card ? " settings-section" : ""}` },
    el("h3", { class: "eyebrow", text: "Workspaces" }),
    el("ul", {
      class: card ? "settings-rows" : "workspace-switcher-list", "aria-label": "Workspaces",
    }, ...items),
    newWorkspaceForm(session, { card }),
    // On workspace pages the Admin link is in the top bar and the Settings nav.
    !card && session.server_admin
      ? el("a", { class: "btn btn-ghost btn-sm", href: "/admin/", text: "Admin" })
      : null,
  );
}
const apiRun = (id) => api(`/runs/${encodeURIComponent(id)}`);
const routeRun = (id) => `#/run/${encodeURIComponent(id)}`;
const routeLineage = (id) => `#/lineage/${encodeURIComponent(id)}`;
// `#/lineage/<run id>` opens the lineage view of that run's task over the list.
const LINEAGE_PATH = /^\/lineage(?:\/(.*))?$/;
// A malformed % sequence in the hash must not throw; it names no run (null).
function lineageId(raw) {
  try {
    return decodeURIComponent(raw || "");
  } catch {
    return null;
  }
}
// Frames share the tab's joint session history with the embedding page, so a
// framed dashboard never pushes or pops entries of its own. Comparing the
// window objects is allowed across origins.
const isFramed = () => window.top !== window;
// The mounted run list, so a lineage route opens in place without a refetch.
let homeView = null;
const objectURL = (sha, type) =>
  `${api(`/objects/${encodeURIComponent(sha)}`)}?${new URLSearchParams({ type })}`;
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key in node && !key.startsWith("aria") && key !== "role")
      node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child != null));
  return node;
}
const button = (text, onclick, kind = "ghost", attrs = {}) =>
  el("button", {
    type: "button",
    class: `btn btn-${kind} btn-sm`,
    text,
    title: text,
    onclick,
    ...attrs,
  });
const chip = (text, tone = "") =>
  el("span", { class: `chip ${tone}`, text, title: text });
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
// Error rates and distances, matched as whole words: "power" and "answer" are
// not metrics to minimise. "per" is left out because of tokens_per_sec.
const LOWER_BETTER_WORDS = new Set(
  ("wer cer der eer mer ter rtf mse rmse mae mape " +
    "nll ppl perplexity fid kid fad mcd latency").split(" "),
);
const lowerBetter = (key) =>
  /loss|err|error/i.test(key) ||
  String(key)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => LOWER_BETTER_WORDS.has(word));
// Status words are lowercase. A finished run that never logged a metric
// says so instead of looking like a clean result.
const hasMetrics = (run) =>
  run?.last_step != null ||
  (run?.keys || []).length > 0 ||
  Object.values(run?.summary || {}).some(isNumber);
const statusText = (status, run) =>
  status === "finished"
    ? run && !hasMetrics(run)
      ? "done · no metrics"
      : "done"
    : String(status || "unknown").toLowerCase();
const statusChip = (status, run) =>
  chip(
    statusText(status, run),
    { running: "accent", finished: "ok", crashed: "danger", stale: "warn" }[
      status
    ],
  );
const eyebrow = (text) => el("div", { class: "eyebrow", text });
const dot = (color) =>
  el("span", { class: "dot", style: `background:${color}` });
// "best_val_acc" reads as "best val_acc ↑"; the arrow is the better direction.
const metricLabel = (key) =>
  `${/^best_/.test(key) ? `best ${key.slice(5)}` : key} ${lowerBetter(key) ? "↓" : "↑"}`;
// Signed delta: true minus sign, and ±0 for no change.
const formatDelta = (delta) =>
  delta === 0
    ? "±0"
    : `${delta > 0 ? "+" : "−"}${formatNumber(Math.abs(delta))}`;
const deltaTone = (delta, key) =>
  delta == null || delta === 0
    ? ""
    : delta < 0 === lowerBetter(key)
      ? "ok"
      : "warn";
// Identity fields differ between any two runs, so they never count as a change.
const IDENTITY_KEYS = new Set(["name", "project", "out", "tags"]);
const HYPERPARAMETERS = ["lr", "batch_size", "epochs", "steps_per_epoch", "seed"];
function changedKeys(run, parent) {
  const keys = new Set([
    ...Object.keys(run.config || {}),
    ...Object.keys(parent.config || {}),
  ]);
  return [...keys]
    .filter(
      (key) =>
        !IDENTITY_KEYS.has(key) &&
        JSON.stringify(run.config?.[key]) !==
          JSON.stringify(parent.config?.[key]),
    )
    .sort();
}
// Root runs list their key hyperparameters (or, without any, the first params
// that vary across the project); children list only what changed.
function changedLine(run, parent, isRoot, siblingKeys = []) {
  if (isRoot) {
    const known = ["lr", "seed", "batch_size"].filter(
      (key) => key in (run.config || {}),
    );
    const shown = known.length
      ? known.map((key) => `${key}=${fmt(run.config[key])}`)
      : varied(run, siblingKeys).split(" · ").filter(Boolean).slice(0, 3);
    return ["root", ...shown].join(" · ");
  }
  const keys = changedKeys(run, parent);
  if (!keys.length) return "no param changes";
  return keys
    .map(
      (key) => `${key} ${fmt(parent.config?.[key])} → ${fmt(run.config?.[key])}`,
    )
    .join(" · ");
}
// Runs filter. Words match name, id and tags; "task:x", "tag:x" and
// "status:x" (with "failed" for crashed) narrow by task, tag and status; "key>n", "key<n", "key>=n",
// "key<=n" and "key=v" test config, then summary, values. "name.last|min|max<op><n>"
// (e.g. loss.min<0.5) tests run.metrics when present. Every token must hold.
const FILTER_COMPARISON = /^([^<>=:]+)(>=|<=|>|<|=)(.+)$/;
const METRIC_FILTER = /^(.+)\.(last|min|max)(>=|<=|>|<|=)(.+)$/;
function metricCompare(value, op, raw) {
  const number = Number(raw);
  if (op === "=")
    return String(fmt(value)).toLowerCase() === raw || value === number;
  if (!isNumber(value) || !Number.isFinite(number)) return false;
  return op === ">"
    ? value > number
    : op === "<"
      ? value < number
      : op === ">="
        ? value >= number
        : value <= number;
}
function metricKey(run, name) {
  if (!name || !run?.metrics) return undefined;
  if (Object.prototype.hasOwnProperty.call(run.metrics, name)) return name;
  return Object.keys(run.metrics).find(
    (item) => item.toLowerCase() === String(name).toLowerCase(),
  );
}
function metricStat(run, name, stat) {
  const key = metricKey(run, name);
  return key == null ? undefined : run.metrics[key]?.[stat];
}
function runMatches(run, query) {
  const text = `${run.name} ${run.run_id} ${(run.tags || []).join(" ")}`.toLowerCase();
  return query
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => {
      if (token.startsWith("task:"))
        return taskName(run).toLowerCase().includes(token.slice(5));
      if (token.startsWith("tag:"))
        return (run.tags || []).some((tag) =>
          String(tag).toLowerCase().includes(token.slice(4)),
        );
      if (token.startsWith("status:")) {
        const wanted = token.slice(7) === "failed" ? "crashed" : token.slice(7);
        return (
          String(run.status || "").toLowerCase() === wanted ||
          statusText(run.status, run).startsWith(wanted)
        );
      }
      const metricToken = METRIC_FILTER.exec(token);
      if (metricToken) {
        const [, name, stat, op, raw] = metricToken;
        // Only treat name.stat as a metric when this run actually has that
        // series; otherwise fall through so dotted config keys like lr.min
        // still use the comparison grammar.
        if (metricKey(run, name) != null)
          return metricCompare(metricStat(run, name, stat), op, raw);
      }
      const compared = FILTER_COMPARISON.exec(token);
      if (compared) {
        const [, name, op, raw] = compared;
        const pick = (source) =>
          Object.keys(source || {}).find((key) => key.toLowerCase() === name);
        const configKey = pick(run.config),
          summaryKey = pick(run.summary);
        if (configKey == null && summaryKey == null) return false;
        const value =
          configKey != null ? run.config[configKey] : run.summary[summaryKey];
        return metricCompare(value, op, raw);
      }
      return text.includes(token);
    });
}
function duration(run) {
  if (!run.created_at) return "—";
  const seconds = Math.max(
    0,
    ((run.finished_at ? new Date(run.finished_at) : Date.now()) -
      new Date(run.created_at)) /
      1000,
  );
  if (!Number.isFinite(seconds)) return "—";
  if (seconds < 1) return "<1 s";
  return seconds < 60
    ? `${formatNumber(Math.round(seconds))} s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`
      : `${formatNumber(seconds / 3600)} h`;
}
function kv(data, identity = false) {
  if (!Object.keys(data || {}).length)
    return el("span", { class: "muted", text: "—" });
  return el(
    "dl",
    { class: `kv-list ${identity ? "identity" : "mono"}` },
    ...Object.entries(data || {}).map(([key, value]) =>
      el(
        "div",
        {},
        el("dt", { text: key }),
        el("dd", {}, value instanceof Node ? value : fmt(value)),
      ),
    ),
  );
}
function card(title, content, aside) {
  return el(
    "section",
    { class: "card anatomy-card", "data-card": title },
    el("header", {}, el("h2", { class: "eyebrow", text: title }), aside),
    content,
  );
}
function table(headers, rows) {
  return el(
    "div",
    { class: "table-scroll" },
    el(
      "table",
      {},
      el(
        "thead",
        {},
        el("tr", {}, ...headers.map((text) => el("th", { text }))),
      ),
      el("tbody", {}, ...rows),
    ),
  );
}
const tableRow = (cells) =>
  el(
    "tr",
    {},
    ...cells.map((value) =>
      el("td", {}, value instanceof Node ? value : fmt(value)),
    ),
  );
let epoch = 0;
let controller;
let cleanup = () => {};
async function get(url, signal = controller?.signal) {
  const response = await fetch(url, { signal, credentials: "same-origin" });
  if (response.status === 401) {
    location.assign("/login");
    throw new Error("login required");
  }
  if (!response.ok)
    throw new Error(
      `${response.status}: ${url.includes("/objects/") ? "Object unavailable" : await response.text()}`,
    );
  return response.json();
}
function showError(node, error) {
  if (error.name === "AbortError") return;
  const message = error.message;
  // Repeated polls must not rebuild the same alert or screen readers re-announce it.
  const current = node.querySelector(":scope > .error");
  if (current?.textContent === message) return;
  node.replaceChildren(el("p", { class: "error", role: "alert", text: message }));
}
const LOADING_ANNOUNCE_DELAY = 50;
const loading = (text) => {
  const node = el("p", { class: "muted", role: "status", "aria-live": "polite" });
  setTimeout(() => {
    node.textContent = text;
  }, LOADING_ANNOUNCE_DELAY);
  return node;
};
const pollStatusNode = () =>
  el("span", {
    class: "poll-status",
    role: "status",
    "aria-live": "polite",
  });
function setPollStatus(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
let theme = "system";
try {
  const stored = localStorage.getItem("agenticml-theme");
  if (["system", "light", "dark"].includes(stored)) theme = stored;
} catch {}
// `?theme=dark|light` (fixed values only, as in embed.js) wins over the stored
// choice for this page load; nothing is written to storage here.
{
  const asked = new URLSearchParams(location.search).get("theme");
  if (asked === "dark" || asked === "light") theme = asked;
}
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  document.documentElement.dataset.theme =
    theme === "system" ? (systemTheme.matches ? "dark" : "light") : theme;
  document.querySelector("#theme").textContent = `Theme: ${theme}`;
  window.dispatchEvent(new Event("dashboard-theme"));
}
document.querySelector("#theme").onclick = () => {
  theme = ["system", "light", "dark"][
    (["system", "light", "dark"].indexOf(theme) + 1) % 3
  ];
  try {
    localStorage.setItem("agenticml-theme", theme);
  } catch {}
  applyTheme();
};
systemTheme.addEventListener("change", applyTheme);
applyTheme();
// Where this dashboard is served from: always a local store.
document.querySelector("#host").textContent = `local · ${location.host}`;
let serverMode = false;
let serverSession = null;
// Firebase and OIDC servers sign members in with an external provider: no
// passwords here, and no re-invite links for existing members.
const externalAuth = (session) => session?.auth === "firebase" || session?.auth === "oidc";
function inviteText() {
  if (serverSession?.auth === "firebase") {
    return "This invite link is shown once. They sign in with Google or email and password, using this email; the email must be verified.";
  }
  if (serverSession?.auth === "oidc") {
    return "This invite link is shown once. They sign in with your identity provider, using this email; the email must be verified.";
  }
  return "This invite link is shown once. They choose their own password.";
}
function viaLabel(via) {
  return via === "proxy"
    ? "Signed in through your identity proxy"
    : via === "key"
      ? "admin key"
      : via === "oidc"
        ? "OIDC"
        : via || "—";
}
// Same few lines as server/static/signout.js (the picker page): that file is not
// served by local `agenticml ui`, and this module is account-scoped on the server.
async function signOut() {
  const response = await fetch("/logout", {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-AgenticML-Request": "1" },
  });
  let target = "/login";
  // An OIDC server answers 200 with the provider's sign-out address.
  if (response.status === 200) {
    try {
      const data = await response.json();
      const url = new URL(data.redirect);
      if (url.protocol === "https:" || url.protocol === "http:") target = url.href;
    } catch {}
  }
  location.assign(target);
}
// The Contact us / Feedback button. Nothing is sent from here: the link only
// opens the visitor's own email app with a draft they read before sending.
function setupContact(contact, version) {
  if (!contact || typeof contact !== "object" || typeof contact.email !== "string" || !contact.email)
    return;
  const address = contact.email;
  const projectMode = contact.default === true;
  const fab = document.querySelector("#contact");
  const panel = document.querySelector("#contact-panel");
  const mail = document.querySelector("#contact-mail");
  const copy = document.querySelector("#contact-copy");
  const status = document.querySelector("#contact-status");
  const label = projectMode ? "Feedback" : "Contact us";
  document.querySelector("#contact-label").textContent = label;
  fab.setAttribute("aria-label", label);
  document.querySelector("#contact-title").textContent = projectMode
    ? "Feedback to the agenticml-lite team"
    : "Contact us";
  const note = document.querySelector("#contact-note");
  note.textContent = projectMode
    ? "This writes to the people who make agenticml-lite, not to your server admin. For access or account problems, ask your server admin."
    : "";
  note.hidden = !projectMode;
  document.querySelector("#contact-address").textContent = address;
  const versionLine =
    typeof version === "string" && version ? `Server: agenticml-lite ${version}` : "";
  const draft = () => {
    const slug = isAdminPath() ? null : currentWorkspaceSlug();
    const lines = ["", "", "---"];
    let subject = "agenticml (self-hosted): feedback";
    if (!projectMode) {
      subject = `agenticml: ${isAdminPath() ? "admin" : slug || "dashboard"}`;
      lines.push(`Page: ${location.pathname}${location.hash}`);
      if (slug) lines.push(`Workspace: ${slug}`);
    }
    if (versionLine) lines.push(versionLine);
    return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
  };
  let statusTimer = 0;
  const refresh = () => {
    mail.href = draft();
    clearTimeout(statusTimer);
    status.textContent = "";
  };
  refresh();
  panel.addEventListener("beforetoggle", (event) => {
    if (event.newState === "open") refresh();
  });
  // Back/Forward changes the route without closing the open panel; keep the
  // draft naming the page the user is on.
  addEventListener("hashchange", () => {
    if (panel.matches(":popover-open")) mail.href = draft();
  });
  panel.addEventListener("toggle", (event) => {
    // On close the browser returns focus to the button for Escape and Close;
    // after a click elsewhere on the page, focus stays where the click put it.
    if (event.newState === "open") mail.focus();
  });
  const selectAddress = () => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("#contact-address"));
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };
  // The status region stays rendered. Clearing it first and setting the text on
  // the next tick makes a screen reader announce a repeated "Copied" too.
  const say = (text, ms) => {
    clearTimeout(statusTimer);
    status.textContent = "";
    statusTimer = setTimeout(() => {
      status.textContent = text;
      if (ms) statusTimer = setTimeout(() => (status.textContent = ""), ms);
    }, 50);
  };
  copy.onclick = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(address);
      say("Copied", 2000);
    } catch {
      selectAddress();
      say("Select the address above to copy it");
    }
  };
  document.body.classList.add("has-contact");
  fab.hidden = false;
}
const sessionReady = fetch(api("/account/session"), { credentials: "same-origin" })
  .then(async (response) => {
    let data = null;
    try {
      data = await response.json();
    } catch {}
    if (response.status === 404) return;
    if (response.status === 401) {
      location.assign("/login");
      return;
    }
    if (!response.ok || !data) return;
    serverMode = true;
    serverSession = data;
    const adminPath = isAdminPath();
    // Workspace pages get one Settings entry (Keys, Team and Account live there);
    // the Account dialog stays only on /admin, which has no Settings page.
    const onWorkspace = !adminPath && currentWorkspaceSlug() !== null;
    document.querySelector("#nav-workspaces").hidden = !onWorkspace && !adminPath;
    document.querySelector("#nav-settings").hidden = !onWorkspace;
    document.querySelector("#nav-admin").hidden = !onWorkspace || !data.server_admin;
    // The empty label keeps its auto margin, which right-aligns the bar's buttons.
    document.querySelector("#host").textContent = "";
    const box = document.querySelector("#session");
    const label = document.querySelector("#session-label");
    label.textContent = `Signed in as ${data.user} · ${currentWorkspaceRole(data)}`;
    box.title = label.textContent;
    box.hidden = false;
    const account = document.querySelector("#account");
    account.hidden = !adminPath;
    const signOutButton = document.querySelector("#sign-out");
    signOutButton.hidden = data.via === "proxy";
    signOutButton.onclick = signOut;
    account.onclick = () => openAccountDialog();
    loadUsageBanner();
    setupContact(data.contact, data.version);
  })
  .catch(() => {});
document.querySelector("#close-lightbox").onclick = () =>
  document.querySelector("#lightbox").close();

// Tab and Shift+Tab wrap inside a modal host instead of leaving it.
function trapTab(host, event) {
  const targets = [
    ...host.querySelectorAll(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((node) => {
    if (node.tabIndex < 0 || node.matches(":disabled") ||
        !node.getClientRects().length || getComputedStyle(node).visibility !== "visible")
      return false;
    for (let parent = node.parentElement; parent !== host; parent = parent.parentElement) {
      if (parent.hidden || (parent.matches("details:not([open])") &&
          !parent.querySelector(":scope > summary")?.contains(node))) return false;
    }
    return true;
  });
  const index = targets.indexOf(document.activeElement);
  if (
    index === -1 ||
    (event.shiftKey && index === 0) ||
    (!event.shiftKey && index === targets.length - 1)
  ) {
    event.preventDefault();
    (event.shiftKey ? targets.at(-1) : targets[0])?.focus();
  }
}
// The signed-in user's identity, workspaces and password form. The Account
// dialog (admin path) and the Settings Account card share it.
function accountDetails(session, { card = false } = {}) {
  const error = el("p", { class: "error", role: "alert", hidden: true });
  const status = el("p", { class: "muted", role: "status", hidden: true });
  const firebaseAuth = externalAuth(session);
  let current = null;
  let next = null;
  let form = null;
  const currentInput = () => el("input", {
    id: "account-current", class: "field", type: "password",
    autocomplete: "current-password", required: true,
  });
  if (!firebaseAuth) {
    current = session.password_set ? currentInput() : null;
    next = el("input", {
      id: "account-new", class: "field", type: "password",
      minLength: 12, maxLength: 1024, autocomplete: "new-password", required: true,
    });
    const confirm = el("input", {
      id: "account-confirm", class: "field", type: "password",
      minLength: 12, maxLength: 1024, autocomplete: "new-password", required: true,
    });
    const save = el("button", { type: "submit", class: "btn btn-primary", text: "Change password" });
    form = el("form", { class: "stack" },
      current
        ? el("label", { class: "field-label", htmlFor: current.id, text: "Current password" })
        : null,
      current,
      el("label", { class: "field-label", htmlFor: next.id, text: "New password" }), next,
      el("label", { class: "field-label", htmlFor: confirm.id, text: "Confirm password" }), confirm,
      save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.hidden = true;
      status.hidden = true;
      if (next.value !== confirm.value) {
        error.textContent = "Passwords do not match";
        error.hidden = false;
        return;
      }
      save.disabled = true;
      try {
        const response = await fetch(api("/account/password"), {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-AgenticML-Request": "1", "Content-Type": "application/json" },
          body: JSON.stringify(current
            ? { current: current.value, new: next.value }
            : { new: next.value }),
        });
        const data = await response.json().catch(() => null);
        if (response.status === 401 && data?.error === "login required") {
          location.assign("/login");
          return;
        }
        if (!response.ok) throw new Error(
          (typeof data?.error === "string" && data.error) || `Password change failed (${response.status})`);
        if (serverSession) serverSession.password_set = true;
        status.textContent = "Password updated";
        status.hidden = false;
        form.reset();
        if (!current) {
          // A password now exists, so the next change must give the current one.
          current = currentInput();
          form.prepend(
            el("label", { class: "field-label", htmlFor: current.id, text: "Current password" }),
            current);
        }
      } catch (reason) {
        error.textContent = reason.message;
        error.hidden = false;
      } finally {
        save.disabled = false;
      }
    });
  }
  const identity = el("dl", { class: "kv-list identity" },
    el("div", {}, el("dt", { text: "User" }), el("dd", { text: session.user })),
    el("div", {}, el("dt", { text: "Role" }), el("dd", { text: currentWorkspaceRole(session) })),
    el("div", {}, el("dt", { text: "Sign-in" }), el("dd", { text: viaLabel(session.via) })));
  const password = firebaseAuth ? [] : [form, error, status];
  return {
    identity,
    switcher: workspaceSwitcher(session, { card }),
    password: card && password.length
      ? [el("details", { class: "settings-details" },
          el("summary", { text: "Change password" }), ...password)]
      : password,
    focusTarget: firebaseAuth ? null : (current || next),
  };
}
function openAccountDialog() {
  const session = serverSession;
  if (!session) return;
  const previous = document.activeElement;
  const host = el("dialog", { class: "key-dialog", "aria-label": "Account" });
  const details = accountDetails(session);
  host.append(
    el("div", { class: "heading" },
      el("h2", { text: "Account" }),
      button("Close", () => host.close(), "secondary")),
    details.identity,
    details.switcher,
    ...details.password,
  );
  host.addEventListener("keydown", (event) => {
    if (event.key === "Tab") trapTab(host, event);
  });
  host.addEventListener("close", () => {
    host.remove();
    previous?.isConnected && previous.focus();
  }, { once: true });
  document.body.append(host);
  host.showModal();
  (details.focusTarget || host.querySelector("button"))?.focus();
}
// Focus hosts own their keyboard handler so nested focus views close independently.
function focus(title, subtitle, className = "", onClose = () => {}) {
  const previous = document.activeElement;
  const body = el("div", { class: "focus-body" });
  const host = el("section", {
    class: `focus-overlay ${className}`,
    role: "dialog",
    "aria-modal": "true",
    "aria-label": title,
  });
  const close = () => {
    window.removeEventListener("keydown", keydown);
    host.remove();
    previous?.focus();
    onClose();
  };
  const keydown = (event) => {
    const topmost = [...document.querySelectorAll(".focus-overlay")].at(-1);
    // A workspace or lineage dialog above this view owns the keyboard.
    if (topmost !== host || document.querySelector("#lightbox[open], .ws, .lv-backdrop")) return;
    if (event.key === "Escape") {
      event.stopImmediatePropagation();
      close();
    } else if (event.key === "Tab") trapTab(host, event);
  };
  const exit = button("Exit focus", close, "secondary");
  host.append(
    el(
      "header",
      {},
      el("span", { class: "focus-label", text: "Focus" }),
      el("h1", { text: title }),
      el("span", { class: "muted", text: subtitle }),
      el(
        "div",
        { class: "exit" },
        el("kbd", { class: "muted", text: "esc" }),
        exit,
      ),
    ),
    body,
  );
  document.body.append(host);
  window.addEventListener("keydown", keydown);
  exit.focus();
  return { host, body, close };
}
function variedKeys(runs) {
  const keys = [
    ...new Set(runs.flatMap((run) => Object.keys(run.config || {}))),
  ];
  return keys
    .filter(
      (key) =>
        new Set(runs.map((run) => JSON.stringify(run.config?.[key]))).size > 1,
    )
    .sort();
}
const varied = (run, keys) =>
  keys
    .filter((key) => fmt(run.config?.[key]).length <= 40)
    .map((key) => `${key}=${fmt(run.config?.[key])}`)
    .join(" · ");
const headline = (run) => {
  const keys = Object.keys(run.summary || {}).filter((key) =>
    isNumber(run.summary[key]),
  );
  return keys.find((key) => /loss|acc/i.test(key)) || keys[0];
};
const RUN_ID_SUFFIX = /^(\d{8}T\d{6})-([0-9a-fA-F]{8})$/;
function shortRunId(id) {
  const text = String(id || "");
  const matched = RUN_ID_SUFFIX.exec(text);
  return matched ? matched[2] : text.slice(0, 8);
}
const LINEAGE_REFRESH_MS = 15000;
const LINEAGE_RETRY_MS = 1000;
const LINEAGE_RETRY_MAX_MS = 30000;
function lineageSignature(runs) {
  return runs
    .map((run) =>
      JSON.stringify([
        run.run_id, run.status || "", run.name || "", run.created_at || "",
        run.task || "", run.task_source || "", run.arch || null,
      ]),
    )
    .sort()
    .join("\n");
}
const taskName = (run) => (typeof run?.task === "string" ? run.task : "");
const createdTime = (run) => {
  const time = Date.parse(run?.created_at);
  return Number.isFinite(time) ? time : -Infinity;
};
const newestFirst = (a, b) =>
  createdTime(b) - createdTime(a) ||
  String(a.run_id).localeCompare(String(b.run_id));
// A task is judged by the first headline metric any of its runs logged.
const primaryMetric = (runs) => runs.map(headline).find(Boolean) || null;
// Smaller is better; runs without the metric sort last.
const metricScore = (run, key) => {
  const value = run?.summary?.[key];
  return key && isNumber(value) ? (lowerBetter(key) ? value : -value) : Infinity;
};
// A crashed run's partial metric never counts as the best result.
function bestRun(runs, key) {
  let best = null;
  for (const run of runs)
    if (run.status !== "crashed" && metricScore(run, key) < metricScore(best, key)) best = run;
  return best;
}
// Lineage inside one task. A parent outside the task starts a new root (an
// explicit parent_run_id may cross tasks). Siblings are ordered so the subtree
// holding the best metric keeps its parent's lane; every later sibling opens
// a new lane below.
function taskTree(runs, parentOf, metricKey) {
  const items = new Map(
    runs.map((run) => [run.run_id, { run, parent: null, kids: [], depth: 0, lane: 0 }]),
  );
  for (const item of items.values()) {
    const parent = items.get(parentOf(item.run.run_id));
    if (parent && parent !== item) {
      item.parent = parent;
      parent.kids.push(item);
    }
  }
  const scores = new Map();
  const score = (item, trail = new Set()) => {
    if (scores.has(item)) return scores.get(item);
    if (trail.has(item)) return Infinity;
    trail.add(item);
    let value = metricScore(item.run, metricKey);
    for (const kid of item.kids) value = Math.min(value, score(kid, trail));
    scores.set(item, value);
    return value;
  };
  const rank = (a, b) =>
    score(a) - score(b) ||
    createdTime(a.run) - createdTime(b.run) ||
    String(a.run.run_id).localeCompare(String(b.run.run_id));
  const order = [];
  const seen = new Set();
  let lane = -1;
  const walk = (item, depth, at) => {
    seen.add(item);
    item.depth = depth;
    item.lane = at;
    order.push(item);
    let first = true;
    for (const kid of item.kids.sort(rank)) {
      if (seen.has(kid)) continue;
      walk(kid, depth + 1, first ? at : ++lane);
      first = false;
    }
  };
  for (const root of [...items.values()].filter((item) => !item.parent).sort(rank))
    walk(root, 0, ++lane);
  // A parent cycle has no root; break it at its oldest run.
  for (const item of [...items.values()].sort((a, b) => rank(a, b))) {
    if (seen.has(item)) continue;
    item.parent = null;
    walk(item, 0, ++lane);
  }
  return {
    items,
    order,
    lanes: lane + 1,
    depth: order.reduce((max, item) => Math.max(max, item.depth + 1), 0),
  };
}
const STATUS_TONE = { finished: "ok", running: "accent", crashed: "warn", stale: "warn" };
// Mini lineage: one 7px dot per run, generations left to right, a branch
// drops to the next lane.
function lineageStrip(tree, task) {
  const x = (item) => 3 + item.depth * 22;
  const y = (item) => 3 + item.lane * 8;
  const lines = [];
  for (const item of tree.order) {
    if (!item.parent) continue;
    const px = x(item.parent) + 3,
      py = y(item.parent) + 3,
      cy = y(item) + 3;
    if (cy !== py)
      lines.push(el("span", {
        class: "task-strip-line",
        style: `left:${px}px;top:${Math.min(py, cy)}px;width:1px;height:${Math.abs(cy - py)}px`,
      }));
    lines.push(el("span", {
      class: "task-strip-line",
      style: `left:${px}px;top:${cy}px;width:${x(item) + 3 - px}px;height:1px`,
    }));
  }
  const dots = tree.order.map((item) =>
    el("span", {
      class: `task-strip-dot ${STATUS_TONE[item.run.status] || ""}`,
      title: item.run.name || item.run.run_id,
      style: `left:${x(item)}px;top:${y(item)}px`,
    }),
  );
  const runs = tree.order.length;
  return el(
    "div",
    {
      class: "task-strip",
      role: "img",
      "aria-label": `Lineage of ${task || "no task"}: ${runs} run${runs === 1 ? "" : "s"}, ${tree.depth} level${tree.depth === 1 ? "" : "s"}`,
      style: `width:${13 + Math.max(tree.depth - 1, 0) * 22}px;height:${13 + Math.max(tree.lanes - 1, 0) * 8}px`,
    },
    ...lines,
    ...dots,
  );
}
const shortTime = (time) =>
  new Date(time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
function lastSyncedLabel(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const deltaSec = (ms - Date.now()) / 1000;
  const abs = Math.abs(deltaSec);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const relative =
    abs < 60
      ? rtf.format(Math.round(deltaSec), "second")
      : abs < 3600
        ? rtf.format(Math.round(deltaSec / 60), "minute")
        : abs < 86400
          ? rtf.format(Math.round(deltaSec / 3600), "hour")
          : rtf.format(Math.round(deltaSec / 86400), "day");
  return { text: `Last synced ${relative}`, title: date(value) };
}
const stepText = (step) =>
  step == null
    ? "—"
    : step >= 1000
      ? `${(step / 1000).toFixed(step % 1000 && step < 10000 ? 1 : 0)}k`
      : String(step);
const metricShort = (key) => String(key || "metric").replace(/^best_/, "");
// Badge for a run in the lineage view; the best run outranks its status.
function lineageBadge(run, isBest) {
  if (isBest) return ["★ best", "ok"];
  if (run.status === "running") return ["running", "accent"];
  if (run.status === "crashed") return ["failed", "warn"];
  if (run.status === "finished") return hasMetrics(run) ? ["done", ""] : ["no metrics", ""];
  return [statusText(run.status, run), "warn"];
}
// Why a run needs a second look, from what the run list already carries.
function runWarning(run) {
  if (run.status === "crashed") {
    const code = run.summary?._exit_code;
    return `Run failed${code != null ? ` with exit code ${fmt(code)}` : ""}${run.last_step != null ? ` at step ${stepText(run.last_step)}` : ""}.`;
  }
  if (run.status === "stale") return "No heartbeat: the process may have died.";
  if (run.status === "finished" && !hasMetrics(run)) return "Finished without logging any metrics.";
  return null;
}
// Lineage view geometry: 228×112 boxes in 268px generation columns and
// 136px lanes, under a 40px row of generation labels.
const LV_W = 228;
const LV_H = 112;
const LV_COL = 268;
const LV_ROW = 136;
const LV_PAD = 20;
const LV_TOP = 40;
const TASK_SHOWN = 5;
async function home(version, lineageTarget = null) {
  // A lineage route that loaded the page cold: opened once the first list arrives.
  // { id, raw }: id is the decoded run id ("" none, null malformed), raw the hash text.
  let pendingLineage = lineageTarget;
  const selected = new Set();
  // Keys are "project\0task"; a group stays collapsed or expanded across polls.
  const collapsed = new Set();
  const showAll = new Set();
  const search = el("input", {
    type: "search",
    class: "field",
    placeholder: "task:imagegen   lr>0.1   status:failed",
    "aria-label": "Filter runs",
  });
  const tabs = el("div", {
    class: "tabs",
    role: "tablist",
    "aria-label": "Projects",
  });
  const selection = el("div", {
    class: "selection-bar is-empty",
    "data-testid": "selection-bar",
  });
  const content = el("div", { class: "stack" });
  // Outside `content` so draw() and showError() do not remove it.
  const lineageNotice = el("p", {
    class: "error lineage-notice",
    role: "status",
    "aria-live": "polite",
    hidden: true,
  });
  const status = pollStatusNode();
  const count = el("p", { class: "runs-summary" });
  app.replaceChildren(
    el(
      "div",
      { class: "workspace runs-workspace stack" },
      el(
        "div",
        { class: "heading runs-heading" },
        el(
          "div",
          { class: "runs-title" },
          eyebrow("Workspace · local"),
          el("h1", { text: "Runs" }),
          count,
        ),
        el(
          "div",
          { class: "runs-controls" },
          el(
            "div",
            { class: "runs-metric-picker", hidden: true },
            el(
              "label",
              {},
              el("span", { class: "field-label", text: "Metric" }),
              el("select", {
                class: "field",
                "aria-label": "Metric",
                "data-testid": "runs-metric",
              }),
            ),
            el(
              "label",
              {},
              el("span", { class: "field-label", text: "Stat" }),
              el("select", {
                class: "field",
                "aria-label": "Metric statistic",
                "data-testid": "runs-metric-stat",
              }),
            ),
          ),
          el(
            "label",
            { class: "runs-filter" },
            el("span", { class: "field-label", text: "Filter runs" }),
            search,
          ),
        ),
      ),
      el(
        "div",
        { class: "tabs-row" },
        tabs,
        el("span", {
          class: "tabs-note",
          text: "Grouped by project › task · newest first",
        }),
      ),
      el("div", { class: "selection-slot" }, selection),
      lineageNotice,
      content,
      status,
    ),
  );
  const metricSelect = content.parentElement.querySelector("[data-testid=runs-metric]");
  const statSelect = content.parentElement.querySelector("[data-testid=runs-metric-stat]");
  const metricControl = metricSelect.closest(".runs-metric-picker");
  statSelect.replaceChildren(
    ...["last", "min", "max"].map((stat) => el("option", { value: stat, text: stat })),
  );
  let runs = [],
    project = null,
    timer,
    searchTimer,
    seq = 0,
    metricNames = [],
    pickedMetric = "",
    pickedStat = "last",
    // The saved choice; kept when the metric is not in the list yet so it
    // returns once the metric is first logged.
    preferredMetric = "",
    metricsLoaded = false,
    runsLoaded = false,
    recheckMetrics = false,
    metricsSeq = 0,
    polls = 0;
  const metricsSignal = controller?.signal;
  const requestedMetrics = new Set();
  const rejectedMetrics = new Set();
  const metricPrefKey = () =>
    `agenticml-runs-metric:${currentWorkspaceSlug() || ""}`;
  try {
    const stored = JSON.parse(localStorage.getItem(metricPrefKey()) || "null");
    if (stored && typeof stored.name === "string") pickedMetric = stored.name;
    if (stored && ["last", "min", "max"].includes(stored.stat)) pickedStat = stored.stat;
  } catch {}
  preferredMetric = pickedMetric;
  function saveMetricPref() {
    try {
      localStorage.setItem(
        metricPrefKey(),
        JSON.stringify({ name: preferredMetric, stat: pickedStat }),
      );
    } catch {}
  }
  function fillMetricSelect() {
    metricSelect.replaceChildren(
      el("option", { value: "", text: "None" }),
      ...metricNames.map((name) => el("option", { value: name, text: name })),
    );
    // Keep the saved choice until the first list arrives, so the first /runs
    // already carries it.
    if (metricsLoaded)
      pickedMetric = metricNames.includes(preferredMetric) ? preferredMetric : "";
    metricSelect.value = metricNames.includes(pickedMetric) ? pickedMetric : "";
    statSelect.value = pickedStat;
    metricControl.hidden = metricNames.length === 0;
  }
  // Fetches the metric names without blocking /runs. A failure keeps the old
  // list, and the select is rebuilt only when the list really changed.
  async function loadMetricNames() {
    if (!serverMode) return;
    const mine = ++metricsSeq;
    const mountEpoch = epoch;
    try {
      const response = await fetch(api("/metrics"), {
        credentials: "same-origin",
        signal: metricsSignal,
      });
      if (!response.ok) return;
      const data = await response.json();
      if (epoch !== mountEpoch || mine !== metricsSeq || !Array.isArray(data.metrics)) return;
      const next = data.metrics.filter((name) => typeof name === "string" && name);
      const first = !metricsLoaded;
      metricsLoaded = true;
      if (
        !first &&
        next.length === metricNames.length &&
        next.every((name, index) => name === metricNames[index])
      )
        return;
      metricNames = next;
      const before = pickedMetric;
      fillMetricSelect();
      if (pickedMetric !== before) draw();
      // A filter token may now resolve to a differently cased metric name.
      if (metricQueryNames().some((name) => !requestedMetrics.has(name))) {
        if (runsLoaded) refresh();
        else recheckMetrics = true;
      }
    } catch {}
  }
  metricSelect.onchange = () => {
    preferredMetric = pickedMetric = metricSelect.value;
    saveMetricPref();
    refresh();
  };
  statSelect.onchange = () => {
    pickedStat = statSelect.value;
    saveMetricPref();
    draw();
  };
  function usableMetricName(name) {
    return Boolean(name) && name.length <= 200 && !name.includes(",");
  }
  function metricQueryNames() {
    const names = [];
    const seen = new Set();
    const add = (name) => {
      if (
        !usableMetricName(name) ||
        seen.has(name) ||
        rejectedMetrics.has(name) ||
        names.length >= 8
      )
        return;
      seen.add(name);
      names.push(name);
    };
    add(pickedMetric);
    for (const token of search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)) {
      const match = METRIC_FILTER.exec(token);
      if (!match) continue;
      add(metricNames.find((name) => name.toLowerCase() === match[1]) || match[1]);
    }
    return names;
  }
  function runsMetricsQuery(names) {
    return names.length
      ? `?metrics=${names.map(encodeURIComponent).join(",")}`
      : "";
  }
  function sortTaskRuns(taskRuns) {
    if (!pickedMetric) return taskRuns.slice().sort(newestFirst);
    const lower = lowerBetter(pickedMetric);
    return taskRuns.slice().sort((a, b) => {
      const av = metricStat(a, pickedMetric, pickedStat);
      const bv = metricStat(b, pickedMetric, pickedStat);
      const aMissing = !isNumber(av);
      const bMissing = !isNumber(bv);
      if (aMissing !== bMissing) return aMissing ? 1 : -1;
      if (aMissing) return newestFirst(a, b);
      const cmp = lower ? av - bv : bv - av;
      return cmp || newestFirst(a, b);
    });
  }
  const groupKey = (run) => `${run.project || ""}\u0000${taskName(run)}`;
  const EMPTY_SELECTION =
    "Select two or more runs to overlay their curves and diff their configs.";
  const selectionCount = el("span", { text: EMPTY_SELECTION });
  const selectionChips = el("span", { class: "selection-chips", hidden: true });
  const selectionWarn = el("span", {
    class: "selection-warn",
    text: "Different tasks — Δ isn't lineage-based",
    hidden: true,
  });
  const selectionHint = el("span", {
    class: "selection-hint",
    text: "Overlay curves and diff configs side by side.",
    hidden: true,
  });
  const compareButton = button(
    "Compare runs",
    () => {
      const query = new URLSearchParams({ selection: "1" });
      for (const id of selected) query.append("runs", id);
      location.hash = `#/compare?${query}`;
    },
    "primary",
  );
  const selectionActions = el(
    "div",
    { class: "actions", hidden: true },
    compareButton,
    button("Clear", () => {
      selected.clear();
      updateSelection();
    }),
  );
  selection.append(
    selectionCount,
    selectionChips,
    selectionWarn,
    selectionHint,
    selectionActions,
  );
  function updateSelection() {
    const picked = runs.filter((run) => selected.has(run.run_id));
    const crossTask = new Set(picked.map(groupKey)).size > 1;
    selection.classList.toggle("is-empty", !selected.size);
    selectionActions.hidden = !selected.size;
    selectionChips.hidden = !selected.size;
    selectionWarn.hidden = !crossTask;
    selectionHint.hidden = selected.size < 2 || crossTask;
    selectionCount.textContent = selected.size
      ? `${selected.size} run${selected.size === 1 ? "" : "s"} selected`
      : EMPTY_SELECTION;
    const names = picked.map((run) => run.name || run.run_id);
    if (selectionChips.dataset.names !== JSON.stringify(names)) {
      selectionChips.dataset.names = JSON.stringify(names);
      selectionChips.replaceChildren(...names.map((name) => chip(name)));
    }
    compareButton.disabled = selected.size < 2;
    for (const row of content.querySelectorAll(".run-row")) {
      const on = selected.has(row.dataset.runId);
      row.dataset.picked = on;
      row.querySelector(".check").checked = on;
    }
  }
  // One /api/lineage fetch per project, refetched when its runs change and
  // every 15 s while one is running. Failures back off 1s, 2s, 4s… to 30s,
  // independent of the runs poll.
  const lineage = new Map();
  function ensureLineage(key, siblings) {
    const signature = lineageSignature(siblings);
    let entry = lineage.get(key);
    if (!entry) {
      entry = { data: null, byId: new Map(), wanted: null, token: 0, fetchedAt: 0, retry: null, delay: 0 };
      lineage.set(key, entry);
    }
    const due =
      siblings.some((run) => run.status === "running") &&
      Date.now() - entry.fetchedAt >= LINEAGE_REFRESH_MS;
    if (entry.wanted === signature && (entry.retry || !due)) return;
    fetchLineage(key, entry, signature);
  }
  function fetchLineage(key, entry, signature) {
    clearTimeout(entry.retry);
    entry.retry = null;
    const token = ++entry.token;
    entry.wanted = signature;
    entry.fetchedAt = Date.now();
    const current = () =>
      epoch === version && entry.token === token && lineage.get(key) === entry;
    get(`${api("/lineage")}?${new URLSearchParams({ project: key })}`)
      .then((data) => {
        if (!current()) return;
        if (!Array.isArray(data?.nodes)) throw new Error("Invalid lineage response");
        entry.data = data;
        entry.byId = new Map(data.nodes.map((node) => [node.run_id, node]));
        entry.delay = 0;
        draw();
      })
      .catch((error) => {
        if (error.name === "AbortError" || !current()) return;
        entry.delay = Math.min(
          entry.delay ? entry.delay * 2 : LINEAGE_RETRY_MS,
          LINEAGE_RETRY_MAX_MS,
        );
        entry.retry = setTimeout(() => {
          entry.retry = null;
          if (current()) fetchLineage(key, entry, entry.wanted);
        }, entry.delay);
      });
  }
  function dropLineage(key) {
    clearTimeout(lineage.get(key)?.retry);
    lineage.delete(key);
  }
  // "Changed vs parent" and "Δ vs parent" read the lineage parent. Until a
  // project's lineage answers, both cells stay "—" rather than guessing.
  function parentFacts(run, metricKey, entry, keys) {
    const unknown = { changed: "—", delta: "—", tone: "" };
    const node = entry?.byId.get(run.run_id);
    if (!node) return unknown;
    if (!node.parent_run_id)
      return { ...unknown, changed: changedLine(run, null, true, keys) };
    const parent = runs.find((other) => other.run_id === node.parent_run_id);
    if (!parent) return unknown;
    const value = run.summary?.[metricKey],
      base = parent.summary?.[metricKey];
    const delta = isNumber(value) && isNumber(base) ? value - base : null;
    return {
      changed: changedLine(run, parent, false),
      delta: delta == null ? "—" : formatDelta(delta),
      tone: deltaTone(delta, metricKey),
    };
  }
  function runRow(run, metricKey, entry, keys) {
    const check = el("input", {
      type: "checkbox",
      role: "checkbox",
      class: "check",
      checked: selected.has(run.run_id),
      "aria-label": `Select ${run.name || run.run_id}`,
      "data-focus": `check:${run.run_id}`,
      onclick: (event) => event.stopPropagation(),
      onchange: () => {
        selected.has(run.run_id)
          ? selected.delete(run.run_id)
          : selected.add(run.run_id);
        updateSelection();
      },
      onkeydown: (event) => event.stopPropagation(),
    });
    const facts = parentFacts(run, metricKey, entry, keys);
    const metricValue = pickedMetric
      ? fmt(metricStat(run, pickedMetric, pickedStat))
      : fmt(run.summary?.[metricKey]);
    return el(
      "div",
      {
        class: `run-grid run-row${pickedMetric ? " has-picked-metric" : ""}`,
        "data-run-id": run.run_id,
        "data-picked": selected.has(run.run_id),
        "data-focus": `row:${run.run_id}`,
        role: "button",
        tabIndex: 0,
        onclick: () => {
          location.hash = routeRun(run.run_id);
        },
        onkeydown: (event) => {
          if (event.key === "Enter") location.hash = routeRun(run.run_id);
        },
      },
      check,
      el(
        "div",
        { class: "run-identity" },
        el(
          "div",
          { class: "inline" },
          el("a", {
            class: "run-name",
            href: routeRun(run.run_id),
            text: run.name || run.run_id,
            title: run.name || run.run_id,
            "data-focus": `name:${run.run_id}`,
            onclick: (event) => event.stopPropagation(),
          }),
          el("span", { class: "run-id", text: shortRunId(run.run_id) }),
          serverMode && run.owner
            ? el("span", { class: "run-owner", text: run.owner, title: `Owner ${run.owner}` })
            : null,
        ),
        el("div", {
          class: "run-varied",
          text: facts.changed,
          title: facts.changed,
        }),
        pickedMetric
          ? el("span", {
              class: "run-picked-inline muted",
              text: `${pickedMetric} ${metricValue}`,
            })
          : null,
      ),
      el(
        "div",
        {
          class: "run-status",
          title: lastSyncedLabel(run.last_sync_at)?.text || "",
        },
        statusChip(run.status, run),
      ),
      el("span", { class: "muted run-progress", text: stepText(run.last_step) }),
      el("span", {
        class: "run-number run-metric",
        title: pickedMetric || metricKey || "",
        text: metricValue,
      }),
      el("span", {
        class: `run-number run-delta ${facts.tone}`,
        text: facts.delta,
      }),
      el("span", { class: "run-number run-duration", text: duration(run) }),
      el("span", { class: "run-chevron", "aria-hidden": "true", text: "›" }),
    );
  }
  const columns = (metricKey) =>
    el(
      "div",
      { class: `run-grid run-columns${pickedMetric ? " has-picked-metric" : ""}` },
      el("span"),
      el("span", { text: "Run · changed vs parent" }),
      el("span", { class: "run-status", text: "Status" }),
      el("span", { class: "run-progress", text: "Last step" }),
      el("span", {
        class: "run-number run-metric",
        text: pickedMetric
          ? `${pickedMetric} ${pickedStat}`
          : metricKey
            ? metricLabel(metricKey)
            : "Metric",
        title: pickedMetric || metricKey || "",
      }),
      el("span", { class: "run-number run-delta", text: "Δ vs parent" }),
      el("span", { class: "run-number run-duration", text: "Wall time" }),
      el("span", { class: "run-chevron" }),
    );
  // One dashed box per (project, task): header with the task's metric and a
  // mini lineage, then its newest runs.
  function taskGroup(key, task, taskRuns, visible, entry, keys) {
    const id = `${key}\u0000${task}`;
    const open = !collapsed.has(id);
    const metricKey = primaryMetric(taskRuns);
    const best = bestRun(taskRuns, metricKey);
    const running = taskRuns.filter((run) => run.status === "running").length;
    const failed = taskRuns.filter((run) => run.status === "crashed").length;
    const finished = taskRuns
      .map((run) => Date.parse(run.finished_at))
      .filter(Number.isFinite);
    const summary = [
      `${taskRuns.length} run${taskRuns.length === 1 ? "" : "s"}`,
      running ? `${running} running` : null,
      failed ? `${failed} failed` : null,
      running
        ? "running now"
        : finished.length
          ? `last ${shortTime(Math.max(...finished))}`
          : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const source = taskRuns.find((run) => run.task_source)?.task_source;
    const tree = entry?.data
      ? taskTree(taskRuns, (runId) => entry.byId.get(runId)?.parent_run_id, metricKey)
      : null;
    const head = el(
      "div",
      { class: "task-head" },
      el(
        "button",
        {
          type: "button",
          class: "task-toggle",
          "aria-expanded": String(open),
          "aria-label": `${open ? "Collapse" : "Expand"} ${task || "no task"}`,
          "data-focus": `toggle:${id}`,
          onclick: () => {
            open ? collapsed.add(id) : collapsed.delete(id);
            draw();
          },
        },
        el("span", { class: "task-caret", "aria-hidden": "true", text: open ? "▾" : "▸" }),
        el("span", { class: "task-name", text: task || "no task", title: task || "no task" }),
      ),
      task ? chip(`task · ${source || "—"}`, "task-source") : null,
      el("span", { class: "task-summary", text: summary }),
      metricKey
        ? el(
            "span",
            { class: "task-metric" },
            `${metricLabel(metricKey)} `,
            el("span", {
              class: "task-best",
              text: best ? fmt(best.summary[metricKey]) : "—",
            }),
          )
        : null,
      el(
        "div",
        { class: "task-tools" },
        tree ? lineageStrip(tree, task) : null,
        button("Lineage ⤢", () => {
          // The view opens on the run it focuses by default (render() picks
          // the same when focusId is null), so the URL names it. Without the
          // task's tree yet, the oldest run is the nearest guess.
          const oldest = taskRuns.reduce((first, run) =>
            createdTime(run) < createdTime(first) ? run : first);
          const focusRun = best || tree?.order[0].run || oldest;
          if (isFramed()) history.replaceState(null, "", routeLineage(focusRun.run_id));
          else history.pushState({ lineageFromList: true }, "", routeLineage(focusRun.run_id));
          openLineageView(key, task, focusRun.run_id);
        }, "secondary", {
          "aria-haspopup": "dialog",
          "aria-label": `Open lineage of ${task || "no task"}`,
          "data-focus": `lineage:${id}`,
        }),
      ),
    );
    let body = null;
    if (open) {
      const shown = showAll.has(id) ? visible : visible.slice(0, TASK_SHOWN);
      const hidden = visible.length - TASK_SHOWN;
      body = el(
        "div",
        { class: "task-body" },
        columns(metricKey),
        ...shown.map((run) => runRow(run, metricKey, entry, keys)),
        hidden > 0
          ? el(
              "div",
              { class: "task-more" },
              button(
                showAll.has(id) ? `Show latest ${TASK_SHOWN} only` : `Show ${hidden} more`,
                () => {
                  showAll.has(id) ? showAll.delete(id) : showAll.add(id);
                  draw();
                },
                "ghost",
                { "data-focus": `more:${id}` },
              ),
            )
          : null,
      );
    }
    return el(
      "section",
      {
        class: "task-group",
        "data-task": task,
        "aria-label": `Task ${task || "no task"}`,
      },
      head,
      body,
    );
  }
  // Lineage view: a fixed dialog with the task's full graph, a compare tray
  // and an inspector for the focused run. Its selection is the table's.
  let lineageView = null;
  function leaveLineageRoute() {
    if (LINEAGE_PATH.test(location.hash.slice(1))) history.replaceState(null, "", "#/");
  }
  function openLineageView(key, task, focus = null) {
    lineageView?.close(false);
    const id = `${key}\u0000${task}`;
    const label = task || "no task";
    const trigger = `lineage:${id}`;
    let zoom = 1,
      find = "",
      bestOn = true,
      focusId = focus,
      first = true;
    const details = new Map();
    const findField = el("input", {
      type: "search",
      class: "field lv-find",
      placeholder: "Find run or param…",
      "aria-label": "Find run or param",
      oninput: () => {
        find = findField.value.trim().toLowerCase();
        render();
      },
    });
    const bestBox = el("input", {
      type: "checkbox",
      checked: true,
      onchange: () => {
        bestOn = bestBox.checked;
        render();
      },
    });
    const zoomValue = el("span", { class: "lv-zoom-value", text: "100%" });
    const setZoom = (value) => {
      zoom = Math.min(2, Math.max(0.3, Math.round(value * 100) / 100));
      render();
    };
    const source = el("span", { class: "lv-source" });
    const meta = el("span", { class: "lv-meta" });
    const canvas = el("div", { class: "lv-canvas-scroll" });
    const tray = el("div", { class: "lv-tray" });
    const inspector = el("aside", { class: "lv-inspector", "aria-label": "Selected run" });
    const legendDot = (tone, text) =>
      el("span", { class: "lv-legend-item" }, el("span", { class: `lv-dot ${tone}`, "aria-hidden": "true" }), text);
    const dialog = el(
      "section",
      {
        class: "lv-dialog",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": `Lineage of ${key ? `${key}/` : ""}${label}`,
      },
      el(
        "header",
        { class: "lv-head" },
        el(
          "div",
          { class: "lv-title" },
          eyebrow("Lineage"),
          el("div", { class: "inline" }, el("span", { class: "lv-task", text: label, title: label }), source),
        ),
        meta,
        el(
          "div",
          { class: "lv-controls" },
          findField,
          el("label", { class: "lv-best" }, bestBox, "Highlight best path"),
          el(
            "div",
            { class: "lv-zoom", role: "group", "aria-label": "Zoom" },
            button("−", () => setZoom(zoom - 0.1), "ghost", { "aria-label": "Zoom out", title: "Zoom out" }),
            zoomValue,
            button("+", () => setZoom(zoom + 0.1), "ghost", { "aria-label": "Zoom in", title: "Zoom in" }),
            button("Fit", () => {
              const size = canvas.firstElementChild?.firstElementChild;
              const width = parseFloat(size?.style.width) || 1,
                height = parseFloat(size?.style.height) || 1;
              setZoom(Math.min(1, (canvas.clientWidth - 16) / width, (canvas.clientHeight - 16) / height));
            }),
          ),
          button("✕", () => dismiss(), "secondary", { "aria-label": "Close lineage", title: "Close lineage" }),
        ),
      ),
      el(
        "div",
        { class: "lv-body" },
        el(
          "div",
          { class: "lv-main" },
          canvas,
          tray,
          el(
            "div",
            { class: "lv-legend" },
            legendDot("ok", "done"),
            legendDot("accent", "running"),
            legendDot("warn", "failed"),
            el("span", { class: "lv-legend-item" }, el("span", { class: "lv-legend-line is-best", "aria-hidden": "true" }), "best path"),
            el("span", { class: "lv-legend-item" }, el("span", { class: "lv-legend-line", "aria-hidden": "true" }), "parent → child"),
            el("span", {
              class: "lv-footnote",
              text: "Parents are inferred within a task only. An explicit parent_run_id can cross tasks.",
            }),
          ),
        ),
        inspector,
      ),
    );
    const backdrop = el("div", {
      class: "lv-backdrop",
      onclick: (event) => {
        if (event.target === backdrop) dismiss();
      },
    }, dialog);
    const keydown = (event) => {
      if (document.querySelector(".focus-overlay")) return;
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        dismiss();
      } else if (event.key === "Tab") trapTab(dialog, event);
    };
    const toggle = (runId) => {
      selected.has(runId) ? selected.delete(runId) : selected.add(runId);
      updateSelection();
      render();
    };
    function close(restore = true) {
      window.removeEventListener("keydown", keydown);
      backdrop.remove();
      document.documentElement.classList.remove("has-dialog");
      if (lineageView === view) lineageView = null;
      if (!restore) return;
      const target = [...content.querySelectorAll("[data-focus]")].find(
        (node) => node.dataset.focus === trigger,
      );
      target?.focus();
    }
    // The user closes the view: leave its route as well. An entry the list
    // button pushed is popped; any other (a link, a reload, a frame) is replaced.
    function dismiss() {
      close();
      if (!isFramed() && history.state?.lineageFromList) history.back();
      else leaveLineageRoute();
    }
    function render() {
      const taskRuns = runs
        .filter((run) => (run.project || "") === key && taskName(run) === task)
        .sort(newestFirst);
      if (!taskRuns.length) {
        // Never history.back() from a poll.
        leaveLineageRoute();
        return close();
      }
      const entry = lineage.get(key);
      zoomValue.textContent = `${Math.round(zoom * 100)}%`;
      const taskSource = taskRuns.find((run) => run.task_source)?.task_source;
      source.replaceChildren(...(task ? [chip(`task · ${taskSource || "—"}`, "task-source")] : []));
      if (!entry?.data) {
        if (!canvas.querySelector("[role=status]"))
          canvas.replaceChildren(loading("Loading lineage…"));
        return;
      }
      const active = dialog.contains(document.activeElement)
        ? document.activeElement.closest("[data-focus]")?.dataset.focus
        : null;
      const metricKey = primaryMetric(taskRuns);
      const short = metricShort(metricKey);
      const keys = variedKeys(runs.filter((run) => (run.project || "") === key));
      const tree = taskTree(taskRuns, (runId) => entry.byId.get(runId)?.parent_run_id, metricKey);
      const best = bestRun(taskRuns, metricKey);
      const path = [];
      for (let item = best && tree.items.get(best.run_id); item; item = item.parent)
        path.unshift(item.run.run_id);
      const onPath = new Set(bestOn ? path : []);
      if (!tree.items.has(focusId)) focusId = (best || tree.order[0].run).run_id;
      const running = taskRuns.filter((run) => run.status === "running").length;
      const failed = taskRuns.filter((run) => run.status === "crashed").length;
      meta.textContent = [
        `${taskRuns.length} run${taskRuns.length === 1 ? "" : "s"}`,
        `${tree.depth} generation${tree.depth === 1 ? "" : "s"}`,
        `${tree.lanes} branch${tree.lanes === 1 ? "" : "es"}`,
        running ? `${running} running` : null,
        failed ? `${failed} failed` : null,
        best ? `best ${best.name || best.run_id} (${short} ${fmt(best.summary[metricKey])})` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      // Find matches names, ids, tags and filter expressions, plus param names.
      const matches = (run) =>
        !find ||
        runMatches(run, find) ||
        Object.keys(run.config || {}).some((name) => name.toLowerCase().includes(find));
      const x = (item) => LV_PAD + item.depth * LV_COL;
      const y = (item) => LV_TOP + item.lane * LV_ROW;
      const width = LV_PAD * 2 + Math.max(tree.depth - 1, 0) * LV_COL + LV_W;
      const height = LV_TOP + Math.max(tree.lanes - 1, 0) * LV_ROW + LV_H + LV_PAD;
      const parts = [];
      for (let depth = 0; depth < tree.depth; depth++)
        parts.push(el("span", {
          class: "lv-gen",
          style: `left:${LV_PAD + depth * LV_COL}px`,
          text: depth ? `gen ${depth}` : "root",
        }));
      // Elbow connectors: out of the parent's right edge, down the gutter,
      // into the child's left edge with an arrowhead.
      for (const item of tree.order) {
        if (!item.parent) continue;
        const hot = onPath.has(item.run.run_id) && onPath.has(item.parent.run.run_id);
        const dim = find && !(matches(item.run) && matches(item.parent.run));
        const tone = `lv-edge${hot ? " is-best" : ""}${dim ? " is-dim" : ""}`;
        const px = x(item.parent) + LV_W,
          py = y(item.parent) + LV_H / 2,
          cx = x(item),
          cy = y(item) + LV_H / 2,
          mx = px + (LV_COL - LV_W) / 2;
        const segment = (left, top, w, h) =>
          parts.push(el("span", { class: tone, style: `left:${left}px;top:${top}px;width:${w}px;height:${h}px` }));
        const thick = hot ? 2 : 1;
        segment(px, py, mx - px, thick);
        if (cy !== py) segment(mx, Math.min(py, cy), thick, Math.abs(cy - py) + thick);
        segment(mx, cy, cx - mx, thick);
        parts.push(el("span", { class: `${tone} lv-arrow`, style: `left:${cx - 5}px;top:${cy - 4 + thick / 2}px` }));
      }
      for (const item of tree.order) {
        const run = item.run;
        const runId = run.run_id;
        const name = run.name || runId;
        const facts = parentFacts(run, metricKey, entry, keys);
        const [badge, badgeTone] = lineageBadge(run, best?.run_id === runId);
        const ticked = selected.has(runId);
        const classes = [
          "lv-node",
          run.status === "crashed" || run.status === "stale" ? "is-failed" : "",
          run.status === "running" ? "is-running" : "",
          onPath.has(runId) ? "is-best-path" : "",
          ticked ? "is-ticked" : "",
          runId === focusId ? "is-focused" : "",
          matches(run) ? "" : "is-dim",
        ].filter(Boolean).join(" ");
        parts.push(el(
          "div",
          { class: classes, "data-run-id": runId, style: `left:${x(item)}px;top:${y(item)}px` },
          el(
            "button",
            {
              type: "button",
              class: "lv-box",
              "aria-pressed": String(runId === focusId),
              "aria-label": `${name}, ${statusText(run.status, run)}, ${short} ${fmt(run.summary?.[metricKey])}`,
              "data-focus": `lv-node:${runId}`,
              onclick: () => {
                focusId = runId;
                render();
              },
              ondblclick: () => {
                location.hash = routeRun(runId);
              },
            },
            el(
              "span",
              { class: "lv-box-top" },
              el("span", { class: `lv-dot ${STATUS_TONE[run.status] || ""}`, "aria-hidden": "true" }),
              el("span", { class: "lv-name", text: name, title: name }),
              chip(badge, `lv-badge ${badgeTone}`),
            ),
            el("span", {
              class: `lv-change${item.parent ? "" : " is-root"}`,
              text: item.parent ? facts.changed : "root run",
              title: item.parent ? facts.changed : "root run",
            }),
            el(
              "span",
              { class: "lv-box-metric" },
              el("span", { class: "lv-metric-key", text: short }),
              el("span", { class: "lv-metric-value", text: fmt(run.summary?.[metricKey]) }),
              item.parent ? el("span", { class: `lv-delta ${facts.tone}`, text: facts.delta }) : null,
              el("span", { class: "lv-foot", text: `${stepText(run.last_step)} steps · ${duration(run)}` }),
            ),
          ),
          el("input", {
            type: "checkbox",
            class: "lv-tick",
            checked: ticked,
            "aria-label": `Select ${name} for comparison`,
            "data-focus": `lv-tick:${runId}`,
            onchange: () => toggle(runId),
          }),
        ));
      }
      const top = canvas.scrollTop,
        left = canvas.scrollLeft;
      canvas.replaceChildren(
        el(
          "div",
          { class: "lv-sizer", style: `width:${width * zoom}px;height:${height * zoom}px` },
          el("div", { class: "lv-canvas", style: `width:${width}px;height:${height}px;transform:scale(${zoom})` }, ...parts),
        ),
      );
      canvas.scrollTop = top;
      canvas.scrollLeft = left;
      drawTray(taskRuns, tree, path);
      drawInspector(tree, entry, metricKey, keys);
      const target = active &&
        [...dialog.querySelectorAll("[data-focus]")].find((node) => node.dataset.focus === active);
      if (first) {
        first = false;
        const box = canvas.querySelector(`.lv-node.is-focused .lv-box`);
        box?.focus({ preventScroll: true });
        box?.scrollIntoView({ block: "nearest", inline: "nearest" });
      } else if (active && !dialog.contains(document.activeElement)) target?.focus({ preventScroll: true });
    }
    // Ticks are scoped to this task but live in the page-wide selection.
    function setTaskSelection(taskRuns, ids) {
      for (const run of taskRuns) selected.delete(run.run_id);
      for (const runId of ids) selected.add(runId);
      updateSelection();
      render();
    }
    function drawTray(taskRuns, tree, path) {
      const ticked = tree.order.map((item) => item.run).filter((run) => selected.has(run.run_id));
      const focused = tree.items.get(focusId);
      const family = [
        focused.run.run_id,
        ...(focused.parent ? [focused.parent.run.run_id] : []),
        ...focused.kids.map((kid) => kid.run.run_id),
      ];
      const query = new URLSearchParams({ selection: "1" });
      for (const run of ticked) query.append("runs", run.run_id);
      tray.classList.toggle("is-ready", ticked.length >= 2);
      tray.replaceChildren(
        el("span", {
          class: ticked.length >= 2 ? "lv-tray-count" : "lv-tray-hint",
          text: ticked.length >= 2
            ? `${ticked.length} selected in ${label}`
            : "Tick two or more runs in this task to compare them.",
        }),
        el(
          "div",
          { class: "lv-tray-chips" },
          ...ticked.map((run) =>
            el(
              "button",
              {
                type: "button",
                class: "lv-chip",
                "aria-label": `Remove ${run.name || run.run_id} from comparison`,
                "data-focus": `lv-chip:${run.run_id}`,
                onclick: () => toggle(run.run_id),
              },
              el("span", { class: "lv-chip-name", text: run.name || run.run_id }),
              el("span", { "aria-hidden": "true", text: "✕" }),
            ),
          ),
        ),
        el(
          "div",
          { class: "lv-tray-actions" },
          el("span", { class: "lv-tray-label", text: "Quick select" }),
          button("Best path", () => setTaskSelection(taskRuns, path), "secondary", {
            disabled: !path.length,
            "data-focus": "lv-pick-path",
          }),
          button(
            `${focused.run.name || focused.run.run_id} + parent & children`,
            () => setTaskSelection(taskRuns, family),
            "secondary",
            { class: "btn btn-secondary btn-sm lv-family", "data-focus": "lv-pick-family" },
          ),
          button("Clear", () => setTaskSelection(taskRuns, []), "ghost", { "data-focus": "lv-clear" }),
          ticked.length >= 2
            ? el("a", {
                class: "btn btn-primary btn-sm",
                href: `#/compare?${query}`,
                text: `Compare ${ticked.length} runs`,
                "data-focus": "lv-compare-tray",
              })
            : null,
        ),
      );
    }
    function drawInspector(tree, entry, metricKey, keys) {
      const item = tree.items.get(focusId);
      const run = item.run;
      const runId = run.run_id;
      const node = entry.byId.get(runId) || {};
      const parent = runs.find((other) => other.run_id === node.parent_run_id) || null;
      let root = item;
      while (root.parent) root = root.parent;
      const facts = parentFacts(run, metricKey, entry, keys);
      const value = run.summary?.[metricKey],
        base = root.run.summary?.[metricKey];
      const vsRoot = root !== item && isNumber(value) && isNumber(base) ? value - base : null;
      const short = metricShort(metricKey);
      const warning = runWarning(run);
      const diff = parent
        ? changedKeys(run, parent).map((name) => [name, fmt(parent.config?.[name]), fmt(run.config?.[name])])
        : Object.keys(run.config || {})
            .filter((name) => !IDENTITY_KEYS.has(name))
            .sort()
            .map((name) => [name, "—", fmt(run.config[name])]);
      // A code diff needs a snapshot (tree) on both runs. When the server has
      // no tree for the run, or for its parent, there is nothing to compare.
      const parentNode = parent ? entry.byId.get(parent.run_id) : null;
      const noSnapshot = !node.tree;
      const parentNoSnapshot = Boolean(parentNode) && !parentNode.tree;
      // Changed files come from the per-run lineage diff, fetched once.
      if (
        parent &&
        !noSnapshot &&
        !parentNoSnapshot &&
        !node.same_tree_as_parent &&
        !details.has(runId)
      ) {
        details.set(runId, null);
        get(`${apiRun(runId)}/lineage`)
          .then((detail) => {
            details.set(runId, detail);
            if (lineageView === view && focusId === runId) render();
          })
          .catch(() => details.set(runId, { error: true }));
      }
      const detail = details.get(runId);
      const files = Array.isArray(detail?.files) && detail.files.length ? detail.files : null;
      const lineageError =
        serverMode && typeof detail?.error === "string" && detail.error
          ? detail.error
          : null;
      const code = noSnapshot
        ? "no snapshot"
        : !parent
          ? "baseline snapshot"
          : parentNoSnapshot
            ? "parent has no snapshot"
            : node.same_tree_as_parent
              ? "code unchanged"
              : lineageError
                ? lineageError
                : detail && !detail.error && detail.parent_run_id && !detail.parent_commit
                  ? "parent code not available"
                  : files
                    ? `${files.length} file${files.length === 1 ? "" : "s"} changed${files[0] ? ` · ${files[0].path}` : ""}`
                    : "code changed";
      const stat = (name, text, tone = "") =>
        el("div", {}, el("dt", { text: name }), el("dd", { class: tone, text }));
      inspector.replaceChildren(
        el(
          "div",
          { class: "lv-insp-head" },
          el(
            "div",
            { class: "inline" },
            el("span", { class: `lv-dot ${STATUS_TONE[run.status] || ""}`, "aria-hidden": "true" }),
            el("span", { class: "lv-insp-name", text: run.name || runId, title: run.name || runId }),
            statusChip(run.status, run),
          ),
          // "· gen N" stays together so the line never leaves "gen" and the number apart.
          el(
            "span",
            { class: "lv-insp-sub" },
            `run ${shortRunId(runId)} · ${parent ? `child of ${parent.name || parent.run_id}` : `root of ${label}`} `,
            el("span", { class: "nowrap", text: `· gen ${item.depth}` }),
          ),
          el(
            "label",
            { class: "lv-include" },
            el("input", {
              type: "checkbox",
              checked: selected.has(runId),
              "data-focus": "lv-include",
              onchange: () => toggle(runId),
            }),
            "Include in comparison",
          ),
          el(
            "div",
            { class: "inline lv-insp-actions" },
            el("a", {
              class: "btn btn-primary btn-sm",
              href: routeRun(runId),
              text: "Open run",
              "data-focus": "lv-open",
            }),
            parent
              ? el("a", {
                  class: "btn btn-secondary btn-sm",
                  href: `#/compare?${new URLSearchParams([["runs", parent.run_id], ["runs", runId]])}`,
                  text: "Compare with parent",
                  "data-focus": "lv-compare",
                })
              : null,
          ),
        ),
        el(
          "div",
          { class: "lv-insp-section" },
          el(
            "dl",
            { class: "lv-stats" },
            stat(short, fmt(value)),
            stat("Δ vs parent", parent ? facts.delta : "—", facts.tone),
            stat("Δ vs root", vsRoot == null ? "—" : formatDelta(vsRoot), deltaTone(vsRoot, metricKey)),
          ),
          warning ? el("p", { class: "callout callout-warn", role: "note", text: warning }) : null,
        ),
        el(
          "div",
          { class: "lv-insp-section" },
          eyebrow(parent ? "Config diff vs parent" : "Root config"),
          diff.length
            ? el(
                "div",
                { class: "lv-diff" },
                el("span", { text: "param" }),
                el("span", { text: parent ? parent.name || parent.run_id : "—", title: parent?.name || "" }),
                el("span", { text: "this run" }),
                ...diff.flatMap(([name, from, to]) => [
                  el("span", { class: "lv-diff-key", text: name, title: name }),
                  el("span", { class: "lv-diff-from", text: from, title: from }),
                  el("span", { class: "lv-diff-to", text: to, title: to }),
                ]),
              )
            : el("p", { class: "muted", text: parent ? "No param changes." : "No params logged." }),
        ),
        el(
          "div",
          { class: "lv-insp-section" },
          kv({
            snapshot: node.commit ? String(node.commit).slice(0, 7) : "—",
            code,
            "last step": stepText(run.last_step),
            "wall time": duration(run),
          }),
        ),
        el(
          "div",
          { class: "lv-insp-section" },
          eyebrow(item.kids.length ? `Children · ${item.kids.length}` : "Children"),
          ...(item.kids.length
            ? item.kids.map((kid) =>
                el(
                  "button",
                  {
                    type: "button",
                    class: "lv-kid",
                    "data-focus": `lv-kid:${kid.run.run_id}`,
                    onclick: () => {
                      focusId = kid.run.run_id;
                      render();
                      canvas.querySelector(".lv-node.is-focused")?.scrollIntoView({ block: "nearest", inline: "nearest" });
                    },
                  },
                  el("span", { class: `lv-dot ${STATUS_TONE[kid.run.status] || ""}`, "aria-hidden": "true" }),
                  el("span", { class: "lv-kid-name", text: kid.run.name || kid.run.run_id }),
                  el("span", { class: "lv-kid-change", text: changedLine(kid.run, run, false) }),
                  el("span", { class: "lv-kid-metric", text: fmt(kid.run.summary?.[metricKey]) }),
                ),
              )
            : [el("p", { class: "muted", text: "No child runs yet." })]),
        ),
      );
    }
    const view = { key, task, render, close };
    lineageView = view;
    document.body.append(backdrop);
    document.documentElement.classList.add("has-dialog");
    window.addEventListener("keydown", keydown);
    render();
    if (!dialog.contains(document.activeElement)) findField.focus();
  }
  // Polls rebuild the groups; keyboard focus follows the control it was on.
  function focusKey() {
    const active = document.activeElement;
    return content.contains(active) ? active.closest("[data-focus]")?.dataset.focus : null;
  }
  function restoreFocus(key) {
    if (!key || content.contains(document.activeElement)) return;
    const target = [...content.querySelectorAll("[data-focus]")].find(
      (node) => node.dataset.focus === key,
    );
    try {
      target?.focus({ preventScroll: true });
    } catch {
      target?.focus();
    }
  }
  function projectCard(key, siblings, query) {
    const entry = lineage.get(key);
    const keys = variedKeys(siblings);
    const tasks = new Map();
    for (const run of siblings) {
      const task = taskName(run);
      if (!tasks.has(task)) tasks.set(task, []);
      tasks.get(task).push(run);
    }
    // Newest activity first; runs without a task close the card.
    const ordered = [...tasks].sort(([a, aRuns], [b, bRuns]) =>
      !a ? 1 : !b ? -1 : createdTime(bRuns[0]) - createdTime(aRuns[0]) || a.localeCompare(b),
    );
    const groups = [];
    for (const [task, taskRuns] of ordered) {
      const visible = sortTaskRuns(taskRuns.filter((run) => runMatches(run, query)));
      if (query && !visible.length) continue;
      groups.push(taskGroup(key, task, taskRuns, visible, entry, keys));
    }
    const ids = ordered.map(([task]) => `${key}\u0000${task}`);
    const allCollapsed = ids.every((id) => collapsed.has(id));
    const named = ordered.filter(([task]) => task).length;
    const meta = [
      named ? `${named} task${named === 1 ? "" : "s"}` : null,
      `${siblings.length} run${siblings.length === 1 ? "" : "s"}`,
    ]
      .filter(Boolean)
      .join(" · ");
    let card = [...content.children].find(
      (node) => node.classList.contains("project-card") && node.dataset.project === key,
    );
    card ||= el("section", { class: "card project-card", "data-project": key });
    card.replaceChildren(
      el(
        "header",
        { class: "project-head inline" },
        el("h2", { text: key || "No project" }),
        el("span", { class: "project-meta", text: meta }),
        !key
          ? el("span", {
              class: "project-note",
              text: "no project — pass project= or run inside a repo",
            })
          : null,
        button(
          allCollapsed ? "Expand all" : "Collapse all",
          () => {
            for (const id of ids) allCollapsed ? collapsed.delete(id) : collapsed.add(id);
            draw();
          },
          "ghost",
          { class: "btn btn-ghost btn-sm project-toggle", "data-focus": `all:${key}` },
        ),
      ),
      el(
        "div",
        { class: "task-groups" },
        ...(groups.length
          ? groups
          : [el("p", { class: "runs-empty muted", text: "No runs match this filter." })]),
      ),
    );
    return { card, matched: groups.length > 0 };
  }
  function draw() {
    const focused = focusKey();
    const groups = new Map();
    for (const run of runs) {
      const key = run.project || "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(run);
    }
    const projects = [...groups.keys()].sort((a, b) =>
      !a ? -1 : !b ? 1 : a.localeCompare(b),
    );
    if (project !== null && !groups.has(project)) project = null;
    const shown = projects.filter((key) => project === null || key === project);
    for (const key of [...lineage.keys()])
      if (!shown.includes(key)) dropLineage(key);
    for (const tab of tabs.querySelectorAll("button")) tab.remove();
    tabs.prepend(
      ...[null, ...projects].map((key) => {
        const label = key === null ? "All projects" : key || "No project";
        const tab = button(
          label,
          () => {
            project = key;
            draw();
          },
          "ghost",
          { role: "tab", "aria-selected": key === project, "aria-label": label },
        );
        tab.append(
          el("span", {
            class: "tab-count",
            "aria-hidden": "true",
            text: key === null ? runs.length : groups.get(key).length,
          }),
        );
        return tab;
      }),
    );
    const taskCount = new Set(
      runs.filter((run) => taskName(run)).map(groupKey),
    ).size;
    const running = runs.filter((run) => run.status === "running").length;
    count.textContent = [
      `${runs.length} run${runs.length === 1 ? "" : "s"}`,
      `${projects.length} project${projects.length === 1 ? "" : "s"}`,
      `${taskCount} task${taskCount === 1 ? "" : "s"}`,
      running ? `${running} running` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const query = search.value.trim().toLowerCase();
    const cards = [];
    for (const key of shown) {
      const siblings = groups.get(key).sort(newestFirst);
      ensureLineage(key, siblings);
      const { card, matched } = projectCard(key, siblings, query);
      if (matched || !query) cards.push(card);
    }
    if (!cards.length) {
      content.replaceChildren(
        el("p", {
          class: "empty",
          text: runs.length
            ? "No runs match this filter."
            : "No runs found. Start a local experiment to see it here.",
        }),
      );
    } else {
      const wanted = new Set(cards);
      for (const child of [...content.children])
        if (!wanted.has(child)) child.remove();
      let cursor = content.firstChild;
      for (const card of cards) {
        if (cursor === card) {
          cursor = cursor.nextSibling;
          continue;
        }
        content.insertBefore(card, cursor);
      }
    }
    updateSelection();
    restoreFocus(focused);
    lineageView?.render();
  }
  search.oninput = () => {
    clearTimeout(searchTimer);
    const needed = metricQueryNames();
    if (needed.some((name) => !requestedMetrics.has(name)))
      searchTimer = setTimeout(refresh, 250);
    else draw();
  };
  async function refresh() {
    const mine = ++seq;
    if (++polls % 3 === 0) loadMetricNames();
    clearTimeout(timer);
    clearTimeout(searchTimer);
    try {
      let names = metricQueryNames();
      let result;
      try {
        result = await get(api(`/runs${runsMetricsQuery(names)}`));
      } catch (error) {
        if (epoch !== version || mine !== seq) return;
        const fallback = names.filter((name) => name === pickedMetric);
        if (
          !String(error.message).startsWith("422:") ||
          fallback.length === names.length
        )
          throw error;
        for (const name of names) {
          if (name !== pickedMetric) rejectedMetrics.add(name);
        }
        names = fallback;
        result = await get(api(`/runs${runsMetricsQuery(names)}`));
      }
      if (epoch !== version || mine !== seq) return;
      requestedMetrics.clear();
      for (const name of names) requestedMetrics.add(name);
      runs = result;
      runsLoaded = true;
      for (const id of selected)
        if (!runs.some((run) => run.run_id === id)) selected.delete(id);
      draw();
      if (pendingLineage) {
        // Only on success, so a failed first load still opens it on a later poll.
        const target = pendingLineage;
        pendingLineage = null;
        openLineage(target.id, target.raw);
      }
      const live = runs.some((run) => run.status === "running");
      setPollStatus(
        status,
        live ? "Live · refreshes every 5 s" : `${runs.length} runs`,
      );
      if (live) timer = setTimeout(refresh, 5000);
      if (recheckMetrics) {
        recheckMetrics = false;
        if (metricQueryNames().some((name) => !requestedMetrics.has(name))) refresh();
      }
    } catch (error) {
      if (epoch !== version || mine !== seq) return;
      showError(content, error);
      timer = setTimeout(refresh, 5000);
    }
  }
  function showLineageNotice(text) {
    lineageNotice.textContent = text;
    lineageNotice.hidden = false;
  }
  function clearLineageNotice() {
    lineageNotice.hidden = true;
    lineageNotice.textContent = "";
  }
  // Opens the lineage view of a run's task in place. `id` is the decoded run id:
  // "" is no id (just the list), null a malformed one; `raw` is the hash text.
  function openLineage(id, raw = id) {
    clearLineageNotice();
    pendingLineage = null;
    if (id === "") {
      lineageView?.close(false);
      return;
    }
    if (!runsLoaded) {
      // The first list is still loading; refresh() opens it once it arrives.
      pendingLineage = { id, raw };
      return;
    }
    const run = id === null ? null : runs.find((item) => item.run_id === id);
    if (!run) {
      lineageView?.close(false);
      showLineageNotice(`No run with id "${id ?? raw}" was found.`);
      return;
    }
    const key = run.project || "";
    // The view needs its project's lineage, which only shown projects fetch.
    if (project !== null && project !== key) {
      project = key;
      draw();
    }
    openLineageView(key, taskName(run), id);
  }
  function closeLineage() {
    clearLineageNotice();
    pendingLineage = null;
    lineageView?.close();
  }
  cleanup = () => {
    clearTimeout(timer);
    clearTimeout(searchTimer);
    lineageView?.close(false);
    for (const key of [...lineage.keys()]) dropLineage(key);
    if (homeView?.content === content) homeView = null;
  };
  homeView = { content, openLineage, closeLineage };
  await sessionReady;
  if (epoch !== version) return;
  fillMetricSelect();
  await Promise.all([loadMetricNames(), refresh()]);
}

async function loadMetrics(run, signal) {
  const keys = run.keys || [];
  const chunks = [];
  for (let i = 0; i < keys.length; i += 200)
    chunks.push(keys.slice(i, i + 200));
  if (!chunks.length) chunks.push([]);
  const results = await Promise.all(
    chunks.map((chunk) => {
      const query = new URLSearchParams({ max_points: "1000" });
      chunk.forEach((key) => query.append("key", key));
      return get(`${apiRun(run.run_id)}/scalars?${query}`, signal);
    }),
  );
  const metrics = Object.create(null);
  for (const result of results)
    for (const [key, series] of Object.entries(result.series || {})) {
      metrics[key] = (series.points || [])
        .map((point) => ({
          step:
            series.mode === "overview" ? (point[0] + point[1]) / 2 : point[0],
          value: series.mode === "overview" ? point[4] : point[1],
        }))
        .filter((point) => isNumber(point.step))
        .map((point) => ({
          ...point,
          value: isNumber(point.value) ? point.value : null,
        }))
        .sort((a, b) => a.step - b.step);
    }
  return { metrics, truncated: results.some((result) => result.truncated) };
}
// Metric key filter: plain text matches anywhere; "*" is a wildcard
// ("val/*", "*loss").
function keyFilter(text) {
  const query = text.trim().toLowerCase();
  if (!query.includes("*")) return (key) => key.toLowerCase().includes(query);
  const pattern = new RegExp(
    `^${query.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`,
  );
  return (key) => pattern.test(key.toLowerCase());
}
// Direction words for chart headers; keys that are neither stay unlabelled.
const metricDirection = (key) =>
  lowerBetter(key)
    ? "lower is better"
    : /acc|f1|auc|precision|recall|score|reward|iou|bleu/i.test(key)
      ? "higher is better"
      : "";
const EPOCH_KEY = /(^|\/)epoch$/i;
// x-axis mappers built from logged data only: an epoch series, or the
// (step, seconds) flush records in _time.bin. null when the run has neither.
function axisMapper(axis, runMetrics, records) {
  if (axis === "epoch") {
    const key = Object.keys(runMetrics || {}).find((name) => EPOCH_KEY.test(name));
    const samples = (runMetrics?.[key] || []).filter((point) => isNumber(point.value));
    if (!samples.length) return null;
    return (step) => {
      let value = samples[0].value;
      for (const sample of samples) {
        if (sample.step > step) break;
        value = sample.value;
      }
      return value;
    };
  }
  if (axis === "wall time") {
    if (!Array.isArray(records) || records.length < 2) return null;
    const points = [...records].sort((a, b) => a[0] - b[0]);
    if (points[0][0] > 0) points.unshift([0, 0]);
    // Steps between two flushes are placed linearly between their times.
    return (step) => {
      if (step >= points.at(-1)[0]) return points.at(-1)[1];
      for (let i = 1; i < points.length; i++)
        if (step <= points[i][0]) {
          const [s0, t0] = points[i - 1],
            [s1, t1] = points[i];
          return s1 === s0 ? t1 : t0 + ((step - s0) / (s1 - s0)) * (t1 - t0);
        }
      return points[0][1];
    };
  }
  return (step) => step;
}
function metricsPanel(initialRuns, compare, signal, { onMetrics, workspace: place = {} } = {}) {
  const node = el("div", { class: "metrics-panel stack" });
  let runs = initialRuns,
    metrics = Object.create(null),
    charts = new Map(),
    disposed = false;
  // A single run plots in --s1. In a comparison the first run is the
  // reference (dashed --s5); the others take --s1…--s4 in order.
  const colors = Object.fromEntries(
    runs.map((run, index) => [
      run.run_id,
      !compare ? "var(--s1)" : index === 0 ? "var(--s5)" : `var(--s${((index - 1) % 4) + 1})`,
    ]),
  );
  const reference = compare ? runs[0]?.run_id : null;
  let xAxis = "step";
  const timeIndex = new Map();
  const axisSelect = el(
    "select",
    { class: "field axis-select", "aria-label": "x-axis" },
    ...["step", "epoch", "wall time"].map((value) =>
      el("option", { value, text: value }),
    ),
  );
  const axisReasons = {
    epoch: "No epoch series logged (e.g. epoch or auto/epoch)",
    "wall time": "Needs at least two scalar flush times",
  };
  function refreshAxes() {
    for (const option of axisSelect.options) {
      if (option.value === "step") continue;
      const usable = runs.some((run) =>
        axisMapper(option.value, metrics[run.run_id], timeIndex.get(run.run_id)),
      );
      option.disabled = !usable;
      option.title = usable ? "" : axisReasons[option.value];
    }
    if (axisSelect.selectedOptions[0]?.disabled) {
      axisSelect.value = xAxis = "step";
    }
  }
  // Points re-keyed onto the chosen x-axis; "at" keeps the logged step.
  let viewCache = null;
  function view() {
    if (xAxis === "step") return metrics;
    if (viewCache?.axis === xAxis && viewCache.metrics === metrics && viewCache.times === timeIndex.size)
      return viewCache.view;
    const mapped = Object.create(null);
    for (const run of runs) {
      const map = axisMapper(xAxis, metrics[run.run_id], timeIndex.get(run.run_id));
      mapped[run.run_id] = Object.create(null);
      if (!map) continue;
      for (const [key, points] of Object.entries(metrics[run.run_id] || {}))
        mapped[run.run_id][key] = points.map((point) => ({
          step: map(point.step),
          value: point.value,
          at: point.step,
        }));
    }
    viewCache = { axis: xAxis, metrics, times: timeIndex.size, view: mapped };
    return mapped;
  }
  const chartRuns = () => runs.map((run) => ({ ...run, id: run.run_id }));
  const slider = el("input", {
    type: "range",
    min: 0,
    max: 0.99,
    step: 0.01,
    value: 0.6,
    "aria-label": "EMA smoothing",
  });
  const smoothValue = el("span", { class: "mono", text: "0.60" });
  const outliers = el("input", {
    type: "checkbox",
    checked: true,
    "aria-label": "Clip outliers on y-axis",
  });
  const filter = el("input", {
    class: "field",
    type: "search",
    placeholder: "Filter metric keys — val/*",
    "aria-label": "Filter metric keys",
  });
  const count = el("span", { class: "muted" }),
    content = el("div", { class: "stack" }),
    note = el("div", { class: "muted" }),
    failure = el("div", { role: "alert" });
  // Joined error text from the last paint. update() runs on every poll.
  let failureText = "";
  node.append(
    el(
      "div",
      { class: "card toolbar" },
      el("label", {}, eyebrow("EMA smoothing"), slider, smoothValue),
      el("label", {}, outliers, "Clip outliers on y-axis"),
      el("label", {}, el("span", { class: "eyebrow", text: "x-axis" }), axisSelect),
      filter,
      count,
    ),
  );
  if (runs.length > 1)
    node.append(
      el(
        "div",
        { class: "legend" },
        ...runs.map((run) =>
          el(
            "span",
            { class: `inline run-label${run.run_id === reference ? " is-reference" : ""}` },
            dot(colors[run.run_id]),
            run.name || run.run_id,
          ),
        ),
      ),
    );
  node.append(failure, content, note);
  const options = (key) => ({
    runs: chartRuns(),
    metrics: view(),
    activeMetric: key,
    smoothing: Number(slider.value),
    ignoreOutliers: outliers.checked,
    colors,
    xLabel: xAxis === "wall time" ? "wall time (s)" : xAxis,
    ghostRaw: !compare,
    dashed: reference ? [reference] : [],
  });
  const metricCache = new Map();
  // Metrics workspace: every scalar chart in one full-window view, with the
  // other runs of the task to overlay. Smoothing and outlier scaling are this
  // panel's own controls, so both views always agree.
  let workspace = null;
  function openWorkspace(focusKey = null) {
    workspace?.close(false);
    const trigger = document.activeElement;
    const primary = runs[0]?.run_id;
    const parentId = place.parent?.() || null;
    const state = {
      filter: "",
      columns: 2,
      axis: "step",
      sort: "default",
      runFilter: "",
      collapsed: new Set(),
      wide: new Set(focusKey ? [focusKey] : []),
      log: new Set(),
    };
    let candidates = runs.slice(),
      version = 0,
      closed = false,
      wsCharts = [];
    const checked = new Set(runs.map((run) => run.run_id));
    const loaded = new Map();
    const times = new Map();
    const smoothedCache = new Map();
    // This run --s1, its parent --s2, the rest --s3… in list order; a
    // comparison keeps the panel's reference colours.
    const colorOf = (run) => {
      if (compare) return colors[run.run_id] || colorForId(run.run_id);
      const index = candidates.findIndex((other) => other.run_id === run.run_id);
      return `var(--s${(Math.max(index, 0) % 5) + 1})`;
    };
    const hasScalars = (run) =>
      run.last_step != null || (run.keys || []).length > 0 || Boolean(metrics[run.run_id]);
    const shown = () =>
      candidates.filter((run) => checked.has(run.run_id) && loaded.has(run.run_id));
    const relative = (run) =>
      axisMapper("wall time", loaded.get(run.run_id), times.get(run.run_id));
    const started = (run) => Date.parse(run.created_at) / 1000;
    const usable = (axis) =>
      axis === "step" ||
      shown().some((run) => relative(run) && (axis === "relative" || Number.isFinite(started(run))));
    // Seconds as "42 s", "3m 5s", "1.2 h"; wall clock as local time.
    const seconds = (value) =>
      !isNumber(value)
        ? "—"
        : value < 60
          ? `${formatNumber(Math.round(value * 10) / 10)} s`
          : value < 3600
            ? `${Math.floor(value / 60)}m ${Math.floor(value % 60)}s`
            : `${formatNumber(value / 3600)} h`;
    const clock = (value) => new Date(value * 1000).toLocaleTimeString();
    let viewCache = null;
    function view() {
      if (viewCache?.version === version && viewCache.axis === state.axis) return viewCache.view;
      const mapped = Object.create(null);
      for (const run of shown()) {
        const data = loaded.get(run.run_id) || {};
        const rel = relative(run);
        const map =
          state.axis === "step"
            ? null
            : state.axis === "relative"
              ? rel
              : rel && Number.isFinite(started(run))
                ? (step) => started(run) + rel(step)
                : null;
        mapped[run.run_id] = Object.create(null);
        if (state.axis !== "step" && !map) continue;
        for (const [key, points] of Object.entries(data))
          mapped[run.run_id][key] = map
            ? points.map((point) => ({ step: map(point.step), value: point.value, at: point.step }))
            : points;
      }
      viewCache = { version, axis: state.axis, view: mapped };
      return mapped;
    }
    function smoothedValues(run, key) {
      const raw = loaded.get(run.run_id)?.[key] || [];
      const id = `${run.run_id}\u0000${key}`;
      const cached = smoothedCache.get(id);
      if (cached?.raw === raw && cached.weight === slider.value) return cached.values;
      const values = emaSmooth(raw.map((point) => point.value), Number(slider.value));
      smoothedCache.set(id, { raw, weight: slider.value, values });
      return values;
    }
    // Epoch boundaries: where the first shown run's epoch series steps up.
    function epochLines() {
      const run = shown()[0];
      if (!run) return [];
      const data = loaded.get(run.run_id) || {};
      const key = Object.keys(data).find((name) => EPOCH_KEY.test(name));
      const points = view()[run.run_id]?.[key] || [];
      const lines = [];
      for (let i = 1; i < points.length; i++)
        if (points[i].value !== points[i - 1].value) lines.push(points[i].step);
      return lines;
    }
    const chartOptions = (key) => ({
      runs: shown().map((run) => ({ ...run, id: run.run_id })),
      metrics: view(),
      activeMetric: key,
      smoothing: Number(slider.value),
      ignoreOutliers: outliers.checked,
      colors: Object.fromEntries(shown().map((run) => [run.run_id, colorOf(run)])),
      xLabel: state.axis === "step" ? "step" : state.axis === "relative" ? "relative time" : "wall time",
      xFormat: state.axis === "relative" ? seconds : state.axis === "wall" ? clock : null,
      rawAlpha: 0.3,
      log: state.log.has(key),
      epochs: epochLines(),
      snap: true,
      dashed: compare && reference ? [reference] : [],
    });
    const filterField = el("input", {
      type: "search",
      class: "field ws-filter",
      placeholder: "Filter tags — e.g. loss, val/",
      "aria-label": "Filter tags",
      oninput: () => {
        state.filter = filterField.value;
        drawMain();
      },
    });
    const columnButtons = [1, 2, 3].map((n) =>
      button(String(n), () => {
        state.columns = n;
        drawMain();
      }, "ghost", { "aria-label": `${n} column${n === 1 ? "" : "s"}`, title: `${n} column${n === 1 ? "" : "s"}` }),
    );
    const summary = el("span", { class: "ws-meta" });
    const smoothValueWs = el("span", { class: "mono", text: Number(slider.value).toFixed(2) });
    const smoothing = el("input", {
      type: "range",
      min: 0,
      max: 0.99,
      step: 0.01,
      value: slider.value,
      "aria-label": "Smoothing",
      oninput: () => {
        slider.value = smoothing.value;
        smoothValueWs.textContent = Number(smoothing.value).toFixed(2);
        slider.oninput();
      },
    });
    const outliersWs = el("input", {
      type: "checkbox",
      checked: outliers.checked,
      onchange: () => {
        outliers.checked = outliersWs.checked;
        outliers.onchange();
      },
    });
    const axisButtons = [["step", "Step"], ["relative", "Relative"], ["wall", "Wall"]].map(([axis, label]) =>
      button(label, () => {
        state.axis = axis;
        drawMain();
      }, "ghost", { "data-axis": axis }),
    );
    const sortSelect = el(
      "select",
      { class: "field", onchange: () => (state.sort = sortSelect.value) },
      el("option", { value: "default", text: "default (run order)" }),
      el("option", { value: "descending", text: "descending value" }),
      el("option", { value: "nearest", text: "nearest to cursor" }),
    );
    const runFilter = el("input", {
      type: "search",
      class: "field",
      placeholder: "Filter runs (regex)",
      "aria-label": "Filter runs",
      oninput: () => {
        state.runFilter = runFilter.value;
        drawRuns();
      },
    });
    const runList = el("div", { class: "ws-runs" });
    const main = el("div", { class: "ws-main" });
    const crumbs = place.crumbs?.() || (compare ? ["compare"] : [runs[0]?.name || primary || "run"]);
    const host = el(
      "section",
      {
        class: "ws",
        role: "dialog",
        "aria-modal": "true",
        "aria-label": `Metrics workspace for ${crumbs.at(-1)}`,
      },
      el(
        "header",
        { class: "ws-head" },
        el("span", { class: "ws-crumbs", text: `agenticml / ${crumbs.join(" / ")} /`, title: crumbs.join(" / ") }),
        el("h2", { class: "ws-title", text: "Metrics" }),
        summary,
        el(
          "div",
          { class: "ws-controls" },
          filterField,
          el("div", { class: "ws-segment", role: "group", "aria-label": "Columns" },
            el("span", { class: "ws-segment-label", text: "Columns" }), ...columnButtons),
          button("Close ✕", () => close(), "ghost", { "aria-label": "Close metrics workspace" }),
        ),
      ),
      el(
        "div",
        { class: "ws-body" },
        el(
          "aside",
          { class: "ws-side", "aria-label": "Metrics settings" },
          el(
            "div",
            { class: "ws-side-group" },
            eyebrow("Settings"),
            el("label", { class: "ws-field" },
              el("span", { class: "ws-field-row" }, "Smoothing", smoothValueWs), smoothing),
            el("label", { class: "ws-check" }, outliersWs, "Ignore outliers in chart scaling"),
            el("div", { class: "ws-field" },
              el("span", { text: "Horizontal axis" }),
              el("div", { class: "ws-segment", role: "group", "aria-label": "Horizontal axis" }, ...axisButtons)),
            el("label", { class: "ws-field" }, "Tooltip sorting", sortSelect),
          ),
          el(
            "div",
            { class: "ws-side-group" },
            el("div", { class: "inline" }, eyebrow("Runs"),
              el("span", { class: "ws-runs-scope", text: compare ? "this comparison" : place.scope?.() || "" })),
            runFilter,
            runList,
          ),
        ),
        main,
      ),
    );
    function drawRuns() {
      let pattern = null;
      try {
        pattern = new RegExp(state.runFilter, "i");
      } catch {}
      const matches = (run) => {
        const name = run.name || run.run_id;
        return !state.runFilter || (pattern
          ? pattern.test(name)
          : name.toLowerCase().includes(state.runFilter.toLowerCase()));
      };
      const listed = candidates.filter(matches);
      runList.replaceChildren(
        ...(listed.length
          ? listed.map((run) => {
              const name = run.name || run.run_id;
              const has = hasScalars(run);
              const role = run.run_id === primary && !compare
                ? "this run"
                : run.run_id === parentId
                  ? "parent"
                  : `run ${shortRunId(run.run_id)}`;
              return el(
                "label",
                { class: `ws-run${has ? "" : " is-disabled"}`, "data-run-id": run.run_id },
                el("input", {
                  type: "checkbox",
                  checked: has && checked.has(run.run_id),
                  disabled: !has,
                  "aria-label": `Show ${name}`,
                  onchange: (event) => toggleRun(run, event.target.checked),
                }),
                el("span", { class: "ws-swatch", style: `background:${colorOf(run)}`, "aria-hidden": "true" }),
                el(
                  "span",
                  { class: "ws-run-text" },
                  el("span", { class: "ws-run-name", text: name, title: name }),
                  el("span", {
                    class: "ws-run-meta",
                    text: has ? `${role} · ${stepText(run.last_step)} steps` : `${role} · no scalars`,
                  }),
                ),
              );
            })
          : [el("p", { class: "muted", text: "No runs match." })]),
      );
    }
    async function toggleRun(run, on) {
      if (on) checked.add(run.run_id);
      else checked.delete(run.run_id);
      if (on) await load([run]);
      if (closed) return;
      version++;
      drawMain();
    }
    // The panel's own runs reuse its series; other runs load on first tick.
    async function load(list) {
      await Promise.all(list.map(async (run) => {
        if (metrics[run.run_id]) {
          loaded.set(run.run_id, metrics[run.run_id]);
          times.set(run.run_id, timeIndex.get(run.run_id));
          return;
        }
        if (loaded.has(run.run_id)) return;
        try {
          const [result, time] = await Promise.all([
            loadMetrics(run, signal),
            get(`${apiRun(run.run_id)}/time`, signal).catch(() => []),
          ]);
          loaded.set(run.run_id, result.metrics);
          times.set(run.run_id, Array.isArray(time) ? time : []);
        } catch (error) {
          if (error.name !== "AbortError") checked.delete(run.run_id);
        }
      }));
    }
    function tagMatcher() {
      const text = state.filter.trim();
      if (!text) return () => true;
      try {
        const pattern = new RegExp(text, "i");
        return (key) => pattern.test(key);
      } catch {
        return (key) => key.toLowerCase().includes(text.toLowerCase());
      }
    }
    function showTip(card, key, x, info) {
      const tip = card.querySelector(".ws-tip");
      if (x == null) {
        tip.hidden = true;
        return;
      }
      const rows = shown().flatMap((run, order) => {
        const points = view()[run.run_id]?.[key] || [];
        if (!points.length) return [];
        let i = 0;
        points.forEach((point, index) => {
          if (Math.abs(point.step - x) < Math.abs(points[i].step - x)) i = index;
        });
        const step = points[i].at ?? points[i].step;
        return [{
          run,
          order,
          smoothed: smoothedValues(run, key)[i],
          value: points[i].value,
          step,
          relative: relative(run)?.(step),
        }];
      });
      const rank = (row) => (isNumber(row.smoothed) ? row.smoothed : -Infinity);
      if (state.sort === "descending") rows.sort((a, b) => rank(b) - rank(a) || a.order - b.order);
      if (state.sort === "nearest")
        rows.sort((a, b) =>
          Math.abs((isNumber(a.smoothed) ? a.smoothed : Infinity) - info.value) -
            Math.abs((isNumber(b.smoothed) ? b.smoothed : Infinity) - info.value) || a.order - b.order);
      tip.replaceChildren(
        el("span"), el("span", { text: "Run" }), el("span", { text: "Smoothed" }),
        el("span", { text: "Value" }), el("span", { text: "Step" }), el("span", { text: "Relative" }),
        ...rows.flatMap((row) => [
          el("span", { class: "ws-swatch", style: `background:${colorOf(row.run)}` }),
          el("span", { class: "ws-tip-name", text: row.run.name || row.run.run_id }),
          el("span", { class: "ws-tip-strong", text: fmt(row.smoothed) }),
          el("span", { text: fmt(row.value) }),
          el("span", { text: fmt(row.step) }),
          el("span", { text: seconds(row.relative) }),
        ]),
      );
      tip.hidden = false;
      const box = card.querySelector(".ws-chart").getBoundingClientRect();
      const width = tip.offsetWidth,
        height = tip.offsetHeight;
      let left = info.clientX - box.left + 14;
      if (left + width > box.width) left = Math.max(0, info.clientX - box.left - width - 14);
      const top = Math.min(Math.max(0, info.clientY - box.top + 14), Math.max(0, box.height - height));
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    }
    function download(key) {
      const quote = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
      const lines = [["run", "run_id", "step", "value", "smoothed"].join(",")];
      for (const run of shown()) {
        const raw = loaded.get(run.run_id)?.[key] || [];
        const smooth = smoothedValues(run, key);
        raw.forEach((point, i) =>
          lines.push([quote(run.name || run.run_id), quote(run.run_id), point.step, point.value ?? "", smooth[i] ?? ""].join(",")));
      }
      const url = URL.createObjectURL(new Blob([`${lines.join("\n")}\n`], { type: "text/csv" }));
      const link = el("a", { href: url, download: `${key.replace(/[^\w.-]+/g, "_")}.csv` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
    function drawMain() {
      for (const chart of wsCharts) chart.destroy();
      wsCharts = [];
      if (!usable(state.axis)) state.axis = "step";
      for (const node of axisButtons) {
        node.setAttribute("aria-pressed", String(node.dataset.axis === state.axis));
        node.disabled = !usable(node.dataset.axis);
        node.title = node.disabled ? "Needs at least two scalar flush times" : node.textContent;
      }
      columnButtons.forEach((node, index) =>
        node.setAttribute("aria-pressed", String(index + 1 === state.columns)));
      const visible = shown();
      const keys = [...new Set(visible.flatMap((run) => Object.keys(loaded.get(run.run_id) || {})))].sort();
      const tags = keys.filter(tagMatcher());
      summary.textContent = `${visible.length} run${visible.length === 1 ? "" : "s"} · ${tags.length} / ${keys.length} tags`;
      const groups = new Map();
      for (const key of tags) {
        const group = key.includes("/") ? key.slice(0, key.indexOf("/")) : "metrics";
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(key);
      }
      const pending = [];
      const sections = [...groups.entries()]
        .sort(([a], [b]) => (a === "_system" ? 1 : b === "_system" ? -1 : a.localeCompare(b)))
        .map(([group, groupKeys]) => {
          const open = !state.collapsed.has(group);
          const label = group === "metrics" ? group : `${group}/`;
          return el(
            "section",
            { class: "ws-group", "data-group": group },
            el(
              "button",
              {
                type: "button",
                class: "ws-group-toggle",
                "aria-expanded": String(open),
                onclick: () => {
                  open ? state.collapsed.add(group) : state.collapsed.delete(group);
                  drawMain();
                },
              },
              el("span", { class: "task-caret", "aria-hidden": "true", text: open ? "▾" : "▸" }),
              el("span", { class: "ws-group-name", text: label }),
              el("span", { class: "ws-group-count", text: `${groupKeys.length} tag${groupKeys.length === 1 ? "" : "s"}` }),
            ),
            open
              ? el(
                  "div",
                  { class: "ws-grid", style: `grid-template-columns:repeat(${state.columns}, minmax(0, 1fr))` },
                  ...groupKeys.map((key) => {
                    const wide = state.wide.has(key);
                    const canvas = el("canvas", { "aria-label": `Metric chart ${key}` });
                    const card = el(
                      "div",
                      { class: `card ws-card${wide ? " is-wide" : ""}`, "data-key": key },
                      el(
                        "header",
                        { class: "ws-card-head" },
                        el("span", { class: "ws-card-key", text: key, title: key }),
                        metricDirection(key) ? el("span", { class: "chart-dir", text: metricDirection(key) }) : null,
                        el(
                          "div",
                          { class: "ws-card-tools" },
                          button(wide ? "⤡" : "⤢", () => {
                            wide ? state.wide.delete(key) : state.wide.add(key);
                            drawMain();
                          }, "ghost", {
                            "aria-label": `${wide ? "Shrink" : "Enlarge"} ${key}`,
                            title: wide ? "Shrink" : "Enlarge",
                            "data-focus": `ws-wide:${key}`,
                          }),
                          button("log", () => {
                            state.log.has(key) ? state.log.delete(key) : state.log.add(key);
                            drawMain();
                          }, "ghost", {
                            "aria-pressed": String(state.log.has(key)),
                            "aria-label": `Log scale for ${key}`,
                            title: "Log scale",
                            "data-focus": `ws-log:${key}`,
                          }),
                          button("⭳", () => download(key), "ghost", {
                            "aria-label": `Download ${key} as CSV`,
                            title: "Download CSV",
                          }),
                        ),
                      ),
                      el("div", { class: "ws-chart" }, canvas, el("div", { class: "ws-tip", hidden: true })),
                    );
                    pending.push({ key, canvas, card });
                    return card;
                  }),
                )
              : null,
          );
        });
      const active = document.activeElement?.dataset?.focus;
      main.replaceChildren(
        ...(sections.length
          ? sections
          : [el("p", {
              class: "ws-empty",
              text: !visible.length ? "No runs selected." : keys.length ? "No tags match the filter." : "No scalars logged yet.",
            })]),
      );
      for (const { key, canvas, card } of pending)
        wsCharts.push(new MetricChart(canvas, {
          ...chartOptions(key),
          onHover: (x, info) => showTip(card, key, x, info),
        }));
      if (active) [...main.querySelectorAll("[data-focus]")].find((node) => node.dataset.focus === active)?.focus();
    }
    function repaint() {
      const options = { smoothing: Number(slider.value), ignoreOutliers: outliers.checked };
      for (const chart of wsCharts) chart.update(options);
      smoothing.value = slider.value;
      smoothValueWs.textContent = Number(slider.value).toFixed(2);
      outliersWs.checked = outliers.checked;
    }
    // Polls refresh the panel's runs in place.
    function refresh() {
      let changed = false;
      for (const run of runs)
        if (metrics[run.run_id] && loaded.get(run.run_id) !== metrics[run.run_id]) {
          loaded.set(run.run_id, metrics[run.run_id]);
          times.set(run.run_id, timeIndex.get(run.run_id));
          changed = true;
        }
      if (!changed) return;
      version++;
      drawMain();
    }
    const keydown = (event) => {
      if (document.querySelector("#lightbox[open]")) return;
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        close();
      } else if (event.key === "Tab") trapTab(host, event);
    };
    function close(restore = true) {
      if (closed) return;
      closed = true;
      for (const chart of wsCharts) chart.destroy();
      window.removeEventListener("keydown", keydown);
      host.remove();
      document.documentElement.classList.remove("has-dialog");
      if (workspace === handle) workspace = null;
      if (restore && trigger?.isConnected) trigger.focus();
    }
    const handle = { close, repaint, refresh };
    workspace = handle;
    document.body.append(host);
    document.documentElement.classList.add("has-dialog");
    window.addEventListener("keydown", keydown);
    drawRuns();
    summary.textContent = "Loading…";
    (async () => {
      const listed = await Promise.resolve(place.runs?.() || runs).catch(() => runs);
      if (closed) return;
      // The panel's runs stay first and carry their full detail.
      candidates = [
        ...runs,
        ...listed.filter((run) => !runs.some((own) => own.run_id === run.run_id)),
      ];
      if (parentId && candidates.some((run) => run.run_id === parentId && hasScalars(run)))
        checked.add(parentId);
      drawRuns();
      await load(candidates.filter((run) => checked.has(run.run_id)));
      if (closed) return;
      version++;
      drawRuns();
      drawMain();
      const target = focusKey && [...main.querySelectorAll(".ws-card")].find((card) => card.dataset.key === focusKey);
      if (target) {
        target.scrollIntoView({ block: "nearest" });
        target.querySelector(".ws-card-tools .btn")?.focus({ preventScroll: true });
      } else if (!host.contains(document.activeElement)) filterField.focus();
    })();
    filterField.focus();
  }
  let chartLayout = null;
  function updateValues(key, chartCard) {
    chartCard.querySelector(".chart-values").replaceChildren(
      ...runs.map((run) => {
        const points = metrics[run.run_id]?.[key] || [];
        return el(
          "span",
          {
            class: "inline",
            "data-run": run.run_id,
            "data-points": points.length,
          },
          dot(colors[run.run_id]),
          fmt(points.at(-1)?.value),
        );
      }),
    );
    // One run: the header says which step the shown value is from.
    if (!compare) {
      const last = (metrics[runs[0]?.run_id]?.[key] || []).at(-1);
      const text = last ? `@ step ${fmt(last.step)} ⤢` : "⤢";
      const corner = chartCard.querySelector(".chart-key");
      if (corner.textContent !== text) corner.textContent = text;
    }
  }
  function draw() {
    const pending = [];
    const keys = [
      ...new Set(runs.flatMap((run) => Object.keys(metrics[run.run_id] || {}))),
    ].sort();
    const shown = keys.filter(keyFilter(filter.value));
    count.textContent = `${shown.length} / ${keys.length} keys`;
    const layout = JSON.stringify(shown);
    if (chartLayout === layout && charts.size) {
      for (const [key, chart] of charts) {
        updateValues(key, chart.canvas.closest(".chart-card"));
        chart.update({ ...options(key), compact: true });
      }
      workspace?.refresh();
      return;
    }
    chartLayout = layout;
    const groups = new Map();
    for (const key of shown) {
      const group = key.includes("/")
        ? key.slice(0, key.indexOf("/"))
        : "metrics";
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(key);
    }
    content.replaceChildren(
      ...[...groups.entries()]
        .sort(([a], [b]) =>
          a === "_system" ? 1 : b === "_system" ? -1 : a.localeCompare(b),
        )
        .map(([group, groupKeys]) => {
          const grid = el("div", { class: "chart-grid" });
          for (const key of groupKeys) {
            const existing = charts.get(key);
            const canvas =
              existing?.canvas ||
              el("canvas", {
                "aria-label": `Metric chart ${key}`,
              });
            const chartCard =
              existing?.canvas.closest(".chart-card") ||
              el(
                "button",
                {
                  type: "button",
                  class: "card chart-card",
                  "data-key": key,
                  "aria-label": `Open ${key} in the metrics workspace`,
                  onclick: () => openWorkspace(key),
                },
                el(
                  "header",
                  {},
                  el(
                    "span",
                    { class: "chart-title" },
                    el("span", { class: "chart-name", text: key }),
                    metricDirection(key)
                      ? el("span", { class: "chart-dir", text: metricDirection(key) })
                      : null,
                  ),
                  el("span", { class: "chart-key", text: "⤢" }),
                ),
                el("div", { class: "chart-host" }, canvas),
                el(
                  "div",
                  { class: "chart-values" },
                  ...runs.map((run) => {
                    const points = metrics[run.run_id]?.[key] || [];
                    return el(
                      "span",
                      {
                        class: "inline",
                        "data-run": run.run_id,
                        "data-points": points.length,
                      },
                      dot(colors[run.run_id]),
                      fmt(points.at(-1)?.value),
                    );
                  }),
                ),
              );
            updateValues(key, chartCard);
            grid.append(chartCard);
            pending.push({ key, canvas, existing });
          }
          return el(
            "section",
            { class: "stack", "data-metric-group": group },
            el(
              "div",
              { class: "inline" },
              el("h3", { text: group === "metrics" ? group : `${group}/` }),
              el("span", {
                class: "muted",
                text: `${groupKeys.length} key${groupKeys.length === 1 ? "" : "s"}`,
              }),
            ),
            grid,
          );
        }),
    );
    // Construct and paint only after the canvases are attached and measurable.
    for (const { key, canvas, existing } of pending) {
      if (existing) existing.update({ ...options(key), compact: true });
      else
        charts.set(
          key,
          new MetricChart(canvas, { ...options(key), compact: true }),
        );
    }
    const shownSet = new Set(shown);
    for (const [key, chart] of charts) {
      if (!shownSet.has(key)) {
        chart.destroy();
        charts.delete(key);
      }
    }
    if (!shown.length)
      content.append(
        el("p", {
          class: "muted",
          text: keys.length
            ? "No metric keys match this filter."
            : "No metrics logged yet.",
        }),
      );
    workspace?.refresh();
  }
  slider.oninput = () => {
    smoothValue.textContent = Number(slider.value).toFixed(2);
    charts.forEach((chart) =>
      chart.update({ smoothing: Number(slider.value) }),
    );
    workspace?.repaint();
  };
  outliers.onchange = () => {
    charts.forEach((chart) =>
      chart.update({ ignoreOutliers: outliers.checked }),
    );
    workspace?.repaint();
  };
  filter.oninput = draw;
  axisSelect.onchange = () => {
    xAxis = axisSelect.value;
    viewCache = null;
    draw();
  };
  async function update(nextRuns = runs) {
    runs = nextRuns;
    const signatures = runs.map((run) =>
      JSON.stringify([run.last_step, [...(run.keys || [])].sort()]),
    );
    const results = await Promise.allSettled(
      runs.map((run, i) => {
        const cached = metricCache.get(run.run_id);
        return cached?.signature === signatures[i]
          ? cached.result
          : loadMetrics(run, signal);
      }),
    );
    if (disposed || signal.aborted) return;
    const errors = [];
    let truncated = false,
      changed = false;
    results.forEach((result, i) => {
      if (result.status === "fulfilled") {
        changed ||= metrics[runs[i].run_id] !== result.value.metrics;
        metrics[runs[i].run_id] = result.value.metrics;
        metricCache.set(runs[i].run_id, {
          signature: signatures[i],
          result: result.value,
        });
        truncated ||= result.value.truncated;
      } else if (result.reason.name !== "AbortError")
        errors.push(
          `${runs[i].name || runs[i].run_id}: ${result.reason.message}`,
        );
    });
    // Repeated polls must not rebuild the same alert or screen readers re-announce it.
    if (errors.length) {
      const nextFailure = errors.join("\n");
      if (nextFailure !== failureText) {
        failureText = nextFailure;
        failure.replaceChildren(
          ...errors.map((text) => el("p", { class: "error", text })),
        );
      }
    } else if (failureText) {
      failureText = "";
      failure.replaceChildren();
    }
    note.textContent = truncated
      ? "Some metric keys were truncated by the server."
      : "";
    // Flush times back the wall-time axis; tests and old stores may lack them.
    const times = await Promise.all(
      runs.map((run) =>
        get(`${apiRun(run.run_id)}/time`, signal).catch(() => []),
      ),
    );
    if (disposed || signal.aborted) return;
    let timesChanged = false;
    runs.forEach((run, i) => {
      const records = Array.isArray(times[i]) ? times[i] : [];
      if (JSON.stringify(timeIndex.get(run.run_id)) !== JSON.stringify(records)) {
        timeIndex.set(run.run_id, records);
        timesChanged = true;
      }
    });
    refreshAxes();
    if (changed || timesChanged || !charts.size) draw();
    onMetrics?.(metrics);
  }
  content.append(loading("Loading metrics…"));
  return {
    node,
    update,
    openWorkspace: () => openWorkspace(),
    destroy() {
      disposed = true;
      charts.forEach((chart) => chart.destroy());
      workspace?.close(false);
    },
  };
}

function mediaCard(media) {
  const content = el("div", { class: "stack" });
  for (const [key, items] of Object.entries(media || {})) {
    if (!Array.isArray(items)) continue;
    const strip = el("div", { class: "media-strip" });
    for (const item of [...items].sort((a, b) => a.step - b.step)) {
      if (
        !/^image\/(png|jpeg|gif|webp|avif|bmp|x-icon)$/.test(item.content_type)
      )
        continue;
      const src = objectURL(item.sha256, item.content_type);
      const image = el("img", {
        src,
        loading: "lazy",
        alt: item.caption || key,
        tabIndex: 0,
        role: "button",
        "aria-label": `Expand ${item.caption || key}`,
      });
      const enlarge = () => {
        const dialog = document.querySelector("#lightbox");
        dialog.querySelector("img").src = src;
        dialog.querySelector("img").alt = item.caption || key;
        dialog.showModal();
      };
      image.onclick = enlarge;
      image.onkeydown = (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          enlarge();
        }
      };
      strip.append(
        el(
          "figure",
          {},
          image,
          el("figcaption", {
            text: `Step ${item.step}${item.caption ? ` · ${item.caption}` : ""}`,
          }),
        ),
      );
    }
    if (strip.children.length) content.append(el("h3", { text: key }), strip);
  }
  if (!content.children.length)
    content.append(el("span", { class: "muted", text: "No media logged." }));
  const node = card("Media", content);
  node.classList.add("media-card");
  return node;
}
function identity(run) {
  const git = run.git || {};
  return kv(
    {
      "Run id": run.run_id,
      Project: run.project || "No project",
      ...(serverMode && run.owner ? { Owner: run.owner } : {}),
      Started: date(run.created_at),
      Finished: date(run.finished_at),
      Host: run.hostname || "—",
      Commit: el(
        "span",
        { class: "inline mono git-identity" },
        el("span", { text: `${git.git_commit?.slice(0, 8) || "—"} ·` }),
        el("span", { text: git.git_branch || "—" }),
        git.is_dirty ? chip("dirty", "warn") : null,
      ),
      "Exit code": run.config?.exit_code ?? run.summary?._exit_code ?? "—",
    },
    true,
  );
}
async function runPage(id, version) {
  const signal = controller.signal;
  let [detail, summaries, initialMedia] = await Promise.all([
    get(apiRun(id), signal),
    get(api("/runs"), signal),
    get(`${apiRun(id)}/media`, signal),
  ]);
  if (epoch !== version) return;
  let media = initialMedia;
  let run = {
    ...detail,
    last_step: summaries.find((item) => item.run_id === id)?.last_step,
    run_id: id,
    status: summaries.find((run) => run.run_id === id)?.status || detail.status,
  };
  let siblings = summaries.filter(
    (other) => (other.project || "") === (run.project || ""),
  );
  // The lineage parent comes with the run; its config/summary come from the index.
  // An explicit top-level parent wins over the snapshot's inferred one.
  const parentId = () => run.parent_run_id || run.lineage?.parent_run_id || null;
  const parentOf = () => summaries.find((other) => other.run_id === parentId());
  const title = el("div", { class: "inline run-title" }),
    subline = el("span", { class: "subline" }),
    changeLabel = el("span", { class: "change-label" }),
    changeNote = el("span", { class: "change-note" }),
    strip = el("div", { class: "change-strip" }, changeLabel, subline, changeNote),
    stats = el("dl", { class: "stat-row" }),
    facts = el("div", { "data-testid": "identity" }),
    anatomy = el("div", { class: "anatomy" }),
    outputs = el("div", { class: "anatomy outputs" }),
    reproNote = el("span", { class: "muted" }),
    snapshotNote = el("span", { class: "muted" });
  // Parent snapshot tree, for "code unchanged"; fetched once when there is a parent.
  let parentTree;
  let lastValues = {};
  const pollStatus = pollStatusNode(),
    pollError = el("div");
  const codeContainer = el(
    "div",
    { class: "code-container" },
    loading("Loading code snapshot…"),
  );
  const gitAside = el("span", { class: "muted", text: "Finding parent…" });
  const parameterSearch = el("input", {
    class: "field",
    type: "search",
    placeholder: "Filter parameters…",
    "aria-label": "Search Parameters",
  });
  const hyperValues = el("div"),
    parameterValues = el("div");
  const filterParameters = () => {
    const query = parameterSearch.value.toLowerCase();
    for (const host of [hyperValues, parameterValues])
      for (const row of host.querySelectorAll(".kv-list > div")) {
        row.hidden = !row.textContent.toLowerCase().includes(query);
      }
  };
  let entrypoint = null;
  parameterSearch.oninput = filterParameters;
  let code = null,
    timer;
  // The workspace overlays the other runs of this run's task: parent first,
  // then newest first.
  const taskOfRun = () => taskName(summaries.find((item) => item.run_id === id));
  const panel = metricsPanel([run], false, signal, {
    onMetrics: (metrics) => {
      lastValues = metrics[id] || {};
      drawStats();
    },
    workspace: {
      crumbs: () => [run.project || "no project", taskOfRun() || "no task", run.name || id],
      scope: () => `task ${taskOfRun() || "none"}`,
      parent: parentId,
      runs: () =>
        summaries
          .filter((other) => (other.project || "") === (run.project || "") && taskName(other) === taskOfRun())
          .sort((a, b) => (b.run_id === parentId()) - (a.run_id === parentId()) || newestFirst(a, b)),
    },
  });
  // Headline numbers: the project's primary metric, final loss curves, steps
  // and wall time. Δ vs parent wherever the parent logged the same summary key.
  function drawStats() {
    const parent = parentOf();
    const items = [];
    const stat = (label, value, delta, key, note) =>
      items.push(
        el(
          "div",
          { class: "stat" },
          el("dt", { text: label }),
          el("dd", { class: "stat-value", text: value }),
          delta != null
            ? el("dd", {
                class: `stat-delta run-delta ${deltaTone(delta, key)}`,
                text: `${formatDelta(delta)} vs parent`,
              })
            : note
              ? el("dd", { class: "stat-delta", text: note })
              : null,
        ),
      );
    const primary = headline(run);
    if (primary) {
      const base = parent?.summary?.[primary];
      stat(
        primary.replace(/^best_/, "best ").replace(/^final_/, "final "),
        fmt(run.summary[primary]),
        isNumber(base) ? run.summary[primary] - base : null,
        primary,
      );
    }
    for (const key of Object.keys(lastValues).filter(lowerBetter).sort().slice(0, 2)) {
      const point = [...lastValues[key]].reverse().find((p) => isNumber(p.value));
      if (point) stat(`final ${key}`, fmt(point.value));
    }
    if (run.last_step != null) {
      const steps = run.last_step + 1;
      const { epochs, steps_per_epoch: per } = run.config || {};
      stat(
        "steps",
        fmt(steps),
        null,
        "",
        isNumber(epochs) && isNumber(per) && epochs * per === steps
          ? `${epochs} epochs × ${per}`
          : null,
      );
    }
    stat("wall time", duration(run));
    stats.replaceChildren(...items);
  }
  function drawFacts() {
    const parent = parentOf();
    // Native replaceChildren turns null into the text "null", so drop empty slots.
    title.replaceChildren(
      ...[
        el("h1", { class: "mono", text: run.name || id }),
        statusChip(run.status, run),
        serverMode && run.owner
          ? el("span", { class: "muted run-owner", text: run.owner, title: `Owner ${run.owner}` })
          : null,
        ...(run.tags || []).map((tag) => chip(tag)),
        parent
          ? el(
              "span",
              { class: "run-parent" },
              "child of ",
              el("a", { href: routeRun(parent.run_id), text: parent.name || parent.run_id }),
            )
          : null,
        el(
          "div",
          { class: "run-actions" },
          parent
            ? el("a", {
                class: "btn btn-secondary btn-sm",
                href: `#/compare?${new URLSearchParams([["selection", "1"], ["runs", parent.run_id], ["runs", id]])}`,
                text: "Compare with parent",
              })
            : null,
        ),
      ].filter((child) => child != null && child !== false),
    );
    const root = run.lineage && !parentId();
    changeLabel.textContent = parent ? "changed vs parent" : root ? "root run" : "params";
    subline.textContent = parent
      ? changedLine(run, parent, false)
      : root
        ? changedLine(run, null, true, variedKeys(siblings))
        : varied(run, variedKeys(siblings)) || "—";
    subline.title = subline.textContent;
    const tree = run.lineage?.tree;
    changeNote.textContent = parent
      ? [
          changedKeys(run, parent).length ? "everything else inherited" : null,
          parentTree === undefined || !tree
            ? null
            : parentTree === null
              ? "parent has no snapshot"
              : parentTree === tree
                ? "code unchanged"
                : "code changed",
        ]
          .filter(Boolean)
          .map((text) => `· ${text}`)
          .join(" ")
      : "";
    if (parent && parentTree === undefined) {
      parentTree = null;
      get(apiRun(parent.run_id), signal)
        .then((detail) => {
          if (epoch !== version) return;
          parentTree = detail.lineage?.tree || null;
          drawFacts();
        })
        .catch(() => {});
    }
    drawStats();
    facts.replaceChildren(identity(run));
    reproNote.textContent = `Everything needed to re-run ${run.name || id} exactly.`;
    snapshotNote.textContent = `${run.git?.git_commit ? `@ ${run.git.git_commit.slice(0, 7)} · ` : ""}read-only`;
    const env = { ...(run.env || {}) },
      packages = env.packages;
    delete env.packages;
    const environment = el("div", { class: "stack" }, kv(env));
    if (packages)
      environment.append(
        el(
          "details",
          {},
          el("summary", { text: "Packages (pip freeze)" }),
          el("pre", {
            text:
              typeof packages === "object"
                ? JSON.stringify(packages, null, 2)
                : String(packages),
          }),
        ),
      );
    const git = run.git || {};
    // One row per artifact version, newest first; the newest carries "latest".
    const versions = [...(run.artifacts || [])].sort(
      (a, b) =>
        String(a.name || "").localeCompare(String(b.name || "")) ||
        (b.version ?? 0) - (a.version ?? 0),
    );
    const newest = new Map();
    for (const artifact of versions)
      if (!newest.has(artifact.name)) newest.set(artifact.name, artifact);
    const artifacts = el(
      "div",
      { class: "stack" },
      ...versions.map((artifact) =>
        el(
          "div",
          { class: "inline", "data-artifact": artifact.name },
          el("span", {
            class: "mono",
            text: `${artifact.name || artifact.path || "artifact"}${artifact.version == null ? "" : `:v${artifact.version}`}`,
          }),
          artifact.version != null && newest.get(artifact.name) === artifact
            ? chip("latest", "accent")
            : null,
          el("span", {
            class: "muted",
            text: [
              artifact.type,
              artifact.size == null ? "—" : formatBytes(artifact.size),
            ]
              .filter(Boolean)
              .join(" · "),
          }),
          typeof artifact.sha256 === "string" && /^[0-9a-f]{64}$/.test(artifact.sha256)
            ? el("a", {
                href: objectURL(artifact.sha256, "application/octet-stream"),
                download: (String(artifact.path || "").replace(/\\/g, "/").split("/").pop() || artifact.name || "artifact"),
                text: "Download",
              })
            : null,
        ),
      ),
    );
    if (!artifacts.children.length)
      artifacts.append(el("span", { class: "muted", text: "—" }));
    const changed = new Set(parent ? changedKeys(run, parent) : []);
    const config = run.config || {};
    const marked = (key) =>
      changed.has(key)
        ? el("span", { class: "inline" }, chip("changed", "accent"), fmt(config[key]))
        : config[key];
    const hyper = Object.fromEntries(
      HYPERPARAMETERS.filter((key) => key in config).map((key) => [key, marked(key)]),
    );
    const rest = Object.fromEntries(
      Object.keys(config)
        .filter((key) => !HYPERPARAMETERS.includes(key))
        .map((key) => [key, marked(key)]),
    );
    hyperValues.replaceChildren(kv(hyper));
    parameterValues.replaceChildren(kv(rest));
    filterParameters();
    // Δ only for logged results; counts echoed from the config are not metrics.
    const summary = Object.fromEntries(
      Object.entries(run.summary || {}).map(([key, value]) => {
        const base = parent?.summary?.[key];
        const delta =
          isNumber(value) && isNumber(base) && !(key in config) ? value - base : null;
        return [
          key,
          delta == null
            ? value
            : el(
                "span",
                { class: "inline summary-value" },
                fmt(value),
                el("span", {
                  class: `run-delta ${deltaTone(delta, key)}`,
                  text: formatDelta(delta),
                  title: "Δ vs parent",
                }),
              ),
        ];
      }),
    );
    const hyperCount = Object.keys(hyper).length;
    const hyperChanged = HYPERPARAMETERS.filter((key) => changed.has(key)).length;
    const runConfig = el(
      "div",
      { class: "nested-card", "data-card": "Run config" },
      el("h3", { class: "eyebrow", text: "Run config" }),
      el("div", { class: "stack" }, parameterSearch, parameterValues),
    );
    anatomy.replaceChildren(
      card(
        "Hyperparameters",
        hyperValues,
        el("span", {
          class: "muted",
          text: hyperCount
            ? `${hyperCount}${parent ? ` · ${hyperChanged} changed` : ""}`
            : "",
        }),
      ),
      card(
        "Summary metrics",
        el("div", { class: "stack" }, kv(run.summary ? summary : {}), runConfig),
        el("span", { class: "muted", text: parent ? "Δ vs parent" : "final values" }),
      ),
      card(
        "Source",
        kv({
          commit: git.git_commit,
          branch: git.git_branch,
          "working tree": git.git_commit ? (git.is_dirty ? "dirty" : "clean") : null,
          entrypoint,
        }),
        gitAside,
      ),
      card("Environment", environment),
    );
    const versionCount = (run.artifacts || []).length;
    outputs.replaceChildren(
      card(
        "Artifacts",
        artifacts,
        el("span", {
          class: "muted",
          text: versionCount ? `${versionCount} version${versionCount === 1 ? "" : "s"}` : "",
        }),
      ),
      mediaCard(media),
    );
    const live = run.status === "running" ? "Live · refreshes every 5 s" : "Up to date";
    const synced = lastSyncedLabel(run.last_sync_at);
    if (synced) {
      setPollStatus(pollStatus, `${live} · ${synced.text}`);
      pollStatus.title = synced.title;
    } else {
      setPollStatus(pollStatus, live);
      pollStatus.removeAttribute("title");
    }
  }
  const fullButton = button("Open full window ⤢", () => code?.openFull());
  app.replaceChildren(
    el(
      "div",
      { class: "detail stack" },
      el("a", { href: "#/", text: "← All runs" }),
      title,
      strip,
      el("section", { class: "card run-facts" }, stats, facts),
      el(
        "div",
        { class: "stack" },
        el(
          "div",
          { class: "heading" },
          eyebrow("Metrics"),
          button("Open in full window ⤢", () => panel.openWorkspace(), "secondary"),
        ),
        panel.node,
      ),
      el(
        "div",
        { class: "stack" },
        el("div", { class: "heading section-head" }, eyebrow("Reproducibility"), reproNote),
        anatomy,
      ),
      outputs,
      el(
        "div",
        { class: "stack" },
        el(
          "div",
          { class: "heading section-head" },
          eyebrow("Code snapshot"),
          snapshotNote,
          fullButton,
        ),
        codeContainer,
      ),
      pollError,
      pollStatus,
    ),
  );
  drawFacts();
  cleanup = () => {
    clearTimeout(timer);
    panel.destroy();
    code?.destroy();
  };
  const codePromise = createCodeViewer({
    run,
    runs: summaries,
    signal,
    el,
    get,
    button,
    focus,
    objectURL,
    codeURL: (runId) => api(`/runs/${encodeURIComponent(runId)}/code`),
    parentId: parentId(),
    onBaseline: (baseline, entry) => {
      if (epoch !== version) return;
      if (entry !== entrypoint) {
        entrypoint = entry;
        drawFacts();
      }
      // The parent is the preferred baseline; an earlier run stands in only
      // when the parent has no snapshot, and the label says which it is.
      gitAside.replaceChildren(
        baseline
          ? button(
              baseline.run_id === parentId()
                ? "View diff vs parent"
                : `View diff vs ${baseline.name || shortRunId(baseline.run_id)}`,
              () => code?.openFull(),
            )
          : el("span", { text: parentId() ? "parent has no snapshot" : "root run · no parent" }),
      );
    },
  })
    .then((viewer) => {
      if (epoch !== version) {
        viewer?.destroy();
        return;
      }
      code = viewer;
      if (code) codeContainer.replaceChildren(code.node);
    })
    .catch((error) => {
      if (epoch === version) showError(codeContainer, error);
    });
  async function refresh() {
    try {
      const [next, index, nextMedia] = await Promise.all([
        get(apiRun(id), signal),
        get(api("/runs"), signal),
        get(`${apiRun(id)}/media`, signal),
      ]);
      if (epoch !== version) return;
      media = nextMedia;
      summaries = index;
      siblings = index.filter(
        (other) => (other.project || "") === (next.project || ""),
      );
      run = {
        ...next,
        last_step: index.find((item) => item.run_id === id)?.last_step,
        run_id: id,
        status: index.find((run) => run.run_id === id)?.status || next.status,
      };
      drawFacts();
      await panel.update([run]);
      if (epoch !== version) return;
      pollError.replaceChildren();
      if (run.status === "running") timer = setTimeout(refresh, 5000);
    } catch (error) {
      if (epoch === version) {
        showError(pollError, error);
        timer = setTimeout(refresh, 5000);
      }
    }
  }
  await panel.update();
  if (epoch === version && run.status === "running")
    timer = setTimeout(refresh, 5000);
  await codePromise;
}
function formatBytes(value) {
  let size = Number(value) || 0,
    index = 0;
  const units = ["B", "KB", "MB", "GB"];
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index++;
  }
  return `${size.toLocaleString([], { maximumFractionDigits: index ? 1 : 0 })} ${units[index]}`;
}
// Compare: Δ is always "run − reference", where the reference is the first run.
function percent(delta, base) {
  if (!base) return "";
  const share = Math.abs((delta / base) * 100);
  return `${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${share >= 10 ? Math.round(share) : share.toFixed(1)}%`;
}
function configDiff(runs, onlyDifferences) {
  const all = [...new Set(runs.flatMap((run) => Object.keys(run.config || {})))].sort();
  const differ = new Set(variedKeys(runs));
  const keys = onlyDifferences ? all.filter((key) => differ.has(key)) : all;
  const node = table(
    ["Param", ...runs.map((run) => run.name || run.run_id)],
    keys.map((key) => {
      const row = tableRow([
        key,
        ...runs.map((run) =>
          el("span", {
            class: differ.has(key) ? "diff-value" : "same-value",
            text: fmt(run.config?.[key]),
          }),
        ),
      ]);
      if (differ.has(key)) row.classList.add("is-diff");
      return row;
    }),
  );
  return { node, count: `${differ.size} of ${all.length} params differ` };
}
function summaryDiff(runs) {
  const [reference, ...others] = runs;
  const configKeys = new Set(runs.flatMap((run) => Object.keys(run.config || {})));
  const keys = [...new Set(runs.flatMap((run) => Object.keys(run.summary || {})))].sort();
  const headers = [
    "Metric",
    ...runs.map((run) => run.name || run.run_id),
    ...others.map((run) => (others.length > 1 ? `Δ ${run.name || run.run_id}` : "Δ")),
  ];
  const rows = keys.map((key) => {
    const base = reference.summary?.[key];
    const direction = metricDirection(key) ? (lowerBetter(key) ? "↓" : "↑") : "";
    return tableRow([
      el(
        "span",
        { class: "metric-name" },
        key,
        direction ? el("span", { class: "metric-dir", "aria-hidden": "true", text: ` ${direction}` }) : null,
      ),
      ...runs.map((run) => el("span", { class: "mono", text: fmt(run.summary?.[key]) })),
      ...others.map((run) => {
        const value = run.summary?.[key];
        if (!isNumber(value) || !isNumber(base))
          return el("span", { class: "run-delta", text: "—" });
        const delta = value - base;
        const tone = configKeys.has(key) ? "" : deltaTone(delta, key);
        return el("span", {
          class: `run-delta ${tone}`,
          text: delta && base ? `${formatDelta(delta)} (${percent(delta, base)})` : formatDelta(delta),
        });
      }),
    ]);
  });
  return table(headers, rows);
}
// One-line, data-only summary of a two-run comparison: what changed in the
// config and the summary metric that moved most. No cause is claimed.
function comparisonCallout(runs) {
  if (runs.length !== 2) return null;
  const [reference, other] = runs;
  const configKeys = new Set(runs.flatMap((run) => Object.keys(run.config || {})));
  const moves = Object.keys(reference.summary || {})
    .filter(
      (key) =>
        !configKeys.has(key) &&
        isNumber(reference.summary[key]) &&
        isNumber(other.summary?.[key]),
    )
    .map((key) => {
      const a = reference.summary[key],
        b = other.summary[key];
      return { key, a, b, delta: b - a, share: a ? Math.abs((b - a) / a) : Math.abs(b - a) };
    });
  if (!moves.length) return null;
  const top = moves.reduce((best, move) => (move.share > best.share ? move : best));
  const changes = changedKeys(other, reference)
    .slice(0, 3)
    .map((key) => `${key} ${fmt(reference.config?.[key])} → ${fmt(other.config?.[key])}`);
  const unchanged = moves.filter((move) => move.delta === 0).map((move) => move.key);
  const tone = top.delta === 0 ? "note" : deltaTone(top.delta, top.key) === "ok" ? "ok" : "warn";
  const parts = [
    changes.length ? changes.join(", ") : "no param changes",
    top.delta === 0
      ? `${top.key} unchanged`
      : `${top.key} ${fmt(top.a)} → ${fmt(top.b)} (${percent(top.delta, top.a) || formatDelta(top.delta)}, ${tone === "ok" ? "better" : "worse"})`,
    unchanged.length && top.delta !== 0 ? `${unchanged.slice(0, 2).join(", ")} unchanged` : null,
  ].filter(Boolean);
  return el("p", { class: `callout callout-${tone}`, role: "note", text: parts.join(" · ") });
}
async function comparePage(ids, version) {
  const signal = controller.signal;
  const loadRuns = async () => {
    const [index, details] = await Promise.all([
      get(api("/runs"), signal),
      Promise.all(
        ids.map(async (id) => ({
          ...(await get(apiRun(id), signal)),
          run_id: id,
        })),
      ),
    ]);
    return details.map((run) => ({
      ...run,
      last_step: index.find((item) => item.run_id === run.run_id)?.last_step,
      status:
        index.find((item) => item.run_id === run.run_id)?.status || run.status,
    }));
  };
  let runs = await loadRuns();
  if (epoch !== version) return;
  const projects = [...new Set(runs.map((run) => run.project || "No project"))];
  const overlay = focus(
    `Compare ${runs.length} runs`,
    runs.length > 1
      ? `${projects.join(", ")} · reference = ${runs[0].name || runs[0].run_id} · Δ = run − reference`
      : `${runs.length} run selected`,
    "compare-focus",
    () => {
      if (epoch === version) location.hash = "#/";
    },
  );
  app.replaceChildren();
  let timer, codeDiff;
  const panel = metricsPanel(runs, true, signal);
  cleanup = () => {
    clearTimeout(timer);
    panel.destroy();
    codeDiff?.destroy();
    overlay.close();
  };
  if (runs.length < 2) {
    overlay.body.append(
      el("p", {
        class: "empty",
        text: "Select two or more runs from Runs to compare.",
      }),
    );
    return;
  }
  // Same palette as the overlaid curves: reference --s5, then --s1…--s4.
  const colors = Object.fromEntries(
    runs.map((run, index) => [
      run.run_id,
      index === 0 ? "var(--s5)" : `var(--s${((index - 1) % 4) + 1})`,
    ]),
  );
  codeDiff = createCodeDiff({ runs, colors, signal, el, get, button, apiBase: api("") });
  const parentOfRun = (run) => run.parent_run_id || run.lineage?.parent_run_id;
  const selected = el(
    "div",
    { class: "compare-legend", "data-testid": "selected-runs" },
    ...runs.map((run, index) =>
      el(
        "span",
        { class: `legend-chip${index === 0 ? " is-reference" : ""}` },
        el("span", {
          class: "legend-swatch",
          "aria-hidden": "true",
          style: `--swatch:${colors[run.run_id]}`,
        }),
        el("span", {
          class: "legend-name",
          title: run.name || run.run_id,
          text: run.name || run.run_id,
        }),
        el("span", {
          class: "legend-role",
          text: `${index === 0 ? "reference" : parentOfRun(run) === runs[0].run_id ? "child" : "run"} · ${shortRunId(run.run_id)}`,
        }),
      ),
    ),
  );
  const onlyDifferences = el("input", {
    type: "checkbox",
    checked: true,
    "aria-label": "Only differences",
  });
  const diffCount = el("span", { class: "muted" }),
    configBody = el("div"),
    summaryBody = el("div"),
    callout = el("div"),
    pollError = el("div"),
    pollStatus = pollStatusNode();
  onlyDifferences.onchange = () => draw();
  function draw() {
    const diff = configDiff(runs, onlyDifferences.checked);
    diffCount.textContent = diff.count;
    configBody.replaceChildren(diff.node);
    summaryBody.replaceChildren(summaryDiff(runs));
    const note = comparisonCallout(runs);
    callout.replaceChildren(...(note ? [note] : []));
    setPollStatus(
      pollStatus,
      runs.some((run) => run.status === "running")
        ? "Live · refreshes every 5 s"
        : "Up to date",
    );
  }
  overlay.body.append(
    el(
      "div",
      { class: "focus-content stack" },
      selected,
      el(
        "div",
        { class: "compare-grid" },
        el(
          "section",
          { class: "card anatomy-card compare-card" },
          el(
            "header",
            {},
            el("h2", { class: "eyebrow", text: "Config diff" }),
            diffCount,
            el("label", { class: "inline only-diff" }, onlyDifferences, "Only differences"),
          ),
          configBody,
        ),
        el(
          "section",
          { class: "card anatomy-card compare-card" },
          el(
            "header",
            {},
            el("h2", { class: "eyebrow", text: "Summary metrics" }),
            el("span", { class: "muted", text: "final values" }),
          ),
          summaryBody,
          callout,
        ),
      ),
      el(
        "section",
        { class: "stack" },
        el(
          "div",
          { class: "heading section-head" },
          el("h2", { class: "eyebrow", text: "Overlaid curves" }),
          el("span", { class: "muted", text: "reference dashed" }),
        ),
        panel.node,
      ),
      codeDiff.node,
      pollError,
      pollStatus,
    ),
  );
  draw();
  async function refresh() {
    try {
      const next = await loadRuns();
      if (epoch !== version) return;
      runs = next;
      codeDiff.update(runs);
      draw();
      await panel.update(runs);
      if (epoch !== version) return;
      pollError.replaceChildren();
      if (runs.some((run) => run.status === "running"))
        timer = setTimeout(refresh, 5000);
    } catch (error) {
      if (epoch === version) {
        showError(pollError, error);
        timer = setTimeout(refresh, 5000);
      }
    }
  }
  await panel.update();
  if (epoch === version && runs.some((run) => run.status === "running"))
    timer = setTimeout(refresh, 5000);
}
function shellQuote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

// API keys card: "New key" and the user filter in its header, the keys table in
// its body. Returns the section's dispose function.
async function mountKeys(card, version, disposers = []) {
  const signal = controller.signal;
  let activeDialog;
  let refreshSequence = 0;
  let disposed = false;
  const closeDialog = () => {
    const current = activeDialog;
    if (!current) return;
    current.leave();
    current.wipe();
    current.host.close();
  };
  const restorePage = (event) => {
    if (event.persisted) closeDialog();
  };
  window.addEventListener("pagehide", closeDialog);
  window.addEventListener("pageshow", restorePage);
  const dispose = () => {
    disposed = true;
    window.removeEventListener("pagehide", closeDialog);
    window.removeEventListener("pageshow", restorePage);
    closeDialog();
  };
  dispose.closeDialog = closeDialog;
  disposers.push(dispose);
  const content = el("div", { class: "table-scroll" });
  const allKeys = Boolean(workspaceCan(serverSession).all_keys);
  const columns = [
    ...(allKeys ? ["User"] : []),
    "Name", "Scope", "Prefix", "Created", "Created by", "Last used", "Runs", "Revoke",
  ];
  const usersByName = new Map();
  const userFilter = allKeys
    ? el("select", { class: "field", "aria-label": "Filter by user" },
        el("option", { value: "", text: "All users" }))
    : null;
  if (userFilter) userFilter.addEventListener("change", () => refresh().catch((reason) => {
    if (epoch === version) showError(content, reason);
  }));

  async function request(url, method, body) {
    const response = await fetch(url, {
      method,
      signal,
      credentials: "same-origin",
      headers: { "X-AgenticML-Request": "1", "Content-Type": "application/json" },
      body: body == null ? undefined : JSON.stringify(body),
    });
    if (epoch !== version) throw new DOMException("Route changed", "AbortError");
    if (response.status === 401) {
      dispose();
      location.assign("/login");
      throw new DOMException("Redirecting to login", "AbortError");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(
      (typeof data?.error === "string" && data.error) || `Key request failed (${response.status})`);
    if (data === null || typeof data !== "object" || Array.isArray(data) ||
        (method === "POST" && (typeof data.key !== "string" || typeof data.host !== "string")))
      throw new Error(`Key request failed (${response.status})`);
    return data;
  }

  function dialog(title) {
    let copyTimer;
    let leaving = false;
    const copies = [];
    const previous = document.activeElement;
    const host = el("dialog", { class: "key-dialog", "aria-label": title });
    const body = el("div", { class: "stack" });
    const error = el("p", { class: "error", role: "alert", hidden: true });
    const status = el("span", { class: "key-copy-status", role: "status", "aria-live": "polite" });
    function wipe() {
      clearTimeout(copyTimer);
      const selection = window.getSelection();
      for (let index = 0; index < (selection?.rangeCount || 0); index++) {
        if (selection.getRangeAt(index).intersectsNode(host)) {
          selection.removeAllRanges();
          break;
        }
      }
      host.querySelectorAll("code").forEach((node) => { node.textContent = ""; });
      copies.length = 0;
      host.replaceChildren();
      if (activeDialog?.host === host) activeDialog = null;
    }
    function copyCode(label, code) {
      const copy = button(label, async () => {
        try {
          await navigator.clipboard.writeText(code.textContent);
          if (!code.isConnected) return;
          copy.textContent = "Copied";
        } catch {
          if (!code.isConnected) return;
          const range = document.createRange();
          range.selectNodeContents(code);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          copy.textContent = /Mac|iPhone|iPad/.test(navigator.platform)
            ? "Press ⌘C to copy" : "Press Ctrl+C to copy";
        }
        status.textContent = copy.textContent;
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
          copies.forEach(([node, text]) => { node.textContent = text; });
          status.textContent = "";
        }, 2000);
      }, "secondary");
      copies.push([copy, label]);
      return copy;
    }
    host.append(
      el("div", { class: "heading" },
        el("h2", { text: title }),
        button("Close", () => host.close(), "secondary")),
      body, error, status,
    );
    host.addEventListener("keydown", (event) => {
      if (event.key === "Tab") trapTab(host, event);
    });
    host.addEventListener("close", async () => {
      wipe();
      host.remove();
      if (epoch === version && !disposed) {
        try {
          await refresh();
        } catch (reason) {
          if (epoch === version) showError(content, reason);
        }
        // Closed by navigation: the page already moved on, so keep focus and scroll there.
        if (epoch === version && !activeDialog && !leaving)
          (previous?.isConnected ? previous : newKeyButton).focus();
      }
    }, { once: true });
    activeDialog = { host, wipe, leave: () => { leaving = true; } };
    app.append(host);
    return { host, body, error, copyCode, wipe };
  }

  function failure(error, reason) {
    if (reason.name === "AbortError") return;
    error.textContent = reason.message;
    error.hidden = false;
  }

  function newKey() {
    const { host, body, error, copyCode } = dialog("New key");
    const name = el("input", {
      id: "key-name", class: "field", required: true, maxLength: 64,
      pattern: "[A-Za-z0-9._\\-]{1,64}", autocomplete: "off",
    });
    const adminOption = el("option", { value: "admin", text: "admin" });
    const scope = el("select", { id: "key-scope", class: "field" },
      el("option", { value: "sync", text: "sync" }),
      allKeys ? adminOption : null);
    const userSelect = allKeys
      ? el("select", { id: "key-user", class: "field", required: true },
          ...[...usersByName.values()].map((user) => el("option", {
            value: user.name, text: `${user.name} · ${user.role}`,
          })))
      : null;
    if (userSelect && serverSession?.user && usersByName.has(serverSession.user))
      userSelect.value = serverSession.user;
    const syncAdminOption = () => {
      if (!allKeys || !userSelect) return;
      const selected = usersByName.get(userSelect.value);
      adminOption.disabled = !selected || (selected.role !== "admin" && selected.role !== "owner");
      if (adminOption.disabled && scope.value === "admin") scope.value = "sync";
    };
    if (userSelect) userSelect.addEventListener("change", syncAdminOption);
    syncAdminOption();
    const create = el("button", { type: "submit", class: "btn btn-primary", text: "Create" });
    const form = el("form", { class: "stack" },
      el("label", { class: "field-label", htmlFor: name.id, text: "Name" }), name,
      userSelect
        ? el("label", { class: "field-label", htmlFor: userSelect.id, text: "User" })
        : null,
      userSelect,
      el("label", { class: "field-label", htmlFor: scope.id, text: "Scope" }), scope, create);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      name.setCustomValidity(["env", ".", ".."].includes(name.value) ? "Invalid or reserved key name" : "");
      if (!form.reportValidity()) return;
      error.hidden = true;
      create.disabled = true;
      try {
        const payload = { name: name.value, scope: scope.value };
        if (userSelect) payload.user = userSelect.value;
        const data = await request(api("/keys"), "POST", payload);
        if (epoch !== version || !host.open) {
          data.key = null;
          if (epoch === version) await refresh();
          return;
        }
        const value = el("code", { class: "key-value", text: data.key });
        const command = el("code", {
          class: "key-command", text: `agenticml login --host ${shellQuote(data.host)}`,
        });
        data.key = null;
        body.replaceChildren(
          el("p", { text: "This key is shown once and cannot be recovered." }),
          value, copyCode("Copy key", value), command, copyCode("Copy command", command),
          el("p", {
            class: "muted",
            text: "Run this command, then paste the key when it asks for it.",
          }),
          el("p", {
            class: "muted", hidden: data.host_source !== "request",
            text: "No --public-url is set, so this uses the address you opened the dashboard at.",
          }),
        );
        body.querySelector("button").focus();
      } catch (reason) {
        if (epoch === version && host.open) failure(error, reason);
        if (reason.name !== "AbortError") create.disabled = false;
      }
    });
    name.addEventListener("input", () => name.setCustomValidity(""));
    body.append(form);
    host.showModal();
    name.focus();
  }

  function revokeKey(key) {
    const { host, body, error } = dialog(`Revoke ${key.name}?`);
    const revoke = button("Revoke", async () => {
      error.hidden = true;
      revoke.disabled = true;
      try {
        const data = await request(`${api("/keys")}/${encodeURIComponent(key.name)}`, "DELETE");
        if (epoch !== version) return;
        if (data.signed_out) location.assign("/login");
        else if (host.open) host.close();
        else await refresh();
      } catch (reason) {
        if (epoch === version && host.open) failure(error, reason);
        if (reason.name !== "AbortError") revoke.disabled = false;
      }
    }, "primary");
    body.append(el("p", {
      text: `Revoke ${key.name}? Machines using it stop syncing on their next request, and its dashboard sessions end.`,
    }), el("div", { class: "inline" }, button("Cancel", () => host.close(), "secondary"), revoke));
    host.showModal();
    body.querySelector("button").focus();
  }

  function keyInactiveReason(key) {
    if (key.active) return "";
    const user = usersByName.get(key.user);
    if (!user) return "user is missing";
    if (user.role === "viewer") return "role viewer cannot sync";
    if (key.scope === "admin" && user.role !== "admin" && user.role !== "owner")
      return "only admins can use admin keys";
    return "cannot sync with this key";
  }

  async function refresh() {
    const sequence = ++refreshSequence;
    if (allKeys && usersByName.size === 0) {
      const usersResponse = await fetch(api("/members"), { signal, credentials: "same-origin" });
      if (epoch !== version || sequence !== refreshSequence || disposed) return;
      if (usersResponse.ok) {
        const usersData = await usersResponse.json().catch(() => null);
        if (Array.isArray(usersData?.users)) {
          usersByName.clear();
          for (const user of usersData.users) {
            if (user && typeof user.name === "string") usersByName.set(user.name, user);
          }
        }
      }
    }
    const query = userFilter?.value ? `?user=${encodeURIComponent(userFilter.value)}` : "";
    const response = await fetch(api("/keys") + query, { signal, credentials: "same-origin" });
    if (epoch !== version || sequence !== refreshSequence || disposed) return;
    if (response.status === 404) {
      throw new Error("API keys are no longer available to you.");
    }
    if (response.status === 401) {
      dispose();
      location.assign("/login");
      return;
    }
    const data = await response.json().catch(() => null);
    if (epoch !== version || sequence !== refreshSequence || disposed) return;
    if (!response.ok) throw new Error(
      (typeof data?.error === "string" && data.error) || `Could not load keys (${response.status})`);
    if (!Array.isArray(data?.keys) || data.keys.some((key) =>
      key === null || typeof key !== "object" || Array.isArray(key) ||
      ["name", "scope", "prefix", "created_at", "created_by"].some((field) => typeof key[field] !== "string") ||
      (key.last_used_at !== null && typeof key.last_used_at !== "string") ||
      (key.runs !== null && (!Number.isInteger(key.runs) || key.runs < 0)) ||
      typeof key.revocable !== "boolean" ||
      (key.user != null && typeof key.user !== "string") ||
      (key.active != null && typeof key.active !== "boolean")))
      throw new Error(`Could not load keys (${response.status})`);
    if (userFilter) {
      const selected = userFilter.value;
      const names = [...usersByName.keys()];
      for (const key of data.keys) if (key.user && !names.includes(key.user)) names.push(key.user);
      names.sort();
      userFilter.replaceChildren(
        el("option", { value: "", text: "All users" }),
        ...names.map((name) => el("option", { value: name, text: name })));
      userFilter.value = names.includes(selected) || selected === "" ? selected : "";
    }
    const rows = data.keys.map((key) => {
      const nameCell = el("span", { class: "inline" },
        el("span", { class: "key-name", text: key.name }),
        key.active === false
          ? el("span", { class: "chip warn", text: "inactive", title: keyInactiveReason(key) })
          : null);
      const values = [
        ...(allKeys ? [key.user || "–"] : []),
        nameCell, key.scope, `${key.prefix}…`, date(key.created_at),
        key.created_by, key.last_used_at == null ? "never" : date(key.last_used_at),
        key.runs == null ? "–" : String(key.runs),
        key.revocable ? button("Revoke", () => revokeKey(key), "secondary") : "–"];
      return el("tr", { role: "row" }, ...values.map((value, index) =>
        el("td", { role: "cell", "data-label": columns[index] }, value == null ? "–" : value)));
    });
    content.replaceChildren(el("table", { class: "keys-table", role: "table", "aria-label": "Keys" },
      el("thead", { role: "rowgroup" }, el("tr", { role: "row" },
        ...columns.map((text) => el("th", { role: "columnheader", scope: "col", text })))),
      el("tbody", { role: "rowgroup" }, ...rows)));
  }

  const newKeyButton = button("New key", newKey, "primary");
  card.aside.append(
    ...(userFilter
      ? [el("div", { class: "runs-filter" },
          el("span", { class: "field-label", text: "User" }), userFilter)]
      : []),
    newKeyButton);
  card.body.append(content);
  try {
    await refresh();
  } catch (reason) {
    if (epoch === version) showError(content, reason);
  }
  return dispose;
}

// Workspace, Members and Activity cards (all need the admin role). `cards` holds
// the {aside, body} parts of each card. Returns the section's dispose function.
// `workspaceName` has get() (the shown name) and set(name) (apply a new one in place).
async function mountTeam(cards, version, disposers = [], workspaceName = null) {
  const signal = controller.signal;
  let activeDialog;
  let refreshSequence = 0;
  let activitySequence = 0;
  let disposed = false;
  let wipeInvite = () => {};
  // Counts navigations away from the section, so a response that arrives after one
  // cannot show its one-time link, take focus or open a dialog.
  let leftCount = 0;
  const closeDialog = () => {
    leftCount += 1;
    wipeInvite();
    const current = activeDialog;
    if (!current) return;
    current.leave();
    current.wipe();
    current.host.close();
  };
  const restorePage = (event) => {
    if (event.persisted) closeDialog();
  };
  window.addEventListener("pagehide", closeDialog);
  window.addEventListener("pageshow", restorePage);
  const dispose = () => {
    disposed = true;
    window.removeEventListener("pagehide", closeDialog);
    window.removeEventListener("pageshow", restorePage);
    closeDialog();
  };
  dispose.closeDialog = closeDialog;
  disposers.push(dispose);
  const content = el("div", { class: "table-scroll" });
  const usageBox = el("section", { class: "stack usage-section", hidden: true, "aria-label": "Usage" });
  const invitesContent = el("div", { class: "table-scroll" });
  const activity = el("div", { class: "table-scroll" });
  const activityStatus = el("div");
  const columns = ["Name", "Role", "Identity", "Sign-in", "Keys", "Runs", "Actions"];
  const activityColumns = ["Time", "Actor", "Action", "Target", "Client"];
  let oldestTs = null;
  let loadingOlder = false;

  async function request(url, method, body) {
    const response = await fetch(url, {
      method,
      signal,
      credentials: "same-origin",
      headers: { "X-AgenticML-Request": "1", "Content-Type": "application/json" },
      body: body == null ? undefined : JSON.stringify(body),
    });
    if (epoch !== version) throw new DOMException("Route changed", "AbortError");
    if (response.status === 401) {
      dispose();
      location.assign("/login");
      throw new DOMException("Redirecting to login", "AbortError");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(
      (typeof data?.error === "string" && data.error) || `Team request failed (${response.status})`);
    if (data === null || typeof data !== "object" || Array.isArray(data))
      throw new Error(`Team request failed (${response.status})`);
    return data;
  }

  function dialog(title) {
    let copyTimer;
    let leaving = false;
    const copies = [];
    const previous = document.activeElement;
    const host = el("dialog", { class: "key-dialog", "aria-label": title });
    const body = el("div", { class: "stack" });
    const error = el("p", { class: "error", role: "alert", hidden: true });
    const status = el("span", { class: "key-copy-status", role: "status", "aria-live": "polite" });
    function wipe() {
      clearTimeout(copyTimer);
      const selection = window.getSelection();
      for (let index = 0; index < (selection?.rangeCount || 0); index++) {
        if (selection.getRangeAt(index).intersectsNode(host)) {
          selection.removeAllRanges();
          break;
        }
      }
      host.querySelectorAll("code").forEach((node) => { node.textContent = ""; });
      copies.length = 0;
      host.replaceChildren();
      if (activeDialog?.host === host) activeDialog = null;
    }
    function copyCode(label, code) {
      const copy = button(label, async () => {
        try {
          await navigator.clipboard.writeText(code.textContent);
          if (!code.isConnected) return;
          copy.textContent = "Copied";
        } catch {
          if (!code.isConnected) return;
          const range = document.createRange();
          range.selectNodeContents(code);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          copy.textContent = /Mac|iPhone|iPad/.test(navigator.platform)
            ? "Press ⌘C to copy" : "Press Ctrl+C to copy";
        }
        status.textContent = copy.textContent;
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
          copies.forEach(([node, text]) => { node.textContent = text; });
          status.textContent = "";
        }, 2000);
      }, "secondary");
      copies.push([copy, label]);
      return copy;
    }
    host.append(
      el("div", { class: "heading" },
        el("h2", { text: title }),
        button("Close", () => host.close(), "secondary")),
      body, error, status,
    );
    host.addEventListener("keydown", (event) => {
      if (event.key === "Tab") trapTab(host, event);
    });
    host.addEventListener("close", async () => {
      wipe();
      host.remove();
      if (epoch === version && !disposed) {
        try {
          await refresh();
        } catch (reason) {
          if (epoch === version) showError(content, reason);
        }
        // Closed by navigation: the page already moved on, so keep focus and scroll there.
        if (epoch === version && !activeDialog && !leaving)
          (previous?.isConnected ? previous : inviteLogin).focus();
      }
    }, { once: true });
    activeDialog = { host, wipe, leave: () => { leaving = true; } };
    app.append(host);
    return { host, body, error, copyCode, wipe };
  }

  function failure(error, reason) {
    if (reason.name === "AbortError") return;
    error.textContent = reason.message;
    error.hidden = false;
  }

  function showInvite(host, body, copyCode, data) {
    const value = el("code", { class: "key-value", text: data.invite_url });
    body.replaceChildren(
      el("p", {
        text: inviteText(),
      }),
      value, copyCode("Copy invite link", value),
      el("p", {
        class: "muted",
        text: data.expires_at ? `Expires ${date(data.expires_at)}` : "",
      }),
    );
    body.querySelector("button")?.focus();
  }

  function showAdded(host, body) {
    body.replaceChildren(
      el("p", {
        text: "This login already has an account and was added to the workspace.",
      }),
    );
  }

  function presentInvite(data, host, body, copyCode) {
    if (epoch !== version) return;
    if (data?.added) {
      if (host && host.open && host.isConnected) {
        showAdded(host, body);
        return;
      }
      const shown = dialog("Invite");
      showAdded(shown.host, shown.body);
      shown.host.showModal();
      return;
    }
    if (typeof data?.invite_url !== "string" || !data.invite_url)
      throw new Error("Invite did not return a link");
    if (host && host.open && host.isConnected) {
      showInvite(host, body, copyCode, data);
      return;
    }
    const shown = dialog("Invite link");
    showInvite(shown.host, shown.body, shown.copyCode, data);
    shown.host.showModal();
  }

  const ROLE_NOTES = {
    viewer: "Viewers can read runs and notes. They cannot sync or hold keys.",
    member: "Members can sync runs, add notes and manage their own keys.",
    admin: "Admins also manage all keys, people and activity.",
  };
  const inviteLogin = el("input", {
    id: "invite-login", class: "field settings-grow", required: true, maxLength: 254,
    autocomplete: "off", placeholder: "Login or email", "aria-label": "Login or email",
  });
  const inviteRole = el("select", {
    id: "invite-role", class: "field settings-select", "aria-label": "Role",
  },
    el("option", { value: "viewer", text: "viewer" }),
    el("option", { value: "member", text: "member" }),
    el("option", { value: "admin", text: "admin" }));
  inviteRole.value = "member";
  const roleNote = el("span", { class: "settings-note", text: ROLE_NOTES.member });
  inviteRole.addEventListener("change", () => { roleNote.textContent = ROLE_NOTES[inviteRole.value]; });
  const inviteSend = el("button", { type: "submit", class: "btn btn-primary", text: "Send invite" });
  const inviteError = el("p", { class: "error", role: "alert", hidden: true });
  const inviteResult = el("div", { class: "settings-result stack", hidden: true });
  // A live region that stays in the page, so the result is announced when it appears.
  const inviteLive = el("div", { role: "status", "aria-live": "polite" }, inviteResult);
  const inviteStatus = el("span", { class: "key-copy-status", role: "status", "aria-live": "polite" });
  let inviteCopyTimer;
  const inviteCopies = [];
  // The one-time invite link is wiped when another invite is sent or the section goes away.
  wipeInvite = () => {
    clearTimeout(inviteCopyTimer);
    const selection = window.getSelection();
    for (let index = 0; index < (selection?.rangeCount || 0); index++) {
      if (selection.getRangeAt(index).intersectsNode(inviteResult)) {
        selection.removeAllRanges();
        break;
      }
    }
    inviteResult.querySelectorAll("code").forEach((node) => { node.textContent = ""; });
    inviteCopies.length = 0;
    inviteStatus.textContent = "";
    inviteResult.replaceChildren();
    inviteResult.hidden = true;
  };
  function showInviteResult(data) {
    wipeInvite();
    if (data?.added) {
      inviteResult.append(el("p", {
        text: "This login already has an account and was added to the workspace.",
      }));
    } else {
      if (typeof data?.invite_url !== "string" || !data.invite_url)
        throw new Error("Invite did not return a link");
      const value = el("code", { class: "key-value", text: data.invite_url });
      const copy = button("Copy invite link", async () => {
        try {
          await navigator.clipboard.writeText(value.textContent);
          if (!value.isConnected) return;
          copy.textContent = "Copied";
        } catch {
          if (!value.isConnected) return;
          const range = document.createRange();
          range.selectNodeContents(value);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          copy.textContent = /Mac|iPhone|iPad/.test(navigator.platform)
            ? "Press ⌘C to copy" : "Press Ctrl+C to copy";
        }
        inviteStatus.textContent = copy.textContent;
        clearTimeout(inviteCopyTimer);
        inviteCopyTimer = setTimeout(() => {
          inviteCopies.forEach(([node, text]) => { node.textContent = text; });
          inviteStatus.textContent = "";
        }, 2000);
      }, "secondary");
      inviteCopies.push([copy, "Copy invite link"]);
      inviteResult.append(
        el("p", {
          text: inviteText(),
        }),
        value, copy,
        el("p", {
          class: "muted",
          text: data.expires_at ? `Expires ${date(data.expires_at)}` : "",
        }),
      );
    }
    inviteResult.hidden = false;
    (inviteResult.querySelector("button") || inviteLogin).focus();
  }
  const inviteForm = el("form", { class: "settings-form", "aria-label": "Invite someone" },
    el("span", { class: "settings-label", text: "Invite someone" }),
    el("div", { class: "settings-row" }, inviteLogin, inviteRole, inviteSend),
    roleNote, inviteError, inviteLive, inviteStatus);
  inviteForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!inviteForm.reportValidity()) return;
    inviteError.hidden = true;
    wipeInvite();
    inviteSend.disabled = true;
    const left = leftCount;
    try {
      const data = await request(api("/invites"), "POST", {
        login: inviteLogin.value, role: inviteRole.value,
      });
      if (epoch !== version) return;
      if (left !== leftCount) {
        // The user left the section while this was sending: drop the link, just refresh.
        data.invite_url = null;
        await refresh();
        return;
      }
      showInviteResult(data);
      inviteLogin.value = "";
      try {
        await refresh();
      } catch (reason) {
        if (epoch === version) showError(content, reason);
      }
    } catch (reason) {
      if (epoch === version) failure(inviteError, reason);
    } finally {
      inviteSend.disabled = false;
    }
  });

  function confirmAction(title, text, actionLabel, onConfirm) {
    const { host, body, error } = dialog(title);
    const confirm = button(actionLabel, async () => {
      error.hidden = true;
      confirm.disabled = true;
      try {
        await onConfirm();
        if (epoch !== version) return;
        if (host.open) host.close();
        else await refresh();
      } catch (reason) {
        if (epoch === version && host.open) failure(error, reason);
        if (reason.name !== "AbortError") confirm.disabled = false;
      }
    }, "primary");
    body.append(
      el("p", { text }),
      el("div", { class: "inline" }, button("Cancel", () => host.close(), "secondary"), confirm));
    host.showModal();
    body.querySelector("button").focus();
  }

  function removeUser(user) {
    const keys = user.keys == null ? "unknown number of" : String(user.keys);
    confirmAction(
      `Remove ${user.name}?`,
      `Remove ${user.name}? ${keys} key${user.keys === 1 ? "" : "s"} will be revoked.`,
      "Remove",
      async () => {
        await request(`${api("/members")}/${encodeURIComponent(user.name)}`, "DELETE");
      });
  }

  async function patchUser(user, payload, { reload = true } = {}) {
    const data = await request(
      `${api("/members")}/${encodeURIComponent(user.name)}`, "PATCH", payload);
    if (data.signed_out) {
      location.assign("/login");
      return data;
    }
    if (data.user && typeof data.user === "object" && !Array.isArray(data.user))
      Object.assign(user, data.user);
    if (reload) await refresh();
    return data;
  }

  function roleSelect(user) {
    if (user.role === "owner") return el("span", { text: "owner" });
    const select = el("select", {
      class: "field", "aria-label": `Role for ${user.name}`,
    },
      el("option", { value: "viewer", text: "viewer" }),
      el("option", { value: "member", text: "member" }),
      el("option", { value: "admin", text: "admin" }));
    select.value = user.role;
    select.addEventListener("change", async () => {
      const next = select.value;
      if (next === user.role) return;
      const self = user.name === serverSession?.user;
      if (self) {
        const { host, body, error } = dialog("Change your role?");
        const confirm = button("Change role", async () => {
          error.hidden = true;
          confirm.disabled = true;
          try {
            await patchUser(user, { role: next });
          } catch (reason) {
            select.value = user.role;
            if (epoch === version && host.open) failure(error, reason);
            if (reason.name !== "AbortError") confirm.disabled = false;
          }
        }, "primary");
        body.append(
          el("p", { text: "Changing your own role signs you out if it succeeds." }),
          el("div", { class: "inline" },
            button("Cancel", () => {
              select.value = user.role;
              host.close();
            }, "secondary"),
            confirm));
        host.addEventListener("close", () => {
          if (select.value !== user.role && select.isConnected) select.value = user.role;
        }, { once: true });
        host.showModal();
        body.querySelector("button").focus();
        return;
      }
      try {
        await patchUser(user, { role: next });
      } catch (reason) {
        select.value = user.role;
        if (epoch === version) showError(content, reason);
      }
    });
    return select;
  }

  function identityField(user) {
    if (user.role === "owner") return user.identity || "—";
    const input = el("input", {
      class: "field", value: user.identity || "", maxLength: 256, autocomplete: "off",
      "aria-label": `Identity for ${user.name}`,
    });
    input.addEventListener("change", async () => {
      const value = input.value.trim() === "" ? null : input.value;
      if (value === user.identity) return;
      try {
        await patchUser(user, { identity: value }, { reload: false });
        if (input.isConnected) input.value = user.identity || "";
      } catch (reason) {
        input.value = user.identity || "";
        if (epoch === version) showError(content, reason);
      }
    });
    return input;
  }

  function signInLabel(user) {
    return user.password_set ? "password" : user.invite_pending ? "invite pending" : "—";
  }

  function renderInvites(invites) {
    if (!invites.length) {
      invitesContent.replaceChildren(
        el("p", { class: "muted", text: "No pending invites." }));
      return;
    }
    const inviteColumns = ["Login", "Role", "Expires", "Invited by", "Actions"];
    const rows = invites.map((invite) => {
      const values = [
        invite.login,
        typeof invite.role === "string" ? invite.role : "—",
        invite.expires_at ? date(invite.expires_at) : "—",
        typeof invite.invited_by === "string" && invite.invited_by ? invite.invited_by : "—",
        button("Revoke", () => revokeInvite(invite), "secondary"),
      ];
      return el("tr", { role: "row" }, ...values.map((value, index) =>
        el("td", { role: "cell", "data-label": inviteColumns[index] },
          value == null ? "—" : value)));
    });
    invitesContent.replaceChildren(
      el("table", { class: "keys-table", role: "table", "aria-label": "Pending invites" },
        el("thead", { role: "rowgroup" }, el("tr", { role: "row" },
          ...inviteColumns.map((text) => el("th", { role: "columnheader", scope: "col", text })))),
        el("tbody", { role: "rowgroup" }, ...rows)));
  }

  function revokeInvite(invite) {
    confirmAction(
      `Revoke invite for ${invite.login}?`,
      `Revoke the pending invite for ${invite.login}?`,
      "Revoke",
      async () => {
        await request(`${api("/invites")}/${encodeURIComponent(invite.login)}`, "DELETE");
      });
  }

  function renderUsage(data) {
    if (!data || data.limits === null) {
      usageBox.hidden = true;
      usageBox.replaceChildren();
      planNote.hidden = true;
      return;
    }
    planNote.hidden = typeof data.plan !== "string" || !data.plan;
    planNote.textContent = planNote.hidden ? "" : `plan: ${data.plan}`;
    // Meters are visual only; they warn at the same 80% and 100% as the usage banners.
    const meter = (label, used, limit) => {
      if (!isNumber(used) || !isNumber(limit) || limit <= 0) return null;
      const share = Math.min(100, Math.max(0, Math.round((100 * used) / limit)));
      const tone = used >= limit ? " danger" : used >= 0.8 * limit ? " warn" : "";
      const fill = el("span");
      fill.style.width = `${share}%`;
      return el("div", {
        class: `usage-meter${tone}`, role: "meter", "aria-label": `${label} used`,
        "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(share),
      }, fill);
    };
    const pair = (label, value, bar) =>
      el("div", {}, el("dt", { text: label }), el("dd", {}, value, bar));
    usageBox.hidden = false;
    usageBox.replaceChildren(
      el("h3", { class: "eyebrow", text: "Usage" }),
      el("dl", { class: "usage-tiles" },
        pair("Storage", `${formatGb(data.storage?.used)} of ${formatGb(data.storage?.limit)}`,
          meter("Storage", data.storage?.used, data.storage?.limit)),
        pair("Daily uploads", `${formatGb(data.uploads_today?.used)} of ${formatGb(data.uploads_today?.limit)}`,
          meter("Daily uploads", data.uploads_today?.used, data.uploads_today?.limit)),
        pair("Requests per minute", formatLimitCount(data.requests_per_minute?.limit)),
        pair("People", `${data.people?.used ?? "—"} of ${formatLimitCount(data.people?.limit)}`,
          meter("People", data.people?.used, data.people?.limit)),
      ),
    );
  }

  async function refresh() {
    const sequence = ++refreshSequence;
    const [response, invitesResponse, usageResponse] = await Promise.all([
      fetch(api("/members"), { signal, credentials: "same-origin" }),
      fetch(api("/invites"), { signal, credentials: "same-origin" }),
      fetch(api("/usage"), { signal, credentials: "same-origin" }),
    ]);
    if (epoch !== version || sequence !== refreshSequence || disposed) return;
    if (response.status === 404) {
      throw new Error("This workspace's people are no longer available to you.");
    }
    if (response.status === 401 || invitesResponse.status === 401) {
      dispose();
      location.assign("/login");
      return;
    }
    const data = await response.json().catch(() => null);
    if (epoch !== version || sequence !== refreshSequence || disposed) return;
    if (!response.ok) throw new Error(
      (typeof data?.error === "string" && data.error) || `Could not load users (${response.status})`);
    if (!Array.isArray(data?.users) || data.users.some((user) =>
      user === null || typeof user !== "object" || Array.isArray(user) ||
      typeof user.name !== "string" || typeof user.role !== "string"))
      throw new Error(`Could not load users (${response.status})`);
    const rows = data.users.map((user) => {
      const owner = user.role === "owner";
      const values = [
        user.name,
        roleSelect(user),
        identityField(user),
        signInLabel(user),
        user.keys == null ? "–" : String(user.keys),
        user.runs == null ? "–" : String(user.runs),
        el("div", { class: "team-actions" },
          // Firebase and OIDC members sign in at /login; the server refuses a re-invite there.
          owner || user.name === data.me || externalAuth(serverSession)
            ? null
            : button("Invite link", () => inviteUser(user), "secondary"),
          owner ? null : button("Remove", () => removeUser(user), "secondary")),
      ];
      return el("tr", { role: "row" }, ...values.map((value, index) =>
        el("td", { role: "cell", "data-label": columns[index] }, value == null ? "–" : value)));
    });
    content.replaceChildren(el("table", { class: "keys-table", role: "table", "aria-label": "Users" },
      el("thead", { role: "rowgroup" }, el("tr", { role: "row" },
        ...columns.map((text) => el("th", { role: "columnheader", scope: "col", text })))),
      el("tbody", { role: "rowgroup" }, ...rows)));
    let invites = [];
    if (invitesResponse.ok) {
      const invitesData = await invitesResponse.json().catch(() => null);
      if (Array.isArray(invitesData?.invites))
        invites = invitesData.invites.filter(
          (invite) => invite && typeof invite.login === "string" && invite.login);
    }
    if (epoch !== version || sequence !== refreshSequence || disposed) return;
    renderInvites(invites);
    cards.members.aside.replaceChildren(el("span", {
      class: "settings-meta",
      text: `${data.users.length} member${data.users.length === 1 ? "" : "s"} · ${invites.length} invited`,
    }));
    if (usageResponse.ok) {
      const usage = await usageResponse.json().catch(() => null);
      if (epoch !== version || sequence !== refreshSequence || disposed) return;
      renderUsage(usage);
    } else {
      renderUsage(null);
    }
    try {
      await refreshActivity(true);
    } catch (reason) {
      if (reason.name === "AbortError") return;
      if (epoch === version && sequence === refreshSequence)
        showError(activityStatus, reason);
    }
  }

  function renderActivity(events, append) {
    const rows = events.map((event) => {
      const values = [
        date(event.ts), event.actor || "—", event.action || "—",
        event.target == null || event.target === "" ? "—" : String(event.target),
        event.client == null || event.client === "" ? "—" : String(event.client),
      ];
      return el("tr", { role: "row" }, ...values.map((value, index) =>
        el("td", { role: "cell", "data-label": activityColumns[index] }, value)));
    });
    if (!append) {
      activity.replaceChildren(el("table", { class: "keys-table", role: "table", "aria-label": "Activity" },
        el("thead", { role: "rowgroup" }, el("tr", { role: "row" },
          ...activityColumns.map((text) => el("th", { role: "columnheader", scope: "col", text })))),
        el("tbody", { role: "rowgroup" })));
    }
    const tbody = activity.querySelector("tbody");
    if (!tbody) return;
    tbody.append(...rows);
    if (events.length) oldestTs = events[events.length - 1].ts;
  }

  async function refreshActivity(reset) {
    const limit = 200;
    if (reset) activitySequence += 1;
    const sequence = activitySequence;
    const query = new URLSearchParams({ limit: String(limit) });
    if (!reset && oldestTs) query.set("before", oldestTs);
    const response = await fetch(`${api("/audit")}?${query}`, { signal, credentials: "same-origin" });
    if (epoch !== version || disposed || sequence !== activitySequence) return false;
    if (response.status === 401) {
      dispose();
      location.assign("/login");
      throw new DOMException("Redirecting to login", "AbortError");
    }
    if (!response.ok) {
      showError(activityStatus, new Error(
        `Could not load activity (${response.status})`));
      return false;
    }
    const data = await response.json().catch(() => null);
    if (epoch !== version || disposed || sequence !== activitySequence) return false;
    if (!Array.isArray(data?.events)) {
      showError(activityStatus, new Error(`Could not load activity (${response.status})`));
      return false;
    }
    activityStatus.replaceChildren();
    if (reset) oldestTs = null;
    renderActivity(data.events, !reset);
    loadOlder.disabled = data.events.length < limit;
    return true;
  }

  const loadOlder = button("Load older", async () => {
    if (loadingOlder || !oldestTs) return;
    const started = activitySequence;
    loadingOlder = true;
    loadOlder.disabled = true;
    try {
      const success = await refreshActivity(false);
      if (!success && epoch === version && activitySequence === started)
        loadOlder.disabled = false;
    } catch (reason) {
      if (reason.name === "AbortError") return;
      if (epoch === version && activitySequence === started) {
        showError(activityStatus, reason);
        loadOlder.disabled = false;
      }
    } finally {
      loadingOlder = false;
    }
  }, "secondary");

  function inviteUser(user) {
    const { host, body, error, copyCode } = dialog(`Invite ${user.name}?`);
    const confirm = button("Create invite link", async () => {
      error.hidden = true;
      confirm.disabled = true;
      const left = leftCount;
      try {
        const data = await request(
          `${api("/members")}/${encodeURIComponent(user.name)}/invite`, "POST", {});
        if (epoch !== version) return;
        if (left !== leftCount) {
          // The user left the section while this was sending: drop the link, just refresh.
          data.invite_url = null;
          await refresh();
          return;
        }
        presentInvite(data, host, body, copyCode);
      } catch (reason) {
        if (epoch === version && host.open) failure(error, reason);
        if (reason.name !== "AbortError") confirm.disabled = false;
      }
    }, "primary");
    body.append(
      // Never shown with Firebase: the row has no "Invite link" there.
      el("p", { text: "This signs them out and clears their password." }),
      el("div", { class: "inline" }, button("Cancel", () => host.close(), "secondary"), confirm));
    host.showModal();
    body.querySelector("button").focus();
  }

  function renameCurrentWorkspace() {
    const { host, body, error } = dialog("Rename workspace");
    const name = el("input", {
      id: "rename-ws-name", class: "field", required: true, maxLength: 256,
      autocomplete: "off", value: (workspaceName?.get() || "").trim(),
    });
    const save = el("button", { type: "submit", class: "btn btn-primary", text: "Save" });
    const form = el("form", { class: "stack" },
      el("label", { class: "field-label", htmlFor: name.id, text: "Name" }), name,
      el("div", { class: "inline" }, button("Cancel", () => host.close(), "secondary"), save));
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.hidden = true;
      save.disabled = true;
      try {
        const data = await request(api(""), "PATCH", { name: name.value.trim() });
        if (typeof data.name === "string" && data.name) workspaceName?.set(data.name);
        host.close();
      } catch (reason) {
        if (epoch === version && host.open) failure(error, reason);
        if (reason.name !== "AbortError") save.disabled = false;
      }
    });
    body.append(form);
    host.showModal();
    name.focus();
    name.select();
  }

  const planNote = el("span", { class: "settings-meta", hidden: true });
  cards.workspace.aside.append(planNote);
  if (workspaceName && workspaceCan(serverSession).rename)
    cards.workspace.aside.prepend(button("Rename", renameCurrentWorkspace, "secondary"));
  cards.workspace.body.append(usageBox);
  cards.members.body.append(
    inviteForm,
    content,
    el("div", { class: "settings-section" },
      el("h3", { text: "Pending invites" }),
      invitesContent));
  cards.activity.body.append(
    activity,
    el("div", { class: "activity-toolbar" }, loadOlder, activityStatus));
  try {
    await refresh();
  } catch (reason) {
    if (epoch === version) showError(content, reason);
  }
  return dispose;
}

async function adminPage(version) {
  const signal = controller.signal;
  let disposed = false;
  let refreshSequence = 0;
  let freeLimits = null;
  let activeDialog;
  let usageSequence = 0;
  let usageCharts = [];
  const closeDialog = () => {
    activeDialog?.close();
  };
  // MetricChart holds a ResizeObserver and a theme listener: release them on re-render and leave.
  const destroyUsageCharts = () => {
    usageCharts.forEach((chart) => chart.destroy());
    usageCharts = [];
  };
  const dispose = () => {
    disposed = true;
    destroyUsageCharts();
    closeDialog();
  };
  cleanup = dispose;
  const crumb = document.querySelector(".breadcrumb");
  crumb.setAttribute("href", "/admin/");
  crumb.textContent = "agenticml / admin";
  const content = el("div", { class: "table-scroll" });
  const archivedTable = el("div", { class: "table-scroll" });
  const archivedSection = el("div", { class: "stack", hidden: true },
    el("div", { class: "heading" }, el("h2", { text: "Archived" })),
    archivedTable);
  const admins = el("div", { class: "table-scroll" });
  const activity = el("div", { class: "table-scroll" });
  const notice = el("p", { class: "muted", role: "status", "aria-live": "polite", hidden: true });
  const usageBody = el("div", { class: "stack" });
  const columns = ["Slug", "Name", "Status", "Plan", "Storage", "Uploads today", "People", "Members", "Created", "Actions"];
  const archivedColumns = ["Slug", "Name", "Plan", "Storage", "Archived", "Actions"];
  const adminColumns = ["Login", "Source", "Sign-in", "Actions"];
  const activityColumns = ["Time", "Actor", "Action", "Target", "Client"];

  async function write(url, method, payload) {
    const response = await fetch(url, {
      method,
      signal,
      credentials: "same-origin",
      headers: { "X-AgenticML-Request": "1", "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (epoch !== version) throw new DOMException("Route changed", "AbortError");
    if (response.status === 401) {
      dispose();
      location.assign("/login");
      throw new DOMException("Redirecting to login", "AbortError");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(
      (typeof data?.error === "string" && data.error) || `Request failed (${response.status})`);
    return data;
  }

  function dialog(title) {
    const previous = document.activeElement;
    const host = el("dialog", { class: "key-dialog", "aria-label": title });
    const body = el("div", { class: "stack" });
    const error = el("p", { class: "error", role: "alert", hidden: true });
    host.append(
      el("div", { class: "heading" },
        el("h2", { text: title }),
        button("Close", () => host.close(), "secondary")),
      body, error);
    host.addEventListener("keydown", (event) => {
      if (event.key === "Tab") trapTab(host, event);
    });
    host.addEventListener("close", () => {
      host.remove();
      if (activeDialog === host) activeDialog = null;
      if (epoch === version && !disposed)
        (previous?.isConnected ? previous : createButton).focus();
    }, { once: true });
    activeDialog = host;
    app.append(host);
    return { host, body, error };
  }

  function failure(error, reason) {
    if (reason.name === "AbortError") return;
    error.textContent = reason.message;
    error.hidden = false;
  }

  function patchUrl(slug) {
    return `${api("/admin/workspaces")}/${encodeURIComponent(slug)}`;
  }

  async function setStatus(workspace, status) {
    try {
      await write(patchUrl(workspace.slug), "PATCH", { status });
      await refresh();
    } catch (reason) {
      if (epoch === version) showError(content, reason);
    }
  }

  function parseLimitField(value) {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (!/^[0-9]+$/.test(trimmed)) throw new Error("limits must be non-negative integers or empty for unlimited");
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) throw new Error("limits must be non-negative integers or empty for unlimited");
    return parsed;
  }

  function fillLimitField(input, value) {
    input.value = value == null ? "" : String(value);
  }

  function editPlan(workspace) {
    const { host, body, error } = dialog("Edit plan");
    const plan = el("select", { id: "plan-ws-plan", class: "field" },
      el("option", { value: "free", text: "free" }),
      el("option", { value: "custom", text: "custom" }));
    plan.value = workspace.plan === "custom" ? "custom" : "free";
    const stored = workspace.limits && typeof workspace.limits === "object" && !Array.isArray(workspace.limits)
      ? workspace.limits : null;
    // A free workspace switched to custom starts from the free plan's numbers,
    // not from unlimited (empty fields).
    const current = stored ?? (workspace.plan !== "custom" ? freeLimits : null) ?? {};
    const storage = el("input", {
      id: "plan-ws-storage", class: "field", inputMode: "numeric", autocomplete: "off",
      placeholder: "unlimited",
    });
    const uploads = el("input", {
      id: "plan-ws-uploads", class: "field", inputMode: "numeric", autocomplete: "off",
      placeholder: "unlimited",
    });
    const requests = el("input", {
      id: "plan-ws-requests", class: "field", inputMode: "numeric", autocomplete: "off",
      placeholder: "unlimited",
    });
    const people = el("input", {
      id: "plan-ws-people", class: "field", inputMode: "numeric", autocomplete: "off",
      placeholder: "unlimited",
    });
    fillLimitField(storage, current.storage_bytes);
    fillLimitField(uploads, current.upload_bytes_per_day);
    fillLimitField(requests, current.requests_per_minute);
    fillLimitField(people, current.people);
    const customFields = el("div", { class: "stack" },
      el("label", { class: "field-label", htmlFor: storage.id, text: "Storage bytes" }), storage,
      el("label", { class: "field-label", htmlFor: uploads.id, text: "Upload bytes per day" }), uploads,
      el("label", { class: "field-label", htmlFor: requests.id, text: "Requests per minute" }), requests,
      el("label", { class: "field-label", htmlFor: people.id, text: "People" }), people);
    const syncCustom = () => {
      customFields.hidden = plan.value !== "custom";
    };
    plan.addEventListener("change", syncCustom);
    syncCustom();
    const save = el("button", { type: "submit", class: "btn btn-primary", text: "Save" });
    const form = el("form", { class: "stack" },
      el("label", { class: "field-label", htmlFor: plan.id, text: "Plan" }), plan,
      customFields, save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.hidden = true;
      save.disabled = true;
      try {
        const payload = { plan: plan.value };
        if (plan.value === "custom") {
          payload.limits = {
            storage_bytes: parseLimitField(storage.value),
            upload_bytes_per_day: parseLimitField(uploads.value),
            requests_per_minute: parseLimitField(requests.value),
            people: parseLimitField(people.value),
          };
        }
        await write(patchUrl(workspace.slug), "PATCH", payload);
        host.close();
        await refresh();
      } catch (reason) {
        failure(error, reason);
        if (reason.name !== "AbortError") save.disabled = false;
      }
    });
    body.append(form);
    host.showModal();
    plan.focus();
  }

  function renameWorkspace(workspace) {
    const isDefault = workspace.slug === "default";
    const { host, body, error } = dialog("Rename workspace");
    const name = el("input", {
      id: "rename-ws-name", class: "field", required: true, maxLength: 256,
      autocomplete: "off", value: workspace.name || workspace.slug,
    });
    const slug = el("input", {
      id: "rename-ws-slug", class: "field", required: true, maxLength: 40,
      pattern: "[a-z0-9][a-z0-9\\-]{0,39}", autocomplete: "off",
      value: workspace.slug, disabled: isDefault,
    });
    const save = el("button", { type: "submit", class: "btn btn-primary", text: "Save" });
    const form = el("form", { class: "stack" },
      el("label", { class: "field-label", htmlFor: name.id, text: "Name" }), name,
      el("label", { class: "field-label", htmlFor: slug.id, text: "Slug" }), slug,
      save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.hidden = true;
      save.disabled = true;
      const payload = { name: name.value.trim() };
      if (!isDefault) payload.slug = slug.value.trim();
      try {
        await write(patchUrl(workspace.slug), "PATCH", payload);
        host.close();
        await refresh();
      } catch (reason) {
        failure(error, reason);
        if (reason.name !== "AbortError") save.disabled = false;
      }
    });
    body.append(form);
    host.showModal();
    name.focus();
  }

  function say(text) {
    notice.textContent = text || "";
    notice.hidden = !text;
  }

  // After an action succeeded its dialog is closed: report a failed reload on the page.
  async function refreshAfterAction() {
    try {
      await refresh();
    } catch (reason) {
      if (epoch === version && !disposed) showError(content, reason);
    }
  }

  function addServerAdmin() {
    const { host, body, error } = dialog("Add server admin");
    const login = el("input", {
      id: "new-admin-login", class: "field", required: true, maxLength: 254,
      autocomplete: "off",
    });
    const save = el("button", { type: "submit", class: "btn btn-primary", text: "Add" });
    const form = el("form", { class: "stack" },
      el("label", { class: "field-label", htmlFor: login.id, text: "Email or login" }), login,
      el("p", {
        class: "muted",
        text: externalAuth(serverSession)
          ? "If no account exists for this email, one is created; it is linked when they first sign in."
          : "The account must already exist.",
      }),
      save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.hidden = true;
      save.disabled = true;
      let data;
      try {
        data = await write(api("/admin/server-admins"), "POST", { login: login.value.trim() });
      } catch (reason) {
        failure(error, reason);
        if (reason.name !== "AbortError") save.disabled = false;
        return;
      }
      host.close();
      say(data?.account_created
        ? `Created an account for ${data.server_admin?.login} and made it a server admin; it is linked when they first sign in.`
        : `${data?.server_admin?.login} is now a server admin.`);
      await refreshAfterAction();
    });
    body.append(form);
    host.showModal();
    login.focus();
  }

  function removeServerAdmin(admin) {
    const { host, body, error } = dialog(`Remove ${admin.login}?`);
    const confirm = button("Remove", async () => {
      error.hidden = true;
      confirm.disabled = true;
      let data;
      try {
        data = await write(
          `${api("/admin/server-admins")}/${encodeURIComponent(admin.login)}`, "DELETE");
      } catch (reason) {
        failure(error, reason);
        if (reason.name !== "AbortError") confirm.disabled = false;
        return;
      }
      host.close();
      if (admin.login === serverSession?.user) {
        // The page can no longer load: this account is not a server admin now.
        dispose();
        location.assign("/workspaces");
        return;
      }
      say(`${data?.removed ?? admin.login} is no longer a server admin.`);
      await refreshAfterAction();
    }, "primary");
    body.append(
      el("p", {
        text: "They lose server admin on their next request. An email still on the admin email list gets it back at its next sign-in.",
      }),
      el("div", { class: "inline" }, button("Cancel", () => host.close(), "secondary"), confirm));
    host.showModal();
    body.querySelector("button")?.focus();
  }

  function archiveWorkspace(workspace) {
    const { host, body, error } = dialog(`Archive ${workspace.slug}?`);
    const confirm = button("Archive", async () => {
      error.hidden = true;
      confirm.disabled = true;
      try {
        await write(`${patchUrl(workspace.slug)}/archive`, "POST", {});
      } catch (reason) {
        failure(error, reason);
        if (reason.name !== "AbortError") confirm.disabled = false;
        return;
      }
      host.close();
      say(`Archived ${workspace.slug}.`);
      await refreshAfterAction();
    }, "primary");
    body.append(
      el("p", {
        text: "Nobody can open or sync to it until it is restored. Its data is kept.",
      }),
      el("div", { class: "inline" }, button("Cancel", () => host.close(), "secondary"), confirm));
    host.showModal();
    body.querySelector("button")?.focus();
  }

  async function restoreWorkspace(workspace) {
    try {
      await write(`${patchUrl(workspace.slug)}/restore`, "POST", {});
    } catch (reason) {
      if (epoch === version && !disposed) showError(archivedTable, reason);
      return;
    }
    say(`Restored ${workspace.slug}; it is suspended until you resume it.`);
    await refreshAfterAction();
  }

  function signinCell(admin) {
    switch (admin.signin) {
      case "firebase": return "Firebase";
      case "oidc": return "OIDC";
      case "identity": return "Identity proxy";
      case "password": return "Password";
      default: return chip("pending", "warn");
    }
  }

  function renderServerAdmins(rows) {
    if (!rows.length) {
      admins.replaceChildren(el("p", { class: "muted", text: "No server admins." }));
      return;
    }
    const lines = rows.map((admin) => {
      const values = [
        admin.login,
        chip(admin.source === "list" ? "list" : "manual", admin.source === "list" ? "ok" : ""),
        signinCell(admin),
        el("div", { class: "team-actions" },
          button("Remove", () => removeServerAdmin(admin), "secondary")),
      ];
      return el("tr", { role: "row" }, ...values.map((value, index) =>
        el("td", { role: "cell", "data-label": adminColumns[index] }, value)));
    });
    admins.replaceChildren(el("table", { class: "keys-table", role: "table", "aria-label": "Server admins" },
      el("thead", { role: "rowgroup" }, el("tr", { role: "row" },
        ...adminColumns.map((text) => el("th", { role: "columnheader", scope: "col", text })))),
      el("tbody", { role: "rowgroup" }, ...lines)));
  }

  function createWorkspace() {
    const { host, body, error } = dialog("New workspace");
    const slug = el("input", {
      id: "new-ws-slug", class: "field", required: true, maxLength: 40,
      pattern: "[a-z0-9][a-z0-9\\-]{0,39}", autocomplete: "off",
    });
    const name = el("input", {
      id: "new-ws-name", class: "field", required: true, maxLength: 256,
      autocomplete: "off",
    });
    const owner = el("input", {
      id: "new-ws-owner", class: "field", required: true, maxLength: 254,
      autocomplete: "off",
    });
    const save = el("button", { type: "submit", class: "btn btn-primary", text: "Create" });
    const form = el("form", { class: "stack" },
      el("label", { class: "field-label", htmlFor: slug.id, text: "Slug" }), slug,
      el("label", { class: "field-label", htmlFor: name.id, text: "Name" }), name,
      el("label", { class: "field-label", htmlFor: owner.id, text: "Owner login" }), owner,
      el("p", {
        class: "muted",
        text: "If no account exists for this email, one is created; it is linked when they first sign in.",
      }),
      save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.hidden = true;
      save.disabled = true;
      try {
        const data = await write(api("/admin/workspaces"), "POST", {
          slug: slug.value.trim(), name: name.value.trim(), owner: owner.value.trim(),
        });
        host.close();
        say(data?.owner_created
          ? `Created an account for ${owner.value.trim().toLowerCase()}; it is linked when they first sign in.`
          : "");
        await refresh();
      } catch (reason) {
        failure(error, reason);
        if (reason.name !== "AbortError") save.disabled = false;
      }
    });
    body.append(form);
    host.showModal();
    slug.focus();
  }

  function renderActivity(events) {
    if (!events.length) {
      activity.replaceChildren(el("p", { class: "muted", text: "No activity yet." }));
      return;
    }
    const rows = events.map((event) => {
      const values = [
        date(event.ts), event.actor || "—", event.action || "—",
        event.target == null || event.target === "" ? "—" : String(event.target),
        event.client == null || event.client === "" ? "—" : String(event.client),
      ];
      return el("tr", { role: "row" }, ...values.map((value, index) =>
        el("td", { role: "cell", "data-label": activityColumns[index] }, value)));
    });
    activity.replaceChildren(el("table", { class: "keys-table", role: "table", "aria-label": "Activity" },
      el("thead", { role: "rowgroup" }, el("tr", { role: "row" },
        ...activityColumns.map((text) => el("th", { role: "columnheader", scope: "col", text })))),
      el("tbody", { role: "rowgroup" }, ...rows)));
  }

  const DAY_MS = 86400000;
  const usageDate = (step) => new Date(Math.round(step) * DAY_MS).toLocaleDateString(
    "en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  function renderUsage(data) {
    const totals = data?.totals;
    if (totals === null || typeof totals !== "object" || Array.isArray(totals))
      throw new Error("Could not load usage");
    const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
    const tile = (label, value, note) => el("div", {},
      el("dt", { text: label }),
      el("dd", {}, value, note ? el("span", { class: "usage-note", text: note }) : null));
    const history = (Array.isArray(data.history) ? data.history : [])
      .filter((row) => row !== null && typeof row === "object" && typeof row.day === "string");
    const tiles = el("dl", { class: "usage-tiles" },
      tile("Accounts", String(number(totals.accounts)), `+${number(totals.new_accounts_7d)} in 7 days`),
      tile("Active users", String(number(totals.active_7d)),
        `1 day: ${number(totals.active_1d)} · 30 days: ${number(totals.active_30d)}`),
      tile("Workspaces", String(number(totals.workspaces_active)),
        `${number(totals.workspaces_suspended)} suspended · ${number(totals.workspaces_archived)} archived`),
      tile("Storage", formatGb(number(totals.stored_bytes)),
        `Uploads today: ${formatGb(number(totals.upload_bytes_today))}`),
      tile("Runs", String(number(totals.runs))));
    destroyUsageCharts();
    if (history.length < 2) {
      usageBody.replaceChildren(tiles,
        el("p", { class: "muted", text: "Growth charts appear after two daily snapshots." }));
      return;
    }
    const specs = [
      { title: "Accounts", key: "accounts", value: (row) => number(row.accounts) },
      { title: "Active users (7 days)", key: "active_7d", value: (row) => number(row.active_7d) },
      { title: "Storage (GB)", key: "stored_bytes", value: (row) => number(row.stored_bytes) / 1e9 },
    ];
    const canvases = specs.map((spec) => ({
      spec,
      canvas: el("canvas", { "aria-label": `${spec.title} by day` }),
    }));
    usageBody.replaceChildren(tiles,
      el("div", { class: "chart-grid" }, ...canvases.map(({ spec, canvas }) =>
        el("div", { class: "card chart-card" },
          el("header", {}, el("h3", { text: spec.title })),
          el("div", { class: "chart-host" }, canvas)))));
    for (const { spec, canvas } of canvases) {
      const points = history.map((row) => ({
        step: Date.parse(`${row.day}T00:00:00Z`) / DAY_MS, value: spec.value(row),
      })).filter((point) => Number.isFinite(point.step));
      usageCharts.push(new MetricChart(canvas, {
        runs: [{ id: spec.key }],
        metrics: { [spec.key]: { [spec.key]: points } },
        activeMetric: spec.key,
        compact: true,
        xFormat: usageDate,
      }));
    }
  }

  // Loaded on its own: a failure here shows in this section only.
  async function loadUsage() {
    const sequence = ++usageSequence;
    const current = () => epoch === version && sequence === usageSequence && !disposed;
    try {
      const response = await fetch(api("/admin/stats"), { signal, credentials: "same-origin" });
      if (!current()) return;
      if (response.status === 401) {
        dispose();
        location.assign("/login");
        return;
      }
      const data = await response.json().catch(() => null);
      if (!current()) return;
      if (!response.ok) throw new Error(
        (typeof data?.error === "string" && data.error) || `Could not load usage (${response.status})`);
      renderUsage(data);
    } catch (reason) {
      if (!current()) return;
      destroyUsageCharts();
      showError(usageBody, reason);
    }
  }

  async function refresh() {
    const sequence = ++refreshSequence;
    loadUsage();
    const [listResponse, auditResponse, adminsResponse] = await Promise.all([
      fetch(api("/admin/workspaces"), { signal, credentials: "same-origin" }),
      fetch(`${api("/admin/audit")}?${new URLSearchParams({ limit: "200" })}`, {
        signal, credentials: "same-origin",
      }),
      fetch(api("/admin/server-admins"), { signal, credentials: "same-origin" }),
    ]);
    if (epoch !== version || sequence !== refreshSequence || disposed) return;
    if (listResponse.status === 401 || auditResponse.status === 401 || adminsResponse.status === 401) {
      dispose();
      location.assign("/login");
      return;
    }
    const data = await listResponse.json().catch(() => null);
    if (epoch !== version || sequence !== refreshSequence || disposed) return;
    if (!listResponse.ok) throw new Error(
      (typeof data?.error === "string" && data.error) || `Could not load workspaces (${listResponse.status})`);
    if (!Array.isArray(data?.workspaces) || data.workspaces.some((row) =>
      row === null || typeof row !== "object" || Array.isArray(row) ||
      typeof row.slug !== "string" || typeof row.name !== "string" ||
      typeof row.status !== "string"))
      throw new Error(`Could not load workspaces (${listResponse.status})`);
    freeLimits = data.free_limits && typeof data.free_limits === "object" && !Array.isArray(data.free_limits)
      ? data.free_limits : null;
    const rows = data.workspaces.filter((workspace) => !workspace.archived_at).map((workspace) => {
      const isDefault = workspace.slug === "default";
      const values = [
        workspace.slug,
        workspace.name,
        chip(workspace.status, workspace.status === "active" ? "ok" : "warn"),
        workspace.plan || "free",
        formatGb(workspace.stored_bytes ?? 0),
        formatGb(workspace.uploads_today ?? 0),
        workspace.people == null ? "—" : String(workspace.people),
        workspace.members == null ? "—" : String(workspace.members),
        date(workspace.created_at),
        el("div", { class: "team-actions" },
          button("Rename", () => renameWorkspace(workspace), "secondary"),
          button("Plan", () => editPlan(workspace), "secondary"),
          button(
            workspace.status === "suspended" ? "Resume" : "Suspend",
            () => setStatus(
              workspace, workspace.status === "suspended" ? "active" : "suspended"),
            "secondary",
            { disabled: isDefault },
          ),
          ...(isDefault ? [] : [button("Archive", () => archiveWorkspace(workspace), "secondary")])),
      ];
      return el("tr", { role: "row" }, ...values.map((value, index) =>
        el("td", { role: "cell", "data-label": columns[index] }, value)));
    });
    content.replaceChildren(el("table", { class: "keys-table", role: "table", "aria-label": "Workspaces" },
      el("thead", { role: "rowgroup" }, el("tr", { role: "row" },
        ...columns.map((text) => el("th", { role: "columnheader", scope: "col", text })))),
      el("tbody", { role: "rowgroup" }, ...rows)));
    const archived = data.workspaces.filter((workspace) => workspace.archived_at);
    archivedSection.hidden = archived.length === 0;
    if (archived.length) {
      const archivedRows = archived.map((workspace) => {
        const values = [
          workspace.slug,
          workspace.name,
          workspace.plan || "free",
          formatGb(workspace.stored_bytes ?? 0),
          date(workspace.archived_at),
          el("div", { class: "team-actions" },
            button("Restore", () => restoreWorkspace(workspace), "secondary")),
        ];
        return el("tr", { role: "row" }, ...values.map((value, index) =>
          el("td", { role: "cell", "data-label": archivedColumns[index] }, value)));
      });
      archivedTable.replaceChildren(el("table", {
        class: "keys-table", role: "table", "aria-label": "Archived workspaces" },
      el("thead", { role: "rowgroup" }, el("tr", { role: "row" },
        ...archivedColumns.map((text) => el("th", { role: "columnheader", scope: "col", text })))),
      el("tbody", { role: "rowgroup" }, ...archivedRows)));
    } else archivedTable.replaceChildren();
    const adminData = await adminsResponse.json().catch(() => null);
    if (epoch !== version || sequence !== refreshSequence || disposed) return;
    if (adminsResponse.ok && Array.isArray(adminData?.server_admins) &&
        adminData.server_admins.every((row) => row !== null && typeof row === "object" &&
          typeof row.login === "string"))
      renderServerAdmins(adminData.server_admins);
    else showError(admins, new Error(
      (typeof adminData?.error === "string" && adminData.error) ||
      `Could not load server admins (${adminsResponse.status})`));
    if (auditResponse.ok) {
      const audit = await auditResponse.json().catch(() => null);
      if (epoch !== version || sequence !== refreshSequence || disposed) return;
      renderActivity(Array.isArray(audit?.events) ? audit.events : []);
    } else {
      const audit = await auditResponse.json().catch(() => null);
      if (epoch !== version || sequence !== refreshSequence || disposed) return;
      showError(activity, new Error(
        (typeof audit?.error === "string" && audit.error) ||
        `Could not load activity (${auditResponse.status})`));
    }
  }

  const createButton = button("New workspace", createWorkspace, "primary");
  app.replaceChildren(el("div", { class: "workspace stack" },
    el("div", { class: "heading" },
      el("h1", { text: "Admin" }),
      el("div", { class: "inline" },
        createButton)),
    notice,
    el("div", { class: "stack" },
      el("div", { class: "heading" }, el("h2", { text: "Usage" })),
      usageBody),
    content,
    archivedSection,
    el("div", { class: "stack" },
      el("div", { class: "heading" },
        el("h2", { text: "Server admins" }),
        button("Add server admin", addServerAdmin, "primary")),
      admins),
    el("div", { class: "stack" },
      el("div", { class: "heading" }, el("h2", { text: "Activity" })),
      activity)));
  try {
    await refresh();
  } catch (reason) {
    dispose();
    if (epoch === version) cleanup = () => {};
    throw reason;
  }
}

const SETTINGS_PATH = /^\/settings(?:\/([^/?#]*))?\/?$/;
// A malformed % sequence in the hash must not throw; it just names no section.
function sectionName(raw) {
  try {
    return decodeURIComponent(raw || "");
  } catch {
    return "";
  }
}
// Cards the signed-in role can open, in page order.
function settingsSections(session) {
  const can = workspaceCan(session);
  return [
    { id: "account", label: "Account", title: "Your account", allowed: true },
    { id: "workspace", label: "Workspace", title: "Workspace", allowed: can.users },
    { id: "members", label: "Members", title: "Members", allowed: can.users },
    { id: "keys", label: "API keys", title: "API keys", allowed: can.own_keys },
    { id: "activity", label: "Activity", title: "Activity", allowed: can.audit },
  ].filter((section) => section.allowed);
}
function settingsCard(id, title) {
  const heading = el("h2", { id: `settings-h-${id}`, tabindex: "-1", text: title });
  const aside = el("div", { class: "settings-aside" });
  const body = el("div", { class: "settings-body" });
  const section = el("section", {
    id: `settings-${id}`, class: "settings-card", "aria-labelledby": heading.id,
  }, el("div", { class: "settings-head" }, heading, aside), body);
  return { section, heading, aside, body };
}
// The mounted Settings page, so a section change only scrolls instead of refetching.
let settingsView = null;
async function settingsPage(version, requested) {
  await sessionReady;
  if (version !== epoch) return;
  if (!serverMode || !currentWorkspaceSlug()) {
    // Local `agenticml ui` has no accounts, so no Settings.
    history.replaceState(null, "", "#/");
    markRoute("/");
    await home(version);
    return;
  }
  const session = serverSession;
  const sections = settingsSections(session);
  const ids = sections.map((section) => section.id);
  const cards = {};
  for (const section of sections) cards[section.id] = settingsCard(section.id, section.title);
  const links = sections.map((section) => el("a", {
    href: `#/settings/${section.id}`, "data-section": section.id, text: section.label,
    // The hash does not change on the current item, so scroll to its card here.
    onclick: (event) => {
      // Modified clicks (new tab, new window) keep their browser behaviour.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      if (event.currentTarget.hasAttribute("aria-current")) {
        event.preventDefault();
        show(section.id);
      }
    },
  }));
  const workspaceRow = sessionWorkspaces(session).find((row) => row.slug === currentWorkspaceSlug());
  const workspaceName = typeof workspaceRow?.name === "string" && workspaceRow.name
    ? workspaceRow.name : currentWorkspaceSlug();

  // Account: today's Account dialog body.
  const account = accountDetails(session, { card: true });
  cards.account.body.append(
    ...[account.identity, account.switcher, ...account.password].filter(Boolean));
  if (session.via !== "proxy")
    cards.account.aside.append(button("Sign out", signOut, "secondary"));
  // A rename shows at once in every place that names this workspace.
  function applyWorkspaceName(name) {
    if (workspaceRow) workspaceRow.name = name;
    page.querySelector(".settings-ws-name").textContent = name;
    page.querySelector(".settings-header .eyebrow").textContent = `Workspace · ${name}`;
    for (const node of page.querySelectorAll(".settings-row-name[data-slug]"))
      if (node.dataset.slug === currentWorkspaceSlug()) node.textContent = name;
  }
  // Workspace: name and slug here, the plan and usage tiles from the team mount.
  if (cards.workspace)
    cards.workspace.body.append(el("div", { class: "settings-row" },
      el("span", { class: "settings-ws-name", text: workspaceName }),
      el("span", { class: "settings-meta", text: `slug ${currentWorkspaceSlug()}` })));

  const page = el("div", { class: "settings-page" },
    el("div", { class: "settings-header" },
      el("span", { class: "eyebrow", text: `Workspace · ${workspaceName}` }),
      el("h1", { text: "Settings" }),
      el("p", { text: "Your account, this workspace's people and its API keys." })),
    el("div", { class: "settings-layout" },
      el("nav", { class: "settings-nav", "aria-label": "Settings" },
        el("div", {}, ...links)),
      el("div", { class: "settings-col" }, ...sections.map((section) => cards[section.id].section))));

  let active = "account";
  // Set by any pointer, key, wheel or touch input; cleared when a section is chosen.
  let moved = false;
  const markMoved = () => { moved = true; };
  const movedEvents = ["pointerdown", "keydown", "wheel", "touchmove"];
  movedEvents.forEach((type) => window.addEventListener(type, markMoved, { capture: true, passive: true }));
  // Marks the section in the nav at once; the scroll waits until the cards are loaded.
  function select(id) {
    moved = false;
    active = ids.includes(id) ? id : "account";
    if (id && active !== id) history.replaceState(null, "", `#/settings/${active}`);
    for (const link of links) {
      if (link.dataset.section === active) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  }
  function reveal() {
    const card = cards[active];
    card.heading.focus({ preventScroll: true });
    if (active === "account") {
      window.scrollTo(0, 0);
      return;
    }
    // Clear the sticky top bar, which wraps to several rows on narrow screens.
    const bar = document.querySelector(".topbar")?.offsetHeight || 0;
    window.scrollTo(0, window.scrollY + card.section.getBoundingClientRect().top - bar - 16);
  }
  function show(id) {
    select(id);
    reveal();
  }

  const disposers = [];
  const dispose = () => {
    if (settingsView?.page === page) settingsView = null;
    movedEvents.forEach((type) => window.removeEventListener(type, markMoved, { capture: true }));
    disposers.splice(0).forEach((fn) => fn());
  };
  cleanup = dispose;
  app.replaceChildren(page);
  settingsView = {
    page, show,
    // A one-time key or invite link must not survive navigation inside Settings.
    closeDialogs: () => disposers.forEach((fn) => fn.closeDialog?.()),
  };
  select(requested);
  // A section whose request fails shows its error in place; the other cards keep working.
  const mounts = [];
  if (cards.keys) mounts.push(mountKeys(cards.keys, version, disposers));
  if (cards.workspace)
    mounts.push(mountTeam(
      { workspace: cards.workspace, members: cards.members, activity: cards.activity },
      version, disposers,
      {
        get: () => workspaceRow?.name || currentWorkspaceSlug(),
        set: applyWorkspaceName,
      }));
  await Promise.all(mounts);
  if (epoch !== version) dispose();
  else if (settingsView?.page === page) {
    if (active !== "account" && !moved && !document.querySelector("dialog[open]")) reveal();
    // Every card has loaded and the deferred scroll is done.
    page.dataset.loaded = "true";
  }
}

// Top bar state: the breadcrumb and the Settings link follow the current page.
function markRoute(hash) {
  const settings = SETTINGS_PATH.test(hash);
  const crumb = document.querySelector(".breadcrumb");
  crumb.setAttribute("href", "#/");
  crumb.textContent = settings ? "agenticml / settings" : "agenticml / runs";
  const link = document.querySelector("#nav-settings");
  if (settings) link.setAttribute("aria-current", "page");
  else link.removeAttribute("aria-current");
}
const LEGACY_ROUTES = { "/keys": "/settings/keys", "/team": "/settings/members" };
async function route() {
  let hash = location.hash.slice(1) || "/";
  if (LEGACY_ROUTES[hash] && !isAdminPath()) {
    // Old Keys and Team links keep working.
    hash = LEGACY_ROUTES[hash];
    history.replaceState(null, "", `#${hash}`);
  }
  const settings = isAdminPath() ? null : SETTINGS_PATH.exec(hash);
  if (settings && settingsView?.page.isConnected) {
    // Only the section changed: scroll to its card, no re-render or refetch.
    settingsView.closeDialogs();
    settingsView.show(sectionName(settings[1]));
    return;
  }
  const lineageRoute = isAdminPath() ? null : LINEAGE_PATH.exec(hash);
  if (homeView?.content.isConnected && !isAdminPath()) {
    // The list is mounted: open or close the lineage view in place, so the
    // selection, filter, scroll and focus stay and /api/runs is not refetched.
    if (lineageRoute) {
      homeView.openLineage(lineageId(lineageRoute[1]), lineageRoute[1]);
      return;
    }
    if (hash === "/") {
      homeView.closeLineage();
      return;
    }
  }
  const version = ++epoch;
  controller?.abort();
  cleanup();
  cleanup = () => {};
  settingsView = null;
  homeView = null;
  document.querySelector("#lightbox").close();
  controller = new AbortController();
  app.replaceChildren(loading(
    isAdminPath() ? "Loading…" : settings ? "Loading settings…" : "Loading runs…"));
  try {
    if (isAdminPath()) {
      await sessionReady;
      if (version !== epoch) return;
      if (serverMode) {
        await adminPage(version);
        return;
      }
    }
    markRoute(hash);
    if (settings) await settingsPage(version, sectionName(settings[1]));
    else if (hash.startsWith("/run/"))
      await runPage(decodeURIComponent(hash.slice(5)), version);
    else if (hash.startsWith("/compare")) {
      const query = new URLSearchParams(hash.slice(hash.indexOf("?") + 1));
      const parameters = query.getAll("runs");
      // Generated links mark repeated parameters, including a single comma ID.
      // Continue accepting historical links with one comma-separated parameter.
      const ids = [
        ...new Set(
          (parameters.length > 1 || query.has("selection")
            ? parameters
            : (parameters[0] || "").split(",")
          ).filter(Boolean),
        ),
      ];
      await comparePage(ids, version);
    } else
      await home(
        version,
        lineageRoute
          ? { id: lineageId(lineageRoute[1]), raw: lineageRoute[1] }
          : null,
      );
  } catch (error) {
    if (version === epoch) showError(app, error);
  }
}
window.addEventListener("hashchange", route);
route();
