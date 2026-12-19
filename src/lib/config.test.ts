import { expect, test } from 'vitest';
import { getConfig, parseWorkers } from './config.ts';

test('getConfig - dirData is set from env', () => {
	const config = getConfig();
	expect(typeof config.dirData).toBe('string');
	expect(config.dirData.length).toBeGreaterThan(0);
});

test('getConfig - dirTemp is set from env', () => {
	const config = getConfig();
	expect(typeof config.dirTemp).toBe('string');
	expect(config.dirTemp.length).toBeGreaterThan(0);
});

test('getConfig - ssh is populated when ssh_host is set', () => {
	const config = getConfig();
	if (process.env['ssh_host']) {
		expect(config.ssh).toBeDefined();
		expect(config.ssh!.host).toBe(process.env['ssh_host']);
		expect(config.ssh!.dir).toBeDefined();
	}
});

test('getConfig - ssh is undefined when ssh_host is not set', () => {
	const config = getConfig();
	if (!process.env['ssh_host']) {
		expect(config.ssh).toBeUndefined();
	}
});

test('parseWorkers - splits addresses and folders', () => {
	expect(parseWorkers('')).toEqual([]);
	expect(parseWorkers(' root@a.example.org, b:/srv/ortho\nroot@192.0.2.1 ')).toEqual([
		{ address: 'root@a.example.org', dir: 'orthophotos' },
		{ address: 'b', dir: '/srv/ortho' },
		{ address: 'root@192.0.2.1', dir: 'orthophotos' },
	]);
});

test('parseWorkers - rejects what could be an ssh option or a shell command', () => {
	for (const entry of ['-oProxyCommand=x', 'root@-x', "a:/b';id", 'a:$(id)', 'a;id', 'a:']) {
		expect(() => parseWorkers(entry)).toThrow('Invalid entry');
	}
});
