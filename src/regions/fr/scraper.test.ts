import { describe, expect, test } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server } from 'node:http';
import { downloadParts } from './scraper.ts';

/** Serves `files` slowly, with `Range: bytes=N-`, and notes each request and how many run at a time. */
async function withPartServer(
	files: Record<string, Buffer>,
	run: (base: string, log: { requests: string[]; maxActive: number }) => Promise<void>,
): Promise<void> {
	const log = { requests: [] as string[], maxActive: 0 };
	let active = 0;
	const server: Server = createServer(async (req, res) => {
		const body = files[req.url ?? ''];
		if (!body) return res.writeHead(404).end();
		const range = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
		const from = range ? Number(range[1]) : 0;
		log.requests.push(`${req.url} ${from}`);
		active++;
		log.maxActive = Math.max(log.maxActive, active);
		const headers: Record<string, string | number> = { 'Content-Length': body.length - from };
		if (range) headers['Content-Range'] = `bytes ${from}-${body.length - 1}/${body.length}`;
		res.writeHead(range ? 206 : 200, headers);
		const rest = body.subarray(from);
		const step = Math.ceil(rest.length / 4);
		for (let i = 0; i < rest.length; i += step) {
			res.write(rest.subarray(i, i + step));
			await new Promise((resolve) => setTimeout(resolve, 1000));
		}
		res.end();
		active--;
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	try {
		await run(`http://127.0.0.1:${(server.address() as { port: number }).port}`, log);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

describe('downloadParts', () => {
	test('downloads parts side by side, resumes a partial one and keeps a finished one', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'fr-parts-'));
		try {
			const files = Object.fromEntries(
				['a', 'b', 'c'].map((name, i) => [`/x.7z.00${i + 1}`, Buffer.alloc(40_000, 0x61 + i)]),
			);
			const parts = Object.entries(files).map(([path, body]) => ({
				url: '',
				dest: join(dir, path.slice(1)),
				size: body.length,
			}));
			// Finished by an earlier run, and half of the second one.
			writeFileSync(parts[0].dest, files['/x.7z.001']);
			writeFileSync(`${parts[1].dest}.tmp`, files['/x.7z.002'].subarray(0, 20_000));

			await withPartServer(files, async (base, log) => {
				for (const part of parts) part.url = `${base}/${part.dest.split('/').pop()}`;
				await downloadParts(parts, 'test');
				expect(log.requests.sort()).toEqual(['/x.7z.002 20000', '/x.7z.003 0']);
				expect(log.maxActive).toBe(2);
			});
			for (const [path, body] of Object.entries(files)) {
				expect(readFileSync(join(dir, path.slice(1))).equals(body)).toBe(true);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}, 30_000);
});
