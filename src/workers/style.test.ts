import { expect, it } from 'vitest';
import { getPaint, noPaint, paintLine, percentToRgb } from './style.ts';

it('colours only in a terminal, and not with NO_COLOR', () => {
	expect(getPaint({ isTTY: false }, {})).toBe(noPaint);
	expect(getPaint({ isTTY: true }, { NO_COLOR: '1' })).toBe(noPaint);
	const paint = getPaint({ isTTY: true }, {});
	expect(paint('failed', 'problem')).toBe('\x1b[31mfailed\x1b[39m');
	expect(paint('idle', 'notice')).toBe('\x1b[33midle\x1b[39m');
	expect(paint(`a ${paint('failed', 'problem')} b`, 'bold')).toBe('\x1b[1ma \x1b[31mfailed\x1b[39m b\x1b[22m');
	expect(paint('85 %', 100)).toBe('\x1b[38;2;76;196;106m85 %\x1b[39m');
});

it('blends the scale from red through yellow to green', () => {
	expect([0, 25, 50, 100].map(percentToRgb)).toEqual([
		[244, 82, 92],
		[246, 146, 88],
		[247, 209, 84],
		[76, 196, 106],
	]);
	expect([percentToRgb(-5), percentToRgb(130)]).toEqual([percentToRgb(0), percentToRgb(100)]);
});

it('marks the lines that start with ! as problems', () => {
	const paint = (text: string) => `<${text}>`;
	expect(paintLine('! hr failed on a.', paint)).toBe('<! hr failed on a.>');
	expect(paintLine('Queue: hr', paint)).toBe('Queue: hr');
});
