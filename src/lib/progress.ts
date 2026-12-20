/**
 * Progress tracker with bar display and ETA calculation.
 *
 * Usage:
 *   const progress = createProgress(total, { labels: ['converted', 'skipped'] });
 *   progress.tick('converted');
 *   progress.tick('skipped');
 *   progress.done();
 */

function formatDuration(seconds: number): string {
	if (seconds < 60) return `${Math.round(seconds)}s`;
	if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
	if (seconds < 86400) {
		const h = Math.floor(seconds / 3600);
		const m = Math.round((seconds % 3600) / 60);
		return `${h}h ${m}m`;
	}
	const d = Math.floor(seconds / 86400);
	const h = Math.round((seconds % 86400) / 3600);
	return `${d}d ${h}h`;
}

function renderBar(done: number, total: number, width: number): string {
	const fraction = total > 0 ? done / total : 0;
	const filled = Math.round(fraction * width);
	return '[' + '='.repeat(filled) + (filled < width ? '>' : '') + ' '.repeat(Math.max(0, width - filled - 1)) + ']';
}

export interface Progress {
	/** Record progress. `amount` defaults to 1; pass a byte count for size-weighted progress. */
	tick(label: string, amount?: number): void;
	/** Get the current count for a label. */
	count(label: string): number;
	/** Print final summary and newline. */
	done(): void;
}

/** The state of a progress bar at one moment. */
export interface ProgressSnapshot {
	done: number;
	total: number;
	/** Seconds left at the average speed so far; undefined until something is done. */
	secondsLeft?: number;
}

let progressListener: ((snapshot: ProgressSnapshot) => void) | undefined;

/**
 * Calls `listener` whenever a bar with `report: true` is drawn (at most once per second), so that
 * `./run.sh` can save the progress for `./workers.sh`. `undefined` removes the listener.
 */
export function setProgressListener(listener: ((snapshot: ProgressSnapshot) => void) | undefined): void {
	progressListener = listener;
}

export interface ProgressOptions {
	/** Labels to display, in order. */
	labels: string[];
	/** Bar width in characters. Default: 30. */
	barWidth?: number;
	/** Non-TTY log interval (every N items). Default: 100. */
	logInterval?: number;
	/** Emit OSC 9;4 terminal progress sequences (for tab/titlebar progress). Default: false. */
	terminalProgress?: boolean;
	/**
	 * Items that were finished before this run, per label. They count as done, but not as work of
	 * this run, so the ETA of a resumed run is right. `total` includes them.
	 */
	initial?: Record<string, number>;
	/**
	 * Labels of items that take next to no time, such as images that don't exist. They count as done,
	 * but the ETA ignores them, or a long run of them would make it far too short. The items left are
	 * all expected to be work, so the ETA is rather too long while more such items are to come.
	 */
	idle?: string[];
	/** Whether this bar stands for the running task and is passed to `setProgressListener`. Default: false. */
	report?: boolean;
	/** Title prefix shown in the terminal window title (e.g., region code). Only used when terminalProgress is true. */
	title?: string;
}

