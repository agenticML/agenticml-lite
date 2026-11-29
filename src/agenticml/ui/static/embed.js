// Embed mode and the theme parameter, applied before the page first paints.
// A classic, blocking script in <head> (app.js is a deferred module, so the
// parsed top bar could otherwise paint first). Presentation only: it reads
// fixed values from the query string, never touches storage, and without
// parameters it does nothing.
(() => {
  const params = new URLSearchParams(location.search);
  const root = document.documentElement;
  if (params.get("embed") === "1") root.dataset.embed = "1";
  const theme = params.get("theme");
  if (theme === "dark" || theme === "light") root.dataset.theme = theme;
})();
