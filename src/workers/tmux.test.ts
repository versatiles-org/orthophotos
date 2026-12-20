import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SCRIPT = readFileSync(new URL('./tmux.sh', import.meta.url), 'utf-8');
const hasTmux = spawnSync('tmux', ['-V']).status === 0;

// With a tmux server of its own, so that no real session is touched.
describe.skipIf(!hasTmux)('run_in_tmux', () => {
	let dir: string;
	let checkout: string;
	let env: NodeJS.ProcessEnv;

	const tmux = (...args: string[]) => execFileSync('tmux', args, { encoding: 'utf-8', env }).trim();
	const windows = (session: string) => Number(tmux('display-message', '-p', '-t', `${session}:`, '#{session_windows}'));
	const screen = (pane: string) => tmux('capture-pane', '-p', '-t', pane);
	const waitFor = (pane: string, text: RegExp) =>
		vi.waitFor(() => expect(screen(pane)).toMatch(text), { timeout: 5000, interval: 50 });

	/** Opens a window, or a session if there is none of this name, and returns its pane. */
	async function open(session: string, cwd: string, command: string[] = []): Promise<string> {
		const exists = spawnSync('tmux', ['has-session', '-t', session], { env }).status === 0;
		const target = exists ? ['new-window', '-t', `${session}:`] : ['new-session', '-d', '-s', session];
		const pane = tmux(...target, '-P', '-F', '#{pane_id}', '-c', cwd, ...command);
		if (command.length === 0) await waitFor(pane, /[$#]$/); // # for root
		return pane;
	}

	/** Runs a command that leaves a file in its folder, and returns the pane it ran in. */
	async function run(): Promise<string> {
		const input = `${SCRIPT}\nrun_in_tmux 'touch started' && printf '%s' "$pane"`;
		const pane = execFileSync('sh', ['-s'], { encoding: 'utf-8', env, input, cwd: checkout });
		await vi.waitFor(() => expect(existsSync(join(checkout, 'started'))).toBe(true), { timeout: 5000, interval: 50 });
		return pane;
	}

	beforeEach(() => {
		dir = realpathSync(mkdtempSync(join(tmpdir(), 'tmux-')));
		checkout = join(dir, 'checkout');
		mkdirSync(checkout);
		writeFileSync(join(dir, '.bashrc'), "PS1='\\w\\$ '\n");
		writeFileSync(join(dir, '.tmux.conf'), 'set -g default-command "exec bash"\n');
		env = { PATH: process.env.PATH, HOME: dir, TMUX_TMPDIR: dir, TERM: 'xterm', LANG: 'C.UTF-8' };
	});
	afterEach(() => {
		spawnSync('tmux', ['kill-server'], { env });
	});

	it('opens a session if there is none', async () => {
		const pane = await run();
		expect(tmux('display-message', '-p', '-t', pane, '#{session_name}')).toBe('orthophotos');
	});

	it('uses an idle pane, and shows its window', async () => {
		const idle = await open('0', dir);
		await open('0', dir, ['sleep 100']);
		expect(await run()).toBe(idle);
		expect(windows('0')).toBe(2);
		expect(tmux('display-message', '-p', '-t', '0:', '#{pane_id}')).toBe(idle);
	});

	it('prefers an idle pane in the folder of the checkout', async () => {
		await open('0', dir);
		const best = await open('0', checkout);
		await open('0', dir);
		expect(await run()).toBe(best);
	});

	it('opens a window if every pane is in use', async () => {
		// A build that was started with `bash -c` looks like a shell to tmux.
		const build = await open('0', checkout, ["bash -c 'sleep 100; exec bash'"]);
		const typing = await open('0', checkout);
		tmux('send-keys', '-t', typing, '-l', 'rm important');
		await waitFor(typing, /rm important$/);
		const scrolling = await open('0', checkout);
		tmux('copy-mode', '-t', scrolling);
		const pane = await run();
		expect([build, typing, scrolling]).not.toContain(pane);
		expect(windows('0')).toBe(4);
		expect(screen(typing)).toMatch(/rm important$/);
	});

	it.skipIf(process.platform !== 'linux')('uses the session someone is looking at', async () => {
		const watched = await open('watched', dir);
		// Its input stays open, because its end would close the shell.
		const stdio: ('pipe' | 'ignore')[] = ['pipe', 'ignore', 'ignore'];
		const client = spawn('script', ['-qc', 'tmux attach -t watched', '/dev/null'], { env, stdio });
		await vi.waitFor(() => expect(tmux('list-clients')).not.toBe(''), { timeout: 5000 });
		await open('other', dir);
		expect(await run()).toBe(watched);
		client.kill();
	});
});
