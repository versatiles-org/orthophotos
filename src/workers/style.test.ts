import { expect, it } from 'vitest';
import { getPaint, noPaint, paintLine } from './style.ts';

it('colours only in a terminal, and not with NO_COLOR', () => {
	expect(getPaint({ isTTY: false }, {})).toBe(noPaint);
	expect(getPaint({ isTTY: true }, { NO_COLOR: '1' })).toBe(noPaint);
	const paint = getPaint({ isTTY: true }, {});
	expect(paint('failed', 'problem')).toBe('\x1b[31mfailed\x1b[39m');
	expect(paint('idle', 'notice')).toBe('\x1b[33midle\x1b[39m');
});

it('marks the lines that start with ! as problems', () => {
	const paint = (text: string) => `<${text}>`;
	expect(paintLine('! hr failed on a.', paint)).toBe('<! hr failed on a.>');
	expect(paintLine('Queue: hr', paint)).toBe('Queue: hr');
});
