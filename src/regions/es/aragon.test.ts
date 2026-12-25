import { describe, expect, test } from 'vitest';
import { mtn50Sheet, parseMunicipalities, parseProducts, productsToItems } from './aragon.ts';

const PATH = 'https://icearagon.aragon.es/datosdescarga/descarga.php?file=/Ortofotos/PNOA/2024/117/';
const product = (name: string, path = PATH) => ({ name, path, descargas: '.jpg.zip' });

describe('parseMunicipalities', () => {
	test('reads the codes of the lines <name>;<code>, after the HTML of the JSP', () => {
		const text = ' <html>\n <body>\n <!-- comment -->\nHuesca;22125\nZaragoza;50297\nTeruel;44216\n';
		expect(parseMunicipalities(text)).toEqual(['22125', '50297', '44216']);
	});
});

describe('parseProducts', () => {
	test('reads a list that ends with a comma', () => {
		const text = '\n\n\t{"productos":[{ "name":"PNOA_117_8_8_2024_25830","path":"p/","descargas":".jpg.zip"},]}\n';
		expect(parseProducts(text)).toEqual([{ name: 'PNOA_117_8_8_2024_25830', path: 'p/', descargas: '.jpg.zip' }]);
	});

	test('reads an empty list', () => {
		expect(parseProducts('\t{"productos":[]}')).toEqual([]);
	});
});

describe('productsToItems', () => {
	test('keeps each sheet once, with its download link, sorted', () => {
		const items = productsToItems([
			product('PNOA_118_1_5_2024_25830', PATH.replace('/117/', '/118/')),
			product('PNOA_117_8_8_2024_25830'),
			product('PNOA_117_8_8_2024_25830'),
		]);
		expect(items).toEqual([
			{ id: '117_8_8', url: `${PATH}PNOA_117_8_8_2024_25830.jpg.zip` },
			{ id: '118_1_5', url: `${PATH.replace('/117/', '/118/')}PNOA_118_1_5_2024_25830.jpg.zip` },
		]);
	});

	test('refuses a sheet of another year', () => {
		expect(() => productsToItems([product('PNOA_117_8_8_2021_25830')])).toThrow(/unexpected sheet name/);
	});

	test('refuses a download link on another server', () => {
		expect(() => productsToItems([product('PNOA_117_8_8_2024_25830', 'https://example.com/')])).toThrow(
			/unexpected download link/,
		);
	});
});

describe('mtn50Sheet', () => {
	test('is the first part of the ID', () => {
		expect(mtn50Sheet('117_8_8')).toBe('117');
	});
});