export function createProgress(total: number, options: ProgressOptions): Progress {
	const { labels, barWidth = 30, logInterval = 100, terminalProgress = false } = options;
	const counts = new Map<string, number>();
	for (const l of labels) counts.set(l, options.initial?.[l] ?? 0);
	const { idle = [], initial = {} } = options;

	const startTime = performance.now();
	const isTTY = process.stderr.isTTY ?? false;

	function getState() {
		let done = 0;
		let worked = 0;
		for (const [label, n] of counts) {
			done += n;
			if (!idle.includes(label)) worked += n - (initial[label] ?? 0);
		}
		const remaining = total - done;
		const elapsedMs = performance.now() - startTime;
		const secondsLeft = worked > 0 ? ((elapsedMs / worked) * remaining) / 1000 : undefined;
		const percent = total > 0 ? Math.min(done / total, 1) * 100 : 0;
		const eta = secondsLeft === undefined ? '' : formatDuration(secondsLeft);
		return { done, percent, eta, secondsLeft };
	}

	function render(): string {
		const { done, eta } = getState();
		const etaStr = eta ? ` | ETA: ${eta}` : '';
		const stats = labels.map((l) => `${counts.get(l) ?? 0} ${l}`).join(', ');
		return `  ${renderBar(done, total, barWidth)} ${done}/${total} | ${stats}${etaStr}`;
	}

	const inTmux = !!process.env['TMUX'];

	function writeOsc(seq: string) {
		if (!isTTY || !terminalProgress) return;
		if (inTmux) {
			// Wrap in DCS passthrough so tmux forwards it to the outer terminal
			process.stderr.write(`\x1bPtmux;\x1b${seq}\x1b\\`);
		} else {
			process.stderr.write(seq);
		}
	}

	function osc9(percent: number) {
		writeOsc(`\x1b]9;4;1;${Math.round(percent)}\x07`);
	}

	function osc9Clear() {
		writeOsc('\x1b]9;4;0;0\x07');
	}

	function setTitle(text: string) {
		writeOsc(`\x1b]1;${text}\x07`);
	}

	function clearTitle() {
		writeOsc('\x1b]1;\x07');
	}

	function updateTerminal() {
		const { percent, eta } = getState();
		osc9(percent);
		if (options.title) {
			setTitle(`${options.title} | ${Math.round(percent)}%${eta ? ` | ${eta} left` : ''}`);
		}
	}

	function clearTerminal() {
		osc9Clear();
		if (options.title) clearTitle();
	}

	// Clear OSC progress and title on process exit/kill
	if (terminalProgress) {
		const cleanup = () => clearTerminal();
		process.on('exit', cleanup);
		process.on('SIGINT', () => {
			cleanup();
			process.exit(130);
		});
		process.on('SIGTERM', () => {
			cleanup();
			process.exit(143);
		});
	}

	let lastDrawTime = 0;
	let pendingTimer: NodeJS.Timeout | null = null;
	let finished = false;
	// Non-TTY: last multiple of logInterval that was logged. Draws are throttled, so `done`
	// can skip past a multiple between draws; logging on crossing one keeps the log complete.
	let lastLoggedStep = -1;

	function draw() {
		if (finished) return;
		const now = performance.now();
		const elapsed = now - lastDrawTime;

		if (elapsed < 1000) {
			// Schedule a deferred draw if not already pending
			if (pendingTimer === null) {
				pendingTimer = setTimeout(() => {
					pendingTimer = null;
					if (!finished) drawNow();
				}, 1000 - elapsed);
			}
			return;
		}

		drawNow();
	}

	function notifyListener() {
		if (!options.report) return;
		const { done, secondsLeft } = getState();
		progressListener?.({ done, total, secondsLeft });
	}

	function drawNow() {
		lastDrawTime = performance.now();
		notifyListener();
		const line = render();
		if (isTTY) {
			// \x1b[K clears from cursor to end of line, so shorter re-renders don't
			// leave trailing chars from the previous draw (e.g. "ETA: 0sss").
			process.stderr.write(`\r${line}\x1b[K`);
			updateTerminal();
		} else {
			const step = Math.floor(getState().done / logInterval);
			if (step > lastLoggedStep) {
				lastLoggedStep = step;
				console.log(line);
			}
		}
	}

	drawNow();

	return {
		tick(label: string, amount: number = 1) {
			counts.set(label, (counts.get(label) ?? 0) + amount);
			draw();
		},

		count(label: string): number {
			return counts.get(label) ?? 0;
		},

		done() {
			finished = true;
			if (pendingTimer !== null) {
				clearTimeout(pendingTimer);
				pendingTimer = null;
			}
			notifyListener();
			clearTerminal();
			if (isTTY) process.stderr.write(`\r\x1b[K`);
			const stats = labels.map((l) => `${counts.get(l) ?? 0} ${l}`).join(', ');
			console.log(`  Done: ${stats}`);
		},
	};
}
