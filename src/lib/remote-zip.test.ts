import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { safeRm } from './fs.ts';
import { RemoteZip } from './remote-zip.ts';

const WKT = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]]]'.repeat(4);

/** A ZIP file with one stored and one deflated entry, like the shapefiles that `RemoteZip` reads. */
function buildZip(files: { name: string; data: Buffer; deflate: boolean }[]): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const { name, data, deflate } of files) {
		const body = deflate ? deflateRawSync(data) : data;
		const nameBuf = Buffer.from(name);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(deflate ? 8 : 0, 8);
		local.writeUInt32LE(crc32(data), 14);
		local.writeUInt32LE(body.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(deflate ? 8 : 0, 10);
		central.writeUInt32LE(crc32(data), 16);
		central.writeUInt32LE(body.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(nameBuf.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, nameBuf, body);
		centrals.push(central, nameBuf);
		offset += local.length + nameBuf.length + body.length;
	}
	const directory = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, directory, end]);
}

/** Serves the ZIP file with range requests at `/water.zip`, and without them at `/no-ranges.zip`. */
function serve(zip: Buffer): Server {
	return createServer((req, res) => {
		if (req.url === '/no-ranges.zip') return void res.writeHead(200).end(zip);
		if (req.url !== '/water.zip') return void res.writeHead(404).end();
		const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
		if (!match) return void res.writeHead(200).end(zip);
		const start = match[1] === '' ? Math.max(0, zip.length - Number(match[2])) : Number(match[1]);
		const end = match[1] === '' || match[2] === '' ? zip.length - 1 : Math.min(Number(match[2]), zip.length - 1);
		res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${zip.length}` });
		res.end(zip.subarray(start, end + 1));
	});
}

describe('RemoteZip', () => {
	let server: Server;
	let base: string;
	let zip: RemoteZip;

	beforeAll(async () => {
		const files = [
			{ name: 'water_polygons.cpg', data: Buffer.from('UTF-8'), deflate: false },
			{ name: 'water_polygons.prj', data: Buffer.from(WKT), deflate: true },
		];
		server = serve(buildZip(files));
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		zip = await RemoteZip.open(`${base}/water.zip`);
	});

	afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

	it('lists the entries', () => {
		expect(zip.getEntries().map((e) => e.filename)).toEqual(['water_polygons.cpg', 'water_polygons.prj']);
	});

	it('extracts a stored (uncompressed) entry', async () => {
		const cpg = zip.getEntries().find((e) => e.filename.endsWith('.cpg'))!;
		expect(cpg.compressionMethod).toBe(0);
		expect((await zip.extract(cpg)).toString('utf-8')).toBe('UTF-8');
	});

	it('extracts a deflated entry', async () => {
		const prj = zip.getEntries().find((e) => e.filename.endsWith('.prj'))!;
		expect(prj.compressionMethod).toBe(8);
		expect(prj.compressedSize).toBeLessThan(prj.uncompressedSize);
		expect((await zip.extract(prj)).toString('utf-8')).toBe(WKT);
	});

	it('extracts a deflated entry to a file', async () => {
		const prj = zip.getEntries().find((e) => e.filename.endsWith('.prj'))!;
		const dir = mkdtempSync(join(tmpdir(), 'remote-zip-'));
		try {
			await zip.extractToFile(prj, join(dir, 'water.prj'));
			expect(readFileSync(join(dir, 'water.prj'), 'utf-8')).toBe(WKT);
		} finally {
			safeRm(dir);
		}
	});

	it('throws for a missing file', async () => {
		await expect(RemoteZip.open(`${base}/missing.zip`)).rejects.toThrow('404');
	});

	it('throws for a server without range requests', async () => {
		await expect(RemoteZip.open(`${base}/no-ranges.zip`)).rejects.toThrow('requires range support');
	});
});
