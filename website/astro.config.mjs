// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightBlog from 'starlight-blog';
import starlightLinksValidator from 'starlight-links-validator';

// Served from GitHub Pages at https://agenticml.xyz/ (custom domain, root path).
// There is no base: links inside pages start with / and carry no prefix.
export default defineConfig({
	site: 'https://agenticml.xyz',
	// Old links to pages that no longer exist land on the server docs.
	redirects: {
		'/hosted/': '/server/',
		'/hosted/quickstart/': '/server/',
		'/hosted/keys/': '/server/',
		'/hosted/workspaces/': '/server/',
		'/hosted/status/': '/server/',
		'/legal/terms/': '/server/',
		'/legal/privacy/': '/server/',
		'/legal/acceptable-use/': '/server/',
		// The first post was removed; its link lands on the blog.
		'/blog/new-home/': '/blog/',
	},
	integrations: [
		starlight({
			plugins: [
				starlightBlog({
					title: 'Blog',
					authors: { team: { name: 'agenticML team', url: 'https://github.com/agenticML' } },
				}),
				starlightLinksValidator({ errorOnLocalLinks: false }),
			],
			title: 'agenticml-lite',
			description: 'Experiment tracking for machine learning: local files and a self-hosted server.',
			logo: { light: './src/assets/logo-light.svg', dark: './src/assets/logo-dark.svg', alt: 'agenticML', replacesTitle: true },
			favicon: '/favicon.svg',
			social: [
				{ icon: 'github', label: 'GitHub', href: 'https://github.com/agenticML/agenticml-lite' },
			],
			editLink: {
				baseUrl: 'https://github.com/agenticML/agenticml-lite/edit/main/website/',
			},
			components: {
				SocialIcons: './src/components/SocialIcons.astro',
				PageFrame: './src/components/PageFrame.astro',
			},
			lastUpdated: true,
			customCss: ['./src/styles/custom.css'],
			sidebar: [
				{ label: 'Getting started', items: [{ autogenerate: { directory: 'getting-started' } }] },
				{ label: 'Guides', items: [{ autogenerate: { directory: 'guides' } }] },
				{ label: 'On-prem server', items: [{ autogenerate: { directory: 'server' } }] },
				{ label: 'Reference', items: [{ autogenerate: { directory: 'reference' } }] },
				{ label: 'Releases', slug: 'releases' },
			],
		}),
	],
});
