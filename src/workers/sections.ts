/**
 * The sections below the table of `./workers.sh`: what has to be done, what is worth a look, and the queue.
 */

import { noPaint, type Paint, type Tone } from './style.ts';

export interface NoticeRow {
	/** Aligned with the cells of the other rows of the notice. */
	cells: string[];
	/** Follows the cells, and is wrapped to the width of the terminal. */
	list?: string[];
}

/** Messages of the same kind. */
export interface Notice {
	/** At most 10 characters. */
	label: string;
	rows: NoticeRow[];
	/** What to do about it, shown once below the rows. Can have several lines. */
	hint?: string;
	/** Shortens long lists to an overview, and says that this command shows all of it. */
	shortenedBy?: string;
}

export interface Section {
	title: string;
	/** Default: the number of rows. */
	count?: number;
	tone?: Tone;
	notices: Notice[];
}

export interface SectionOptions {
	/** Characters per line. */
	width?: number;
	paint?: Paint;
}

const INDENT = '  ';
/** Two spaces after the longest label. */
const LABEL_WIDTH = 12;
/** Limits of a shortened notice. */
const MAX_LINES = 8;
const MAX_LINES_PER_ROW = 2;
/** A list keeps this width in a narrow terminal. */
const MIN_LIST_WIDTH = 20;

/** The width for the sections: long lines are hard to read, also in a wide terminal. */
export function getWidth(stream: { columns?: number } = process.stdout): number {
	return Math.min(stream.columns ?? 120, 120);
}

/** Joins the items with commas to lines. What doesn't fit into `maxLines` is counted: `hr, ch, … +5`. */
export function wrapList(items: string[], width: number, maxLines = Infinity): string[] {
	const lines: string[] = [];
	for (const [i, item] of items.entries()) {
		const after = items.length - 1 - i;
		const text = after > 0 ? `${item},` : item;
		const line = lines.at(-1);
		// The last line needs space for the count, unless all the other items fit.
		const isLast = lines.length === maxLines && `${line} ${items.slice(i).join(', ')}`.length > width;
		const room = isLast ? ` … +${after}`.length : 0;
		if (line !== undefined && line.length + 1 + text.length + room <= width) {
			lines[lines.length - 1] = `${line} ${text}`;
		} else if (lines.length < maxLines) {
			lines.push(text);
		} else {
			lines[lines.length - 1] = `${line} … +${after + 1}`;
			break;
		}
	}
	return lines;
}

function formatNotice({ label, rows, hint, shortenedBy }: Notice, width: number, paint: Paint, tone?: Tone): string[] {
	const columns = Math.max(...rows.map(({ cells }) => cells.length));
	const widths = Array.from({ length: columns }, (_, i) => Math.max(...rows.map(({ cells }) => cells[i]?.length ?? 0)));
	const lines: string[] = [];
	let left: NoticeRow[] = [];
	for (const [i, { cells, list }] of rows.entries()) {
		const start = cells.map((cell, column) => cell.padEnd(widths[column]) + '  ').join('');
		const listWidth = Math.max(MIN_LIST_WIDTH, width - INDENT.length - LABEL_WIDTH - start.length);
		const wrapped = list ? wrapList(list, listWidth, shortenedBy ? MAX_LINES_PER_ROW : undefined) : [''];
		if (shortenedBy && lines.length + wrapped.length > MAX_LINES) {
			left = rows.slice(i);
			break;
		}
		lines.push(...wrapped.map((line, j) => (j === 0 ? start : ' '.repeat(start.length)) + line));
	}
	const painted = lines.map((line, i) => {
		const text = (INDENT + (i === 0 ? label : '').padEnd(LABEL_WIDTH) + line).trimEnd();
		return tone === undefined ? text : paint(text, tone);
	});
	const space = INDENT + ' '.repeat(LABEL_WIDTH);
	const more = left.reduce((sum, { list }) => sum + (list?.length ?? 1), 0);
	if (more > 0) painted.push(`${space}… +${more}`);
	if (hint !== undefined) painted.push(`${space}→ ${hint.replaceAll('\n', `\n${space}  `)}`);
	const isShortened = more > 0 || lines.some((line) => / … \+\d+$/.test(line));
	if (isShortened) painted.push(`${space}→ all: ${shortenedBy}`);
	return painted;
}

/** The sections, separated by empty lines. Those without a notice are left out. */
export function formatSections(sections: Section[], { width = 120, paint = noPaint }: SectionOptions = {}): string {
	return sections
		.filter(({ notices }) => notices.length > 0)
		.map(({ title, tone, notices, count = notices.reduce((sum, { rows }) => sum + rows.length, 0) }) => {
			const heading = `${title} (${count})`;
			return [
				tone === undefined ? heading : paint(heading, tone),
				...notices.flatMap((notice) => formatNotice(notice, width, paint, tone)),
			].join('\n');
		})
		.join('\n\n');
}
