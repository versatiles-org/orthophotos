import { describe, expect, test } from 'vitest';
import { checkFileUrl, downloadUsableFile, findExistingFile, sheetName, sheetsInOutline } from './fi.ts';

describe('sheetName', () => {
	test('names 1:10,000 sheets as NLS does', () => {
		// South-west corners and names from NLS's map sheet division (karttalehtijako_koko_suomi).
		expect(sheetName(20000, 6570000)).toBe('K2311A');
		expect(sheetName(20000, 6576000)).toBe('K2311B');
		expect(sheetName(26000, 6570000)).toBe('K2311C');
		expect(sheetName(86000, 6684000)).toBe('L2332H');
	});

	test('names a sheet by any point inside it', () => {
		expect(sheetName(91999, 6689999)).toBe('L2332H');
	});
});

describe('sheetsInOutline', () => {
	test('keeps the sheets around an outline', () => {
		// About 0.1° around 19.55° E, 60.1° N, which lies in L2332H.
		const square = {
			type: 'Polygon' as const,
			coordinates: [
				[
					[19.5, 60.05],
					[19.6, 60.05],
					[19.6, 60.15],
					[19.5, 60.15],
					[19.5, 60.05],
				],
			],
		};
		const ids = sheetsInOutline(square).map((s) => s.id);
		expect(ids).toContain('L2332H');
		expect(ids).not.toContain('K2311A');
		expect(ids.length).toBeLessThan(40);
	});
});

describe('checkFileUrl', () => {
	test('accepts only files of the service itself', () => {
		const url = 'https://avoin-paikkatieto.maanmittauslaitos.fi/tiedostopalvelu/dl/x/L2332H.jp2';
		expect(checkFileUrl(url)).toBe(url);
		for (const other of [
			'https://example.org/L2332H.jp2',
			'http://avoin-paikkatieto.maanmittauslaitos.fi/tiedostopalvelu/dl/x/L2332H.jp2',
			'file:///etc/passwd.jp2',
			'-K/tmp/config.jp2',
		]) {
			expect(() => checkFileUrl(other)).toThrow('elsewhere');
		}
	});
});

describe('findExistingFile', () => {
	const files: Record<number, string> = { 9999: '2021', 2021: '2021', 2015: '2015' };
	const find = async (sheet: string, year = 9999) =>
		files[year] ? { url: `https://example.org/${files[year]}/${sheet}.jp2`, year: files[year] } : undefined;

	test('takes the newest file if it is there', async () => {
		const file = await findExistingFile('Q4212G', find, async () => true);
		expect(file?.year).toBe('2021');
	});

	test('goes back year by year if the newest file is missing', async () => {
		const asked: (number | undefined)[] = [];
		const counting = (sheet: string, year?: number) => (asked.push(year), find(sheet, year));
		const file = await findExistingFile('Q4212H', counting, async (url) => !url.includes('/2021/'));
		expect(file?.url).toBe('https://example.org/2015/Q4212H.jp2');
		expect(asked).toEqual([undefined, 2020, 2019, 2018, 2017, 2016, 2015]);
	});

	test('fails if no file of the sheet is there', async () => {
		await expect(findExistingFile('Q4212H', find, async () => false)).rejects.toThrow('no older one');
	});

	test('leaves a sheet without any file empty', async () => {
		expect(
			await findExistingFile(
				'X0000A',
				async () => undefined,
				async () => true,
			),
		).toBeUndefined();
	});
});

describe('downloadUsableFile', () => {
	// N4343G in December 2026: the newest file, from 2026, is black everywhere; 2023 and 2020 have imagery.
	const files: Record<number, string> = { 9999: '2026', 2026: '2026', 2023: '2023', 2020: '2020' };
	const find = async (sheet: string, year = 9999) =>
		files[year] ? { url: `https://example.org/${files[year]}/${sheet}.jp2`, year: files[year] } : undefined;

	function downloads(black: string[]) {
		const downloaded: string[] = [];
		return {
			downloaded,
			download: async (file: { year: string }) => void downloaded.push(file.year),
			isBlack: async () => black.includes(downloaded.at(-1) ?? ''),
		};
	}

	test('keeps the newest file if it has imagery', async () => {
		const { downloaded, download, isBlack } = downloads([]);
		const file = await downloadUsableFile('N4343G', find, async () => true, download, isBlack);
		expect(file?.year).toBe('2026');
		expect(downloaded).toEqual(['2026']);
	});

	test('takes the newest older file if the newest is all black', async () => {
		const { downloaded, download, isBlack } = downloads(['2026']);
		const file = await downloadUsableFile('N4343G', find, async () => true, download, isBlack);
		expect(file?.url).toBe('https://example.org/2023/N4343G.jp2');
		expect(downloaded).toEqual(['2026', '2023']);
	});

	test('goes on while the older files are all black too', async () => {
		const { downloaded, download, isBlack } = downloads(['2026', '2023']);
		const file = await downloadUsableFile('N4343G', find, async () => true, download, isBlack);
		expect(file?.year).toBe('2020');
		expect(downloaded).toEqual(['2026', '2023', '2020']);
	});

	test('fails if every file is all black', async () => {
		const { download, isBlack } = downloads(['2026', '2023', '2020']);
		await expect(downloadUsableFile('N4343G', find, async () => true, download, isBlack)).rejects.toThrow(
			'all black, and there is no older one',
		);
	});

	test('downloads nothing for a sheet without any file', async () => {
		const { downloaded, download, isBlack } = downloads([]);
		const none = async () => undefined;
		expect(await downloadUsableFile('X0000A', none, async () => true, download, isBlack)).toBeUndefined();
		expect(downloaded).toEqual([]);
	});
});
