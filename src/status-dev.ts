#!/usr/bin/env node

/**
 * Developer mode of the status page: builds it like `npm run status:build`, serves `web/` at http://localhost:8081/
 * (or `PORT`), and reloads the browser when the page changes.
 *
 * Usage: npm run status:dev
 *
 * `tsx watch` starts this again whenever a source file it imports changes, which builds the page anew. Changes to
 * `web/index.css` and `web/index.js` only reload the browser. Like `status:build`, it uses the listing of the
 * storage box in `data/region-stats.json`; `npm run status:fetch` updates it.
 */

import { readFileSync, statSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '../web');
const PORT = Number(process.env.PORT ?? 8081);

const TYPES: Record<string, string> = {
	'.css': 'text/css',
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.json': 'application/json',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
};

/** Asks every second whether the page changed, and reloads it then. Waits while the server restarts. */
const RELOAD_SCRIPT = `<script>
(() => {
	let version;
	setInterval(async () => {
		try {
			const next = await (await fetch('/__version')).text();
			if (version !== undefined && next !== version) location.reload();
			version = next;
		} catch {}
	}, 1000);
})();
</script>`;

/** The path of a file in `web/` for a request, or `undefined` for one outside it. */
export function resolveWebPath(web: string, url: string): string | undefined {
	const path = decodeURIComponent(new URL(url, 'http://localhost').pathname);
	const file = resolve(web, `.${path.endsWith('/') ? `${path}index.html` : path}`);
	return file === web || file.startsWith(web + sep) ? file : undefined;
}

/** Puts the reload script into an HTML page, before `</body>`. */
export function addReloadScript(html: string): string {
	const end = html.lastIndexOf('</body>');
	return end < 0 ? html + RELOAD_SCRIPT : html.slice(0, end) + RELOAD_SCRIPT + html.slice(end);
}

async function main(): Promise<void> {
	// Builds the page into web/.
	await import('./status-build.ts');

	let version = String(Date.now());
	for (const file of ['index.css', 'index.js']) {
		watch(join(WEB, file), () => (version = String(Date.now())));
	}

	createServer((req, res) => {
		if (req.url === '/__version') return void res.writeHead(200, { 'Content-Type': 'text/plain' }).end(version);
		const file = resolveWebPath(WEB, req.url ?? '/');
		if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) return void res.writeHead(404).end();
		const type = TYPES[extname(file)] ?? 'application/octet-stream';
		const body = readFileSync(file);
		res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
		res.end(type === 'text/html' ? addReloadScript(body.toString('utf-8')) : body);
	}).listen(PORT, '127.0.0.1', () => console.log(`\nThe status page is at http://localhost:${PORT}/`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
