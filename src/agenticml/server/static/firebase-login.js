(() => {
  const error = document.querySelector("#error");
  const resend = document.querySelector("#resend");
  const continueWithoutInvite = document.querySelector("#continue-without-invite");
  const google = document.querySelector("#google");
  const form = document.querySelector("#email-login");
  const submit = form.querySelector('button[type="submit"]');
  const emailInput = document.querySelector("#email");
  const passwordInput = document.querySelector("#password");
  const forgot = document.querySelector("#forgot");
  const tabSignIn = document.querySelector("#tab-signin");
  const tabSignUp = document.querySelector("#tab-signup");
  const title = document.querySelector("#auth-title");
  const sub = document.querySelector("#auth-sub");
  const showPassword = document.querySelector("#show-password");
  const legal = document.querySelector("#legal");
  const contact = document.querySelector("#contact");
  const blog = document.querySelector("#blog");
  const blogCard = document.querySelector("#blog-card");

  const NO_ACCOUNT =
    "Your account has no access to this server. Ask a workspace admin for an invite.";
  const VERIFY_EMAIL =
    "Check your inbox to verify your email, then sign in again.";
  const GENERIC = "Sign-in failed. Try again.";
  const POPUP_BLOCKED_INVITE =
    "Your browser blocked the sign-in window. Allow pop-ups for this site and try again.";
  const FIREBASE_ERRORS = {
    "auth/invalid-credential": "Wrong email or password.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/user-not-found": "Wrong email or password.",
    "auth/email-already-in-use": "An account with this email already exists. Sign in instead.",
    "auth/weak-password": "Choose a longer password.",
    "auth/too-many-requests": "Too many attempts. Try again later.",
  };
  const SILENT_FIREBASE = {
    "auth/popup-closed-by-user": true,
    "auth/cancelled-popup-request": true,
  };

  const COPY = {
    signin: {
      title: "Sign in to your workspace",
      sub: "Pick up your runs and comparisons where you left them.",
      submit: "Sign in",
      autocomplete: "current-password",
    },
    signup: {
      title: "Create your workspace",
      sub: "Start logging experiments in minutes.",
      submit: "Sign up",
      autocomplete: "new-password",
    },
  };

  let invite = null;
  let busy = false;
  let mode = "signin";
  if (location.pathname === "/invite") {
    // The token is in the fragment (never sent to the server or its load
    // balancer); links made before that change carry it in the query.
    invite =
      new URLSearchParams(location.hash.slice(1)).get("token") ||
      new URLSearchParams(location.search).get("token") ||
      null;
    if (location.search || location.hash) history.replaceState(null, "", "/invite");
  }

  function hideExtras() {
    resend.hidden = true;
    continueWithoutInvite.hidden = true;
  }

  function showError(message, extra) {
    error.textContent = message;
    error.hidden = false;
    resend.hidden = extra !== "resend";
    continueWithoutInvite.hidden = extra !== "continue";
  }

  function clearError() {
    error.hidden = true;
    error.textContent = "";
    hideExtras();
  }

  function setMode(next) {
    mode = next;
    const copy = COPY[next];
    const signingIn = next === "signin";
    tabSignIn.setAttribute("aria-selected", String(signingIn));
    tabSignIn.tabIndex = signingIn ? 0 : -1;
    tabSignUp.setAttribute("aria-selected", String(!signingIn));
    tabSignUp.tabIndex = signingIn ? -1 : 0;
    title.textContent = copy.title;
    sub.textContent = copy.sub;
    submit.textContent = copy.submit;
    forgot.hidden = !signingIn;
    passwordInput.autocomplete = copy.autocomplete;
    clearError();
  }

  function bindTabs() {
    // Never let the browser submit the form natively (a GET would put the
    // password in the URL), even before or without Firebase starting.
    form.addEventListener("submit", (event) => event.preventDefault());
    tabSignIn.addEventListener("click", () => setMode("signin"));
    tabSignUp.addEventListener("click", () => setMode("signup"));
    for (const tab of [tabSignIn, tabSignUp]) {
      tab.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const other = tab === tabSignIn ? tabSignUp : tabSignIn;
        setMode(other === tabSignIn ? "signin" : "signup");
        other.focus();
      });
    }
    showPassword.addEventListener("click", () => {
      const reveal = passwordInput.type === "password";
      passwordInput.type = reveal ? "text" : "password";
      showPassword.textContent = reveal ? "hide password" : "show password";
      showPassword.setAttribute("aria-pressed", String(reveal));
    });
  }

  function firebaseError(err) {
    const code = err && err.code;
    if (code && SILENT_FIREBASE[code]) return null;
    if (code && FIREBASE_ERRORS[code]) return FIREBASE_ERRORS[code];
    return GENERIC;
  }

  function showFirebaseError(err, extra) {
    const message = firebaseError(err);
    if (message == null) return;
    showError(message, extra);
  }

  function setBusy(on) {
    busy = on;
    google.disabled = on;
    submit.disabled = on;
  }

  async function runExclusive(work) {
    if (busy) return;
    setBusy(true);
    let keepDisabled = false;
    try {
      keepDisabled = Boolean(await work());
    } finally {
      if (!keepDisabled) setBusy(false);
    }
  }

  async function signOutQuiet() {
    try {
      await firebase.auth().signOut();
    } catch {
      /* best effort */
    }
  }

  async function postIdToken(idToken, inviteToken) {
    const body = { id_token: idToken };
    if (inviteToken) body.invite = inviteToken;
    return fetch("/auth/firebase", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-AgenticML-Request": "1",
      },
      body: JSON.stringify(body),
    });
  }

  async function handleServerResponse(response) {
    if (response.ok) {
      await signOutQuiet();
      location.assign("/");
      return true;
    }
    let data = null;
    if (
      response.status === 401 ||
      response.status === 403 ||
      response.status === 429 ||
      response.status === 503
    ) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    }
    const reason = data && data.reason;
    const serverText =
      data && typeof data.error === "string" && data.error ? data.error : GENERIC;
    if (reason === "email_unverified") {
      showError(VERIFY_EMAIL, "resend");
      return false;
    }
    if (reason === "invite_invalid") {
      showError(serverText, "continue");
      return false;
    }
    await signOutQuiet();
    if (reason === "no_account") {
      showError(NO_ACCOUNT);
      return false;
    }
    if (reason === "account_exists") {
      showError(serverText);
      return false;
    }
    showError(serverText);
    return false;
  }

  async function afterSignIn() {
    clearError();
    const user = firebase.auth().currentUser;
    if (!user) {
      showError(GENERIC);
      return false;
    }
    let idToken;
    try {
      idToken = await user.getIdToken(true);
    } catch (err) {
      showFirebaseError(err);
      return false;
    }
    let response;
    try {
      response = await postIdToken(idToken, invite);
    } catch {
      showError(GENERIC);
      return false;
    }
    return handleServerResponse(response);
  }

  async function signInWithGoogle() {
    clearError();
    const provider = new firebase.auth.GoogleAuthProvider();
    try {
      await firebase.auth().signInWithPopup(provider);
    } catch (err) {
      if (err && err.code === "auth/popup-blocked") {
        if (invite) {
          showError(POPUP_BLOCKED_INVITE);
          return false;
        }
        try {
          await firebase.auth().signInWithRedirect(provider);
        } catch (redirectErr) {
          showFirebaseError(redirectErr);
        }
        return false;
      }
      showFirebaseError(err);
      return false;
    }
    return afterSignIn();
  }

  async function createAccountWithEmail() {
    clearError();
    try {
      const cred = await firebase.auth().createUserWithEmailAndPassword(
        emailInput.value, passwordInput.value);
      await cred.user.sendEmailVerification();
    } catch (err) {
      showFirebaseError(err);
      return false;
    }
    showError(VERIFY_EMAIL, "resend");
    return false;
  }

  async function submitEmail() {
    clearError();
    try {
      await firebase.auth().signInWithEmailAndPassword(
        emailInput.value, passwordInput.value);
    } catch (err) {
      showFirebaseError(err);
      return false;
    }
    return afterSignIn();
  }

  function bind() {
    google.addEventListener("click", () => {
      void runExclusive(signInWithGoogle);
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void runExclusive(mode === "signup" ? createAccountWithEmail : submitEmail);
    });
    forgot.addEventListener("click", () => {
      if (busy || !emailInput.reportValidity()) return;
      clearError();
      firebase.auth()
        .sendPasswordResetEmail(emailInput.value)
        .then(() => showError("Check your inbox for a password reset email."))
        .catch((err) => showFirebaseError(err));
    });
    resend.addEventListener("click", () => {
      const user = firebase.auth().currentUser;
      if (!user) {
        showError(VERIFY_EMAIL);
        return;
      }
      user.sendEmailVerification()
        .then(() => showError(VERIFY_EMAIL, "resend"))
        .catch((err) => showFirebaseError(err, "resend"));
    });
    continueWithoutInvite.addEventListener("click", () => {
      void runExclusive(async () => {
        const user = firebase.auth().currentUser;
        if (!user) {
          showError(GENERIC);
          return false;
        }
        invite = null;
        clearError();
        try {
          const idToken = await user.getIdToken(true);
          const response = await postIdToken(idToken, null);
          return handleServerResponse(response);
        } catch {
          showError(GENERIC);
          return false;
        }
      });
    });
  }

  function legalLink(href, text) {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = text;
    return link;
  }

  function httpsUrl(value) {
    if (typeof value !== "string") return null;
    try {
      return new URL(value).protocol === "https:" ? value : null;
    } catch {
      return null;
    }
  }

  // The server sends these only when it is configured with a policy base URL.
  function showLegal(urls) {
    if (!legal || !urls || typeof urls !== "object") return;
    const terms = httpsUrl(urls.terms);
    const aup = httpsUrl(urls.acceptable_use);
    const privacy = httpsUrl(urls.privacy);
    if (!terms || !aup || !privacy) return;
    legal.replaceChildren(
      "By continuing you agree to the ",
      legalLink(terms, "Terms"),
      " and the ",
      legalLink(aup, "Acceptable use policy"),
      ". See the ",
      legalLink(privacy, "Privacy policy"),
      ".",
    );
    legal.hidden = false;
  }

  // The server sends this only when the operator set a contact address.
  function showContact(address) {
    if (!contact || typeof address !== "string") return;
    if (!/^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z0-9-]+$/.test(address)) return;
    const link = document.createElement("a");
    link.href = "mailto:" + address + "?subject=" + encodeURIComponent("agenticml: sign-in");
    link.textContent = "Contact us";
    contact.replaceChildren("Questions? ", link);
    contact.hidden = false;
  }

  // The feed is the operator's own blog, read by the visitor's browser. It is
  // untrusted text: cap its size and time, never let it redirect, and render it
  // with textContent only.
  const BLOG_FEED_MAX_BYTES = 256 * 1024;
  const BLOG_FEED_TIMEOUT_MS = 5000;
  const BLOG_TITLE_MAX = 120;

  async function fetchBlogFeed(feed) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), BLOG_FEED_TIMEOUT_MS);
    try {
      const response = await fetch(feed, {
        credentials: "omit",
        mode: "cors",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const length = Number(response.headers.get("content-length"));
      if (length > BLOG_FEED_MAX_BYTES) return null;
      const text = await response.text();
      return text.length > BLOG_FEED_MAX_BYTES ? null : text;
    } finally {
      clearTimeout(timer);
    }
  }

  function newestPost(text, origin) {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return null;
    const item = doc.getElementsByTagName("item")[0];
    if (!item) return null;
    const field = (name) => {
      const node = item.getElementsByTagName(name)[0];
      return node ? (node.textContent || "").trim() : "";
    };
    let postTitle = field("title");
    const link = httpsUrl(field("link"));
    if (!postTitle || !link) return null;
    // Only links on the blog's own origin: a changed feed cannot send the
    // visitor to another site from this card.
    if (new URL(link).origin !== origin) return null;
    if (postTitle.length > BLOG_TITLE_MAX) {
      postTitle = postTitle.slice(0, BLOG_TITLE_MAX - 1).trimEnd() + "\u2026";
    }
    const published = new Date(field("pubDate"));
    return {
      title: postTitle,
      link,
      date: Number.isNaN(published.getTime())
        ? null
        : published.toLocaleDateString("en", {
            year: "numeric",
            month: "short",
            day: "numeric",
            timeZone: "UTC",
          }),
    };
  }

  function renderBlogCard(post, url) {
    const heading = document.createElement("p");
    heading.className = "auth-blog-heading";
    heading.textContent = "From the blog";
    const postLink = legalLink(post.link, post.title);
    postLink.className = "auth-blog-title";
    const parts = [heading, postLink];
    if (post.date) {
      const date = document.createElement("p");
      date.className = "auth-blog-date";
      date.textContent = post.date;
      parts.push(date);
    }
    const all = legalLink(url, "All posts");
    all.className = "auth-blog-all";
    parts.push(all);
    blogCard.replaceChildren(...parts);
    blogCard.hidden = false;
  }

  // The server sends this only when the operator set a blog URL. The Blog link
  // shows at once; the newest-post card appears only if the feed loads, and any
  // failure leaves it hidden without an error.
  function showBlog(config) {
    if (!blog || !blogCard || !config || typeof config !== "object") return;
    const url = httpsUrl(config.url);
    const feed = httpsUrl(config.feed);
    if (!url || !feed) return;
    blog.replaceChildren(legalLink(url, "Blog"));
    blog.hidden = false;
    // Not awaited: sign-in setup never waits for the feed.
    fetchBlogFeed(feed)
      .then((text) => {
        const post = text ? newestPost(text, new URL(url).origin) : null;
        if (post) renderBlogCard(post, url);
      })
      .catch((err) => console.debug("blog feed unavailable", err));
  }

  async function start() {
    let response;
    try {
      response = await fetch("/auth/firebase/config", { credentials: "same-origin" });
    } catch {
      showError(GENERIC);
      return;
    }
    if (!response.ok) {
      showError(GENERIC);
      return;
    }
    let config;
    try {
      config = await response.json();
    } catch {
      showError(GENERIC);
      return;
    }
    showLegal(config.legal);
    showContact(config.contact_email);
    showBlog(config.blog);
    try {
      firebase.initializeApp({
        apiKey: config.apiKey,
        authDomain: config.authDomain,
        projectId: config.projectId,
      });
      await firebase.auth().setPersistence(firebase.auth.Auth.Persistence.NONE);
    } catch (err) {
      showFirebaseError(err);
      return;
    }
    bind();
    try {
      const redirected = await firebase.auth().getRedirectResult();
      if (redirected && redirected.user) {
        await runExclusive(afterSignIn);
      }
    } catch (err) {
      showFirebaseError(err);
    }
  }

  window.addEventListener("pagehide", () => {
    try {
      firebase.auth().signOut();
    } catch {
      /* best effort */
    }
  });

  // A link to /login#signup (the landing page's Sign up button) opens the
  // Sign up tab. The hash stays in the address bar. The invite page keeps its
  // own fragment handling above.
  if (location.pathname !== "/invite" && location.hash === "#signup" && !tabSignUp.hidden) {
    setMode("signup");
  }

  bindTabs();
  start();
})();
