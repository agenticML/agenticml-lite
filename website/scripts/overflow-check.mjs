// Checks every built page for horizontal overflow at 375px, light and dark.
// Also checks that no built page links to the retired hosted service
// (https://app.agenticml.xyz), except /hosted/, /legal/*, /blog/* and
// /releases/, and that the four old /hosted/* pages redirect to /hosted/
// (package 43).
// Also checks the Contact us button (package 37.1): every page has it, and on
// the home page and the Python SDK guide the open panel causes no overflow in
// either theme and its mailto: link carries the address and the page title.
//
// Also checks the blog (package 39.1): /blog/, every post and a tag page are in
// the built site (so they get the overflow and Contact us checks above) and
// /blog/rss.xml has one <item> per post, with links on the site origin. The
// header and the mobile menu show no RSS icon (a link to the raw XML), while
// the page <head> keeps the RSS alternate link for feed readers.
//
// Also checks the landing page / (package 42.4): the hero's Get started link, the
// Docs header link (wide header; mobile menu on a docs page), the blog cards and their
// links, alt text and size on every image in the page, no horizontal overflow
// at 1280px in either theme, that the hero's "Watch the demo" button (a
// <details> whose summary is the screenshot) leaves the demo GIF unrequested
// on load and when scrolling the whole page, but requests and shows it once
// the visitor clicks it, and that "reduce motion" shows the still image and
// never requests the GIF.
//
// Run after `npm run build`: npm run check:overflow
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEBSITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(WEBSITE, 'dist');
const BLOG_SRC = join(WEBSITE, 'src', 'content', 'docs', 'blog');
// The site is served at the root, so there is no base path.
const BASE = '';
const SITE_ORIGIN = 'https://agenticml.xyz';
const WIDTH = 375;
const HEIGHT = 812;
const THEMES = ['light', 'dark'];
const RETIRED_APP_URL = /href="https?:\/\/app\.agenticml\.xyz[^"]*"/;
// Built pages (paths relative to dist/) that may still link to the retired
// hosted service: its retirement page, the legal pages, the blog and the release notes.
const RETIRED_APP_ALLOWED = [/^hosted\/index\.html$/, /^legal\//, /^blog\//, /^releases\/index\.html$/];
const REDIRECTED_PAGES = ['quickstart', 'keys', 'workspaces', 'status'];
const SAMPLE_PAGES = [`${BASE}/`, `${BASE}/guides/python-sdk/`];
const RSS_PAGES = [`${BASE}/`, `${BASE}/blog/`];
const CONTACT_EMAIL = 'contact@agenticml.xyz';
const CONTACT_PAGES = [...SAMPLE_PAGES, `${BASE}/404.html`];

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.xml': 'application/xml; charset=utf-8',
	'.woff2': 'font/woff2',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.wasm': 'application/wasm',
};

function fail(message) {
	console.error(`overflow-check: ${message}`);
	process.exit(1);
}

async function resolveFile(urlPath) {
	if (urlPath !== BASE && !urlPath.startsWith(`${BASE}/`)) return null;
	let rel;
	try {
		rel = decodeURIComponent(urlPath.slice(BASE.length));
	} catch {
		return null;
	}
	const target = normalize(join(DIST, rel));
	if (target !== DIST && !target.startsWith(DIST + sep)) return null;
	const candidates = rel.endsWith('/') || rel === '' ? [join(target, 'index.html')] : [target, join(target, 'index.html')];
	for (const candidate of candidates) {
		try {
			if ((await stat(candidate)).isFile()) return candidate;
		} catch {}
	}
	return null;
}

