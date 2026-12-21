import { expect, it } from 'vitest';
import { formatRetryName, judgeFailure, parseRetryName, RETRY_DELAYS_MS } from './retry.ts';

const HOUR = 60 * 60 * 1000;

it('tries a region twice more on the same worker, after 1 and 4 hours', () => {
	expect(RETRY_DELAYS_MS).toEqual([HOUR, 4 * HOUR]);
	const first = judgeFailure(undefined, 'a', 0);
	expect(first).toEqual({ worker: 'a', failures: 1, notBefore: HOUR });
	if (first === 'failed') return;
	const second = judgeFailure(first, 'a', 2 * HOUR);
	expect(second).toEqual({ worker: 'a', failures: 2, notBefore: 6 * HOUR });
	if (second === 'failed') return;
	expect(judgeFailure(second, 'a', 7 * HOUR)).toBe('failed');
});

it('counts anew on another worker', () => {
	expect(judgeFailure({ worker: 'a', failures: 2, notBefore: 0 }, 'b', 0)).toEqual({
		worker: 'b',
		failures: 1,
		notBefore: HOUR,
	});
});

it('names a mark so that it can be read again', () => {
	const retry = { worker: 'salty-otter', failures: 2, notBefore: 1_800_000_000_000 };
	const name = formatRetryName('de.baden_wuerttemberg', retry);
	expect(name).toBe('de.baden_wuerttemberg@salty-otter@2@1800000000');
	expect(parseRetryName(name)).toEqual({ name: 'de.baden_wuerttemberg', retry });
	expect(parseRetryName('hr')).toBeUndefined();
});
