import { describe, expect, it } from 'vitest';
import { addReloadScript, resolveWebPath } from './status-dev.ts';

describe('resolveWebPath', () => {
	it('finds files in web/', () => {
		expect(resolveWebPath('/repo/web', '/')).toBe('/repo/web/index.html');
		expect(resolveWebPath('/repo/web', '/style.json?x=1')).toBe('/repo/web/style.json');
	});

	it('never leaves web/', () => {
		// The URL parser already removes `..`, also written as `%2e%2e`.
		expect(resolveWebPath('/repo/web', '/../config.env')).toBe('/repo/web/config.env');
		expect(resolveWebPath('/repo/web', '/%2e%2e/config.env')).toBe('/repo/web/config.env');
		// An encoded slash only becomes one after parsing.
		expect(resolveWebPath('/repo/web', '/..%2fconfig.env')).toBeUndefined();
		expect(resolveWebPath('/repo/web', '/..%2fweb-other/x')).toBeUndefined();
	});
});

it('addReloadScript puts the script before </body>', () => {
	const html = addReloadScript('<html><body><p>x</p></body></html>');
	expect(html).toMatch(/<p>x<\/p><script>[\s\S]*__version[\s\S]*<\/script><\/body><\/html>$/);
});