function startServer() {
	const server = createServer(async (req, res) => {
		const urlPath = new URL(req.url ?? '/', 'http://localhost').pathname;
		const file = await resolveFile(urlPath);
		if (!file) {
			res.writeHead(404, { 'content-type': 'text/plain' });
			res.end('not found');
			return;
		}
		res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
		res.end(await readFile(file));
	});
	return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

async function sitemapPaths() {
	let names;
	try {
		names = (await readdir(DIST)).filter((n) => /^sitemap-\d+\.xml$/.test(n));
	} catch {
		fail(`${DIST} not found. Run "npm run build" first.`);
	}
	const paths = new Set();
	for (const name of names) {
		const xml = await readFile(join(DIST, name), 'utf8');
		for (const [, loc] of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
			if (!loc.startsWith(SITE_ORIGIN)) fail(`${name}: unexpected origin in ${loc}`);
			paths.add(loc.slice(SITE_ORIGIN.length));
		}
	}
	// The 404 page is not in the sitemap.
	paths.add(`${BASE}/404.html`);
	return [...paths].sort();
}

async function checkContactPanel(page, path, theme) {
	const button = page.locator('button#contact-button');
	const panel = page.locator('#contact-panel');
	await button.click();
	if (!(await panel.isVisible())) {
		problems.push(`${path} (${theme}): contact panel did not open`);
		return;
	}
	const open = await page.evaluate(() => {
		const box = document.getElementById('contact-panel').getBoundingClientRect();
		return { scrollWidth: document.documentElement.scrollWidth, left: box.left, right: box.right };
	});
	if (open.scrollWidth > WIDTH) {
		problems.push(`${path} (${theme}): contact panel open, scrollWidth ${open.scrollWidth} > ${WIDTH}`);
	}
	if (open.left < 0 || open.right > WIDTH) {
		problems.push(`${path} (${theme}): contact panel outside the viewport (${open.left}..${open.right})`);
	}
	if (theme === THEMES[0]) {
		const href = await page.locator('#contact-panel a[href^="mailto:"]').getAttribute('href');
		const url = new URL(href ?? 'mailto:');
		const title = await page.evaluate(() => document.querySelector('h1')?.textContent?.trim() ?? '');
		const subject = url.searchParams.get('subject') ?? '';
		const body = url.searchParams.get('body') ?? '';
		if (decodeURIComponent(url.pathname) !== CONTACT_EMAIL) {
			problems.push(`${path}: mailto address is "${url.pathname}", expected ${CONTACT_EMAIL}`);
		}
		if (!subject.startsWith('agenticml docs: ') || (title && !subject.includes(title))) {
			problems.push(`${path}: mailto subject "${subject}" lacks the page title "${title}"`);
		}
		// The 404 page fills in its Page line from location, so it names the local origin here.
		const origin = path.endsWith('/404.html') ? await page.evaluate(() => location.origin) : SITE_ORIGIN;
		if (!body.includes(`Page: ${origin}${path}`)) {
			problems.push(`${path}: mailto body lacks the page URL: "${body}"`);
		}
		for (const label of ['Write an email', 'Copy address', 'Ask on GitHub', 'Report a bug']) {
			if ((await panel.getByText(label, { exact: true }).count()) !== 1) {
				problems.push(`${path}: contact panel action "${label}" missing`);
			}
		}
	}
	await page.keyboard.press('Escape');
	if (await panel.isVisible()) problems.push(`${path} (${theme}): contact panel did not close on Escape`);
	const focused = await page.evaluate(() => document.activeElement?.id);
	if (focused !== 'contact-button') {
		problems.push(`${path} (${theme}): focus did not return to the Contact us button (on "${focused}")`);
	}
}

// One post per .md/.mdx file in src/content/docs/blog/ (slug = file name).
async function postSlugs() {
	const names = await readdir(BLOG_SRC);
	return names.filter((n) => /\.mdx?$/.test(n)).map((n) => n.replace(/\.mdx?$/, '')).sort();
}

async function checkBlog(paths) {
	const slugs = await postSlugs();
	if (slugs.length === 0) {
		problems.push(`no posts in ${BLOG_SRC}`);
		return;
	}
	const required = [`${BASE}/blog/`, ...slugs.map((slug) => `${BASE}/blog/${slug}/`)];
	for (const path of required) {
		if (!paths.includes(path)) problems.push(`${path}: blog page missing from the sitemap`);
	}
	if (!paths.some((path) => path.startsWith(`${BASE}/blog/tags/`))) {
		problems.push('no blog tag page in the sitemap');
	}
	let rss;
	try {
		rss = await readFile(join(DIST, 'blog', 'rss.xml'), 'utf8');
	} catch {
		problems.push('blog/rss.xml missing from dist/');
		return;
	}
	const items = rss.match(/<item>/g)?.length ?? 0;
	if (items !== slugs.length) problems.push(`blog/rss.xml has ${items} <item> element(s), expected ${slugs.length} (one per post)`);
	for (const slug of slugs) {
		if (!rss.includes(`<link>${SITE_ORIGIN}${BASE}/blog/${slug}/</link>`)) {
			problems.push(`blog/rss.xml has no item linking to ${SITE_ORIGIN}${BASE}/blog/${slug}/`);
		}
	}
	for (const [, link] of rss.matchAll(/<link>([^<]*)<\/link>/g)) {
		if (!link.startsWith(SITE_ORIGIN)) problems.push(`blog/rss.xml: link ${link} is not on ${SITE_ORIGIN}`);
	}
}

// The RSS icon that starlight-blog adds opens raw XML, so SocialIcons.astro leaves
// it out. The feed and the <link rel="alternate"> in <head> must stay.
async function checkRssLinks(page, path) {
	const result = await page.evaluate(() => {
		const isRss = (el) => new URL(el.getAttribute('href') ?? '', location.href).pathname === '/blog/rss.xml';
		// The social icons sit in the header and in the mobile menu footer. The
		// blog sidebar's own "RSS" text link is a separate plugin feature.
		const icons = [...document.querySelectorAll('header .social-icons a[href], .mobile-preferences .social-icons a[href]')];
		return {
			rss: icons.filter(isRss).map((a) => a.outerHTML.slice(0, 120)),
			github: icons.filter((a) => a.href.startsWith('https://github.com/')).length,
			alternate: [...document.head.querySelectorAll('link[rel="alternate"][type="application/rss+xml"]')].filter(isRss).length,
		};
	});
	for (const html of result.rss) problems.push(`${path}: RSS icon link in the header or mobile menu: ${html}`);
	if (result.github === 0) problems.push(`${path}: GitHub icon missing from the header`);
	if (result.alternate !== 1) {
		problems.push(`${path}: expected 1 RSS alternate <link> in <head> for /blog/rss.xml, found ${result.alternate}`);
	}
}

const LANDING = `${BASE}/`;
const WIDE = 1280;
const DOCS_LINK = '/getting-started/quickstart/';

// The landing page at one width and theme. `origin` is the local server.
async function checkLandingAt(browser, origin, width, theme) {
	const label = `${LANDING} (${theme}, ${width}px)`;
	const context = await browser.newContext({ viewport: { width, height: HEIGHT }, colorScheme: theme });
	await context.addInitScript((t) => localStorage.setItem('starlight-theme', t), theme);
	const page = await context.newPage();
	const gifRequests = [];
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.endsWith('.gif')) gifRequests.push(request.url());
	});
	try {
		await page.goto(origin + LANDING, { waitUntil: 'load' });
		const result = await page.evaluate(() => ({
			scrollWidth: document.documentElement.scrollWidth,
			getStarted: [...document.querySelectorAll('.hero .actions a')].find((a) => a.textContent.trim() === 'Get started')?.getAttribute('href'),
			docs: [...document.querySelectorAll('header .social-icons a.header-link')].filter((a) => a.textContent.trim() === 'Docs').map((a) => a.getAttribute('href')),
			posts: [...document.querySelectorAll('.blog-teaser .post a.post-title')].map((a) => a.getAttribute('href')),
			images: [...document.querySelectorAll('.main-frame img')].map((img) => ({
				src: img.getAttribute('src') ?? '',
				alt: (img.getAttribute('alt') ?? '').trim(),
				width: img.getAttribute('width'),
				height: img.getAttribute('height'),
				loading: img.getAttribute('loading'),
				poster: img.classList.contains('poster'),
			})),
		}));
		if (result.scrollWidth > width) problems.push(`${label}: scrollWidth ${result.scrollWidth} > ${width}`);
		if (result.getStarted !== DOCS_LINK) problems.push(`${label}: hero Get started link is "${result.getStarted}", expected ${DOCS_LINK}`);
		if (width >= WIDE) {
			// The header shows the links from 50rem up; below that they are in the mobile menu.
			if (result.docs.length !== 1 || result.docs[0] !== DOCS_LINK) {
				problems.push(`${label}: expected one Docs header link to ${DOCS_LINK}, found ${JSON.stringify(result.docs)}`);
			} else if (!(await page.locator('header .social-icons a.header-link', { hasText: 'Docs' }).isVisible())) {
				problems.push(`${label}: Docs header link is not visible`);
			}
		}
		if (result.posts.length === 0) problems.push(`${label}: no blog card`);
		for (const href of result.posts) {
			if (!(await resolveFile(new URL(href, origin).pathname))) problems.push(`${label}: blog card link ${href} is not a built page`);
		}
		if (result.images.length === 0) problems.push(`${label}: no images found`);
		for (const img of result.images) {
			if (!img.alt) problems.push(`${label}: image ${img.src} has no alt text`);
			if (!img.width || !img.height) problems.push(`${label}: image ${img.src} has no width and height`);
		}
		const gif = result.images.find((img) => img.src.endsWith('.gif'));
		if (!gif) problems.push(`${label}: demo GIF not found`);
		else if (gif.loading !== 'lazy') problems.push(`${label}: demo GIF is not loading="lazy"`);
		const poster = result.images.find((img) => img.poster);
		if (!poster) problems.push(`${label}: hero poster image not found`);
		else if (!poster.alt || !poster.width || !poster.height) problems.push(`${label}: hero poster image lacks alt, width or height`);
		const summary = page.locator('.hero-media summary');
		if (!(await summary.isVisible()) || !(await summary.innerText()).includes('Watch the demo')) problems.push(`${label}: hero summary does not show "Watch the demo"`);
		// Not requested on load or while scrolling the whole page; requested on clicking.
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		await page.waitForTimeout(500);
		if (gifRequests.length > 0) problems.push(`${label}: the demo GIF was requested before it was opened: ${gifRequests.join(', ')}`);
		await page.evaluate(() => window.scrollTo(0, 0));
		await summary.click();
		await page.waitForFunction(() => document.querySelector('.hero-media picture img')?.complete === true, null, { timeout: 10000 }).catch(() => {});
		if (gifRequests.length === 0) problems.push(`${label}: the demo GIF was not requested after clicking "Watch the demo"`);
		const open = await page.evaluate(() => {
			const img = document.querySelector('.hero-media picture img');
			const box = img?.getBoundingClientRect();
			return {
				open: document.querySelector('.hero-media details')?.open === true,
				shown: !!img && img.currentSrc.endsWith('.gif') && img.naturalWidth > 0 && box.width > 0 && box.height > 0,
				posterHidden: getComputedStyle(document.querySelector('.hero-media .poster')).display === 'none',
				scrollWidth: document.documentElement.scrollWidth,
			};
		});
		if (!open.open || !open.shown) problems.push(`${label}: the demo GIF is not shown after clicking "Watch the demo"`);
		if (!open.posterHidden) problems.push(`${label}: the poster is still shown while the demo is open`);
		if (open.scrollWidth > width) problems.push(`${label}: demo open, scrollWidth ${open.scrollWidth} > ${width}`);
	} finally {
		await context.close();
	}
}

