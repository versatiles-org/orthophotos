/**
 * Assembles neighbouring items of a region into one container as soon as all of them are tiled.
 *
 * The tiles along the edge of an image are partly transparent and therefore stored without loss, about
 * 16 times the size of an opaque tile. In a region of small images they take most of the local space: 83 %
 * in a test with 2 km squares of Baden-Württemberg. Once the neighbours are added, most are opaque.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeRm } from './fs.ts';
import { runMosaicAssemble } from './versatiles.ts';

/**
 * The order in which items are passed to `mosaic assemble`, which draws earlier ones on top: highest
 * `rank` first, then by ID, so it never depends on the file system.
 */
export function orderTileIds(ids: string[], rank: (id: string) => number = () => 0): string[] {
	return [...ids].sort((a, b) => rank(b) - rank(a) || (a < b ? -1 : a > b ? 1 : 0));
}

/** Group of the item at `x`/`y`: all items in the same square with sides of `size`, in the same unit. */
export function blockId(x: number, y: number, size: number): string {
	return `${Math.floor(x / size)}_${Math.floor(y / size)}`;
}

/**
 * The groups of a region, in `<dataDir>/groups/`. Each has a container and, next to it, a list of the IDs
 * in it (`.items`), which is written last: without it, the container doesn't count.
 */
export class TileGroups {
	readonly #dir: string;
	readonly #destFor: (id: string) => string;
	readonly #rank: (id: string) => number;
	/** IDs of the items of each group. */
	readonly #members = new Map<string, Set<string>>();
	readonly #groupOf = new Map<string, string>();
	/** IDs of the items that the container of a group already holds. */
	readonly #assembled = new Map<string, Set<string>>();
	/** Number of items of each group that this run still has to process. */
	readonly #open = new Map<string, number>();
	/** One assembly at a time, as it uses all cores. */
	#queue: Promise<void> = Promise.resolve();

	/**
	 * @param destFor - Path of the container of a single item.
	 * @param rank - Items with a higher rank are drawn over the others of their group. Default: all equal.
	 */
	constructor(
		dataDir: string,
		items: { id: string; group: string }[],
		destFor: (id: string) => string,
		rank: (id: string) => number = () => 0,
	) {
		this.#dir = join(dataDir, 'groups');
		this.#destFor = destFor;
		this.#rank = rank;
		mkdirSync(this.#dir, { recursive: true });
		for (const { id, group } of items) {
			if (!/^[\w-]+$/.test(group)) throw new Error(`Invalid group "${group}" of item "${id}"`);
			const members = this.#members.get(group);
			if (members) members.add(id);
			else this.#members.set(group, new Set([id]));
			this.#groupOf.set(id, group);
		}
		for (const name of readdirSync(this.#dir)) {
			if (name.startsWith('.')) {
				// Unfinished, from an earlier run
				safeRm(join(this.#dir, name));
			} else if (name.endsWith('.items')) {
				const group = name.slice(0, -'.items'.length);
				if (!existsSync(this.#container(group))) continue;
				const ids = readFileSync(join(this.#dir, name), 'utf-8').split('\n').filter(Boolean);
				this.#assembled.set(group, new Set(ids));
				// Left if the earlier run was stopped right after it had assembled the group
				for (const id of ids) safeRm(destFor(id));
			}
		}
	}

	#container(group: string): string {
		return join(this.#dir, `${group}.versatiles`);
	}

	/** Whether the container of its group already holds this item. */
	has(id: string): boolean {
		return this.#assembled.get(this.#groupOf.get(id)!)?.has(id) ?? false;
	}

	/** Number of items in the containers of all groups. */
	get size(): number {
		return [...this.#assembled.values()].reduce((sum, ids) => sum + ids.size, 0);
	}

	/** Paths of the containers of all groups. */
	get containers(): string[] {
		return [...this.#assembled.keys()].sort().map((group) => this.#container(group));
	}

	/** Sorts items by group, with the groups in order of their first item. */
	sort<T extends { id: string }>(items: T[]): T[] {
		const sorted = new Map<string, T[]>();
		for (const item of items) {
			const group = this.#groupOf.get(item.id)!;
			const list = sorted.get(group);
			if (list) list.push(item);
			else sorted.set(group, [item]);
		}
		return [...sorted.values()].flat();
	}

	/** Sets the items that this run still has to process, and assembles the groups that have none. */
	async start(open: { id: string }[]): Promise<void> {
		this.#open.clear();
		for (const { id } of open) {
			const group = this.#groupOf.get(id)!;
			this.#open.set(group, (this.#open.get(group) ?? 0) + 1);
		}
		for (const group of this.#members.keys()) {
			if (!this.#open.has(group)) await this.#assemble(group);
		}
	}

	/**
	 * Call it for every item that is tiled or has no imagery, but not for a failed one: its group stays
	 * open, so that the next run can complete it. Assembles the group if this was its last item.
	 */
	async finish(id: string): Promise<void> {
		const group = this.#groupOf.get(id)!;
		const open = this.#open.get(group)! - 1;
		this.#open.set(group, open);
		if (open > 0) return;
		this.#queue = this.#queue.then(() => this.#assemble(group));
		await this.#queue;
	}

	async #assemble(group: string): Promise<void> {
		const assembled = this.#assembled.get(group) ?? new Set<string>();
		const added = orderTileIds(
			[...this.#members.get(group)!].filter((id) => !assembled.has(id) && existsSync(this.#destFor(id))),
			this.#rank,
		);
		if (added.length === 0) return;

		const container = this.#container(group);
		const filelist = join(this.#dir, `.${group}.txt`);
		const temp = join(this.#dir, `.tmp.${group}.versatiles`);
		const inputs = added.map(this.#destFor);
		if (assembled.size > 0) {
			// Only if the list of items has changed since it was assembled. Items that outrank all in the
			// container are drawn over it.
			const highest = [...assembled].reduce((max, id) => Math.max(max, this.#rank(id)), -Infinity);
			const above = added.filter((id) => this.#rank(id) > highest).length;
			inputs.splice(above, 0, container);
		}
		try {
			writeFileSync(filelist, inputs.join('\n'));
			// Without loss, or the edge tiles of the group would be compressed lossily here and in the merge.
			await runMosaicAssemble(filelist, temp, { lossless: true, quiet: true, maxBufferSize: '4g' });
			renameSync(temp, container);
		} finally {
			safeRm(filelist);
			safeRm(temp);
		}

		const ids = new Set([...assembled, ...added]);
		const list = join(this.#dir, `${group}.items`);
		const tempList = join(this.#dir, `.${group}.items`);
		writeFileSync(tempList, [...ids].join('\n') + '\n');
		renameSync(tempList, list);
		this.#assembled.set(group, ids);
		for (const id of added) safeRm(this.#destFor(id));
	}
}
