/**
 * Colours for the output of `./workers.sh`. Problems and notices are marked in the colours of the terminal, and the
 * text says the same without them (`!`, `failed`, `nothing done for …`). The CPU usage and the free disk space are
 * coloured on a scale from red through yellow to green, and show their percentage as text.
 */

import { styleText } from 'node:util';

/**
 * `problem`: something has to be done now, red. `notice`: worth a look, such as an idle worker, yellow. A number:
 * a percentage on the scale, 0 red, 50 yellow, 100 green. `bold`: the first row of a worker; colours can be inside.
 */
export type Tone = 'problem' | 'notice' | 'bold' | number;

export type Paint = (text: string, tone: Tone) => string;

export const noPaint: Paint = (text) => text;

/**
 * Evenly spaced from 0 to 100 %. The yellow in the middle keeps the blend of red and green from turning brown, and
 * the colours are muted, as pure red and green look harsh on a dark background.
 */
const STOPS = [
	[244, 82, 92],
	[247, 209, 84],
	[76, 196, 106],
];

/** A percentage (limited to 0–100) as `[r, g, b]`, blended linearly between its two neighbouring stops. */
export function percentToRgb(percent: number): number[] {
	const position = (Math.min(100, Math.max(0, percent)) / 100) * (STOPS.length - 1);
	const i = Math.min(STOPS.length - 2, Math.floor(position));
	const t = position - i;
	return STOPS[i].map((from, c) => Math.round(from + (STOPS[i + 1][c] - from) * t));
}

/** Colours for a terminal; none in a pipe, or with `NO_COLOR` (https://no-color.org). The scale needs 24-bit colour. */
export function getPaint(stream: { isTTY?: boolean } = process.stdout, env = process.env): Paint {
	if (!stream.isTTY || env.NO_COLOR) return noPaint;
	return (text, tone) => {
		if (typeof tone === 'number') return `\x1b[38;2;${percentToRgb(tone).join(';')}m${text}\x1b[39m`;
		const format = tone === 'bold' ? 'bold' : tone === 'problem' ? 'red' : 'yellow';
		return styleText(format, text, { validateStream: false });
	};
}

/** Marks a line below the table that starts with `!` as a problem. */
export function paintLine(line: string, paint: Paint): string {
	return line.startsWith('!') ? paint(line, 'problem') : line;
}