// The mobile menu is only on pages with a sidebar, and the splash home page has
// none (it has no menu button at all), so the Docs link in the mobile menu is
// checked on a docs page.
async function checkMobileMenuDocsLink(browser, origin, theme) {
	const path = `${BASE}/getting-started/quickstart/`;
	const label = `${path} (${theme}, ${WIDTH}px)`;
	const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, colorScheme: theme });
	await context.addInitScript((t) => localStorage.setItem('starlight-theme', t), theme);
	const page = await context.newPage();
	try {
		await page.goto(origin + path, { waitUntil: 'load' });
		await page.locator('button.sl-menu-button').click();
		const docs = page.locator('#starlight__sidebar .mobile-preferences a.header-link', { hasText: 'Docs' });
		if (!(await docs.isVisible())) problems.push(`${label}: Docs link is not visible in the mobile menu`);
		else if ((await docs.getAttribute('href')) !== DOCS_LINK) problems.push(`${label}: mobile menu Docs link is not ${DOCS_LINK}`);
		const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
		if (scrollWidth > WIDTH) problems.push(`${label}: mobile menu open, scrollWidth ${scrollWidth} > ${WIDTH}`);
	} finally {
		await context.close();
	}
}

// "Reduce motion": the still image is used and the GIF is never requested.
async function checkLandingReducedMotion(browser, origin) {
	const context = await browser.newContext({ viewport: { width: WIDE, height: HEIGHT }, reducedMotion: 'reduce' });
	const page = await context.newPage();
	const gifs = [];
	page.on('request', (request) => {
		if (new URL(request.url()).pathname.endsWith('.gif')) gifs.push(request.url());
	});
	try {
		await page.goto(origin + LANDING, { waitUntil: 'load' });
		await page.locator('.hero-media summary').click();
		await page.waitForFunction(() => document.querySelector('.hero-media picture img')?.complete === true, null, { timeout: 10000 }).catch(() => {});
		await page.waitForTimeout(500);
		const shown = await page.evaluate(() => document.querySelector('.hero-media picture img')?.currentSrc ?? '');
		if (!shown) problems.push(`${LANDING} (reduced motion): no image is shown after opening the demo`);
		if (shown.endsWith('.gif')) problems.push(`${LANDING} (reduced motion): the GIF is shown instead of the still image`);
		if (gifs.length > 0) problems.push(`${LANDING} (reduced motion): the GIF was requested: ${gifs.join(', ')}`);
	} finally {
		await context.close();
	}
}

