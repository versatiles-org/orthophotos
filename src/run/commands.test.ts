import { expect, test, vi } from 'vitest';
import { checkRequiredCommands, checkVersatilesVersion, runSshCommand } from './commands.ts';
import { getConfig } from '../lib/index.ts';

// Mock runCommand from lib/command.ts
vi.mock('../lib/command.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('../lib/command.ts')>();
	return {
		...original,
		runCommand: vi
			.fn()
			.mockResolvedValue({ success: true, code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() }),
	};
});

import { runCommand } from '../lib/command.ts';

// Builds use the binary of versatiles.version; its own tests are in versatiles-bin.test.ts.
vi.mock('../lib/versatiles-bin.ts', () => ({ getVersatilesBinary: () => 'versatiles' }));
const mockRunCommand = vi.mocked(runCommand);

/**
 * Builds a mock `runCommand` driver for tests of `checkRequiredCommands`. Every
 * `which` invocation succeeds; every `versatiles mosaic --help` invocation
 * returns the provided help text on stdout.
 */
function mockMosaicHelp(helpText: string): void {
	mockRunCommand.mockImplementation(async (cmd: string, args: string[]) => {
		if (cmd === 'versatiles' && args[0] === 'mosaic' && args[1] === '--help') {
			return { success: true, code: 0, stdout: new TextEncoder().encode(helpText), stderr: new Uint8Array() };
		}
		return { success: true, code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() };
	});
}

const MOSAIC_HELP_OK = `Tile and assemble image mosaics.

Usage: versatiles mosaic [OPTIONS] <COMMAND>

Commands:
  tile      Tile a georeferenced raster into a .versatiles container
  assemble  Combine many tile containers into a single mosaic

Options:
  -h, --help  Print help
`;

test('checkRequiredCommands - succeeds when all commands and mosaic subcommands exist', async () => {
	mockMosaicHelp(MOSAIC_HELP_OK);
	await checkRequiredCommands();
	expect(mockRunCommand).toHaveBeenCalledWith('which', expect.any(Array), expect.any(Object));
	expect(mockRunCommand).toHaveBeenCalledWith('versatiles', ['mosaic', '--help'], expect.any(Object));
});

test('checkRequiredCommands - throws listing missing commands', async () => {
	mockRunCommand.mockRejectedValue(new Error('not found'));
	await expect(checkRequiredCommands()).rejects.toThrow('Missing required commands');
});

test('checkRequiredCommands - throws when `versatiles mosaic tile` is missing', async () => {
	mockMosaicHelp(`Tile and assemble image mosaics.

Usage: versatiles mosaic [OPTIONS] <COMMAND>

Commands:
  assemble  Combine many tile containers into a single mosaic
`);
	await expect(checkRequiredCommands()).rejects.toThrow(/missing required subcommand.*tile/);
});

test('checkRequiredCommands - throws when `versatiles mosaic assemble` is missing', async () => {
	mockMosaicHelp(`Tile and assemble image mosaics.

Usage: versatiles mosaic [OPTIONS] <COMMAND>

Commands:
  tile  Tile a georeferenced raster into a .versatiles container
`);
	await expect(checkRequiredCommands()).rejects.toThrow(/missing required subcommand.*assemble/);
});

test.each([
	['versatiles 5.19.0\n', undefined],
	['versatiles 5.100.0\n', undefined],
	['versatiles 10.0.0\n', undefined],
	['versatiles 5.18.1\n', '5.19.0 or later is required, but 5.18.1 is installed'],
	['versatiles 5.9.0\n', '5.19.0 or later is required, but 5.9.0 is installed'],
	['something else\n', 'Could not parse'],
])('checkVersatilesVersion - %j', async (output, error) => {
	const stdout = new TextEncoder().encode(output);
	mockRunCommand.mockResolvedValue({ success: true, code: 0, stdout, stderr: new Uint8Array() });
	const check = expect(checkVersatilesVersion());
	await (error ? check.rejects.toThrow(error) : check.resolves.toBeUndefined());
});

test('runSshCommand - throws when SSH config is missing', async () => {
	const config = getConfig();
	const saved = config.ssh;
	config.ssh = undefined;
	try {
		await expect(runSshCommand('echo test')).rejects.toThrow('SSH configuration is missing');
	} finally {
		config.ssh = saved;
	}
});

test('runSshCommand - calls ssh with correct args', async () => {
	mockRunCommand.mockResolvedValue({ success: true, code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() });
	const config = getConfig();
	config.ssh = { host: 'myhost', port: '2222', keyFile: '/key', dir: '/data' };

	await runSshCommand('ls -la');

	expect(mockRunCommand).toHaveBeenCalledWith('ssh', ['-p', '2222', '-i', '/key', 'myhost', 'ls -la']);
});

test('runSshCommand - omits port and keyFile when not set', async () => {
	mockRunCommand.mockResolvedValue({ success: true, code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() });
	const config = getConfig();
	config.ssh = { host: 'myhost', dir: '/data' };

	await runSshCommand('pwd');

	expect(mockRunCommand).toHaveBeenCalledWith('ssh', ['myhost', 'pwd']);
});
