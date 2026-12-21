/**
 * Colours for the output of `./workers.sh`: only for what needs a look, so a calm overview stays plain. The text
 * says the same without them (`!`, `failed`, `nothing done for …`), and they follow the colours of the terminal.
 */

import { styleText } from 'node:util';

/** `problem`: something has to be done now, red. `notice`: worth a look, such as unused capacity, yellow. */
export type Tone = 'problem' | 'notice';

export type Paint = (text: string, tone: Tone) => string;

export const noPaint: Paint = (text) => text;

/** Colours for a terminal; none in a pipe, or with `NO_COLOR` (https://no-color.org). */
export function getPaint(stream: { isTTY?: boolean } = process.stdout, env = process.env): Paint {
	if (!stream.isTTY || env.NO_COLOR) return noPaint;
	return (text, tone) => styleText(tone === 'problem' ? 'red' : 'yellow', text, { validateStream: false });
}

/** Marks a line below the table that starts with `!` as a problem. */
export function paintLine(line: string, paint: Paint): string {
	return line.startsWith('!') ? paint(line, 'problem') : line;
}