// The hosted service was retired (package 43): only a few pages may still link
// to it, and its old sub-pages redirect to /hosted/.
async function htmlFiles(dir) {
	const found = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) found.push(...(await htmlFiles(path)));
		else if (entry.name.endsWith('.html')) found.push(path);
	}
	return found;
}

async function checkNoRetiredAppLinks() {
	const files = await htmlFiles(DIST);
	if (files.length === 0) problems.push('no built pages found in dist/');
	for (const file of files) {
		const rel = file.slice(DIST.length + 1).split(sep).join('/');
		if (RETIRED_APP_ALLOWED.some((pattern) => pattern.test(rel))) continue;
		const match = RETIRED_APP_URL.exec(await readFile(file, 'utf8'));
		if (match) problems.push(`${rel}: links to the retired hosted service (${match[0]})`);
	}
	for (const name of REDIRECTED_PAGES) {
		let html;
		try {
			html = await readFile(join(DIST, 'hosted', name, 'index.html'), 'utf8');
		} catch {
			problems.push(`hosted/${name}/index.html: redirect page missing from dist/`);
			continue;
		}
		if (!/http-equiv="refresh"[^>]*url=\/hosted\//.test(html)) problems.push(`hosted/${name}/index.html: does not redirect to /hosted/`);
	}
}

const server = await startServer();
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const problems = [];
let checked = 0;
let pageCount = 0;

try {
	const paths = await sitemapPaths();
	if (paths.length <= 1) fail('no pages found in dist/sitemap-*.xml');
	pageCount = paths.length;
	await checkBlog(paths);
	await checkNoRetiredAppLinks();
	if (!paths.includes(LANDING)) problems.push(`${LANDING}: landing page missing from the sitemap`);
	for (const theme of THEMES) {
		for (const width of [WIDTH, WIDE]) await checkLandingAt(browser, origin, width, theme);
		await checkMobileMenuDocsLink(browser, origin, theme);
	}
	await checkLandingReducedMotion(browser, origin);

	for (const theme of THEMES) {
		const context = await browser.newContext({
			viewport: { width: WIDTH, height: HEIGHT },
			colorScheme: theme,
		});
		await context.addInitScript((t) => localStorage.setItem('starlight-theme', t), theme);
		const page = await context.newPage();
		for (const path of paths) {
			const response = await page.goto(origin + path, { waitUntil: 'load' });
			// The 404 page answers with 404 by design; the file is served as 200 here.
			if (!response || response.status() !== 200) {
				problems.push(`${path} (${theme}): HTTP ${response ? response.status() : 'no response'}`);
				continue;
			}
			const result = await page.evaluate(() => ({
				scrollWidth: document.documentElement.scrollWidth,
				theme: document.documentElement.dataset.theme,
			}));
			checked += 1;
			if (result.theme !== theme) {
				problems.push(`${path} (${theme}): theme did not switch (data-theme is "${result.theme}")`);
			}
			if (result.scrollWidth > WIDTH) {
				problems.push(`${path} (${theme}): scrollWidth ${result.scrollWidth} > ${WIDTH}`);
			}
			if (theme === THEMES[0] && (await page.locator('button#contact-button').count()) !== 1) {
				problems.push(`${path}: Contact us button missing`);
			}
			if (theme === THEMES[0] && RSS_PAGES.includes(path)) await checkRssLinks(page, path);
			if (CONTACT_PAGES.includes(path)) await checkContactPanel(page, path, theme);
		}
		await context.close();
	}
} finally {
	await browser.close();
	server.close();
}

if (problems.length > 0) {
	console.error(`overflow-check: ${problems.length} problem(s):`);
	for (const p of problems) console.error(`  ${p}`);
	process.exit(1);
}
console.log(`overflow-check: ${pageCount} pages x ${THEMES.length} themes = ${checked} checks at ${WIDTH}px, 0 problems`);
