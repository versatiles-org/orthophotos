/* global maplibregl, rowData, regionFeatures, filesListedOn, statusInfo, resolutionInfo */

// --- Helpers ---

function escapeHtml(s) {
	return String(s).replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);
}

/** A note as HTML: escaped, with `code` and links. */
function formatNote(note) {
	return escapeHtml(note)
		.replace(/`([^`]+)`/g, '<code>$1</code>')
		.replace(/https?:\/\/[^\s<]+[^\s<.,;:)'"]/g, (url) => `<a href="${url}" target="_blank" rel="noopener">${url}</a>`);
}

function statusHtml(status, color) {
	return `<span class="status" style="--status:${color}">${escapeHtml(status)}</span>`;
}

/** Where a region's file is, as of the last listing of the storage box; empty without a listing. */
function fileText(file) {
	if (!filesListedOn) return '';
	if (!file) return 'Not on the storage box';
	const size = `${(file.size / 1e9).toFixed(1)} GB`;
	return file.date ? `Uploaded ${file.date}, ${size}` : size;
}

function link(text, url) {
	if (!text) return '';
	if (!url) return escapeHtml(text);
	return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(text)}</a>`;
}

const STATUS_ORDER = statusInfo.map((s) => s.label);

// --- Columns ---

/**
 * `value` is what the column sorts by, `text` what its filter searches (defaults to `value`),
 * `html` what the cell shows (defaults to the escaped `text`). Numeric columns accept filters such
 * as `>5` or `<=20`. `extra` columns are shown only with "More columns"; the row details show
 * their values too.
 */
const COLUMNS = [
	{
		key: 'status',
		label: 'Status',
		value: (r) => STATUS_ORDER.indexOf(r.status),
		text: (r) => r.status,
		html: (r) => statusHtml(r.status, r.statusColor),
		title: statusInfo.map((s) => `${s.label}: ${s.description}`).join(' '),
		options: STATUS_ORDER.filter((s) => rowData.some((r) => r.status === s)),
	},
	{ key: 'id', label: 'ID', value: (r) => r.id, html: (r) => `<code>${escapeHtml(r.id)}</code>` },
	{ key: 'name', label: 'Name', value: (r) => r.name, wrap: true },
	{ key: 'date', label: 'Imagery', value: (r) => r.date, title: 'Years the imagery was flown' },
	{
		key: 'resolution',
		label: 'Resolution',
		numeric: true,
		value: (r) => r.resolution,
		text: (r) => (r.resolution == null ? '' : `${r.resolution} cm`),
		title: 'Ground resolution of the source imagery',
	},
	{ key: 'releaseDate', label: 'Released', value: (r) => r.releaseDate },
	{
		key: 'checked',
		extra: true,
		label: 'Checked',
		value: (r) => r.checked,
		title: 'Last check of the source for newer data',
	},
	{
		key: 'kbPerTile',
		extra: true,
		label: 'KB/tile',
		numeric: true,
		value: (r) => r.kbPerTile,
		text: (r) => (r.kbPerTile == null ? '' : r.kbPerTile.toFixed(1)),
		title: 'File size divided by the number of tiles over all zoom levels',
	},
	{
		key: 'kbPerKm2',
		extra: true,
		label: 'KB/km²',
		numeric: true,
		value: (r) => r.kbPerKm2,
		text: (r) => (r.kbPerKm2 == null ? '' : r.kbPerKm2.toLocaleString('en-US')),
		title: 'File size divided by the ground area of the tiles at the top zoom level',
	},
	{
		key: 'licenseName',
		extra: true,
		label: 'License',
		value: (r) => r.licenseName,
		html: (r) => link(r.licenseName, r.licenseUrl),
		wrap: true,
	},
	{
		key: 'creatorName',
		extra: true,
		label: 'Creator',
		value: (r) => r.creatorName,
		html: (r) => link(r.creatorName, r.creatorUrl),
		wrap: true,
		wide: true,
	},
	{
		key: 'notes',
		label: 'Notes',
		numeric: true,
		value: (r) => r.notes.length,
		text: (r) => r.notes.join('\n'),
		html: (r) => (r.notes.length ? `<span class="note-count">${r.notes.length}</span>` : ''),
		title: 'Number of notes; the filter searches their text. Click a row to read them.',
	},
];

const textOf = (col, row) => String((col.text ?? col.value)(row) ?? '');

/** CSS classes of a column's cells. Only the columns marked `wrap` break their text into lines. */
const classOf = (col) =>
	[col.numeric && 'num', col.wide && 'wide', col.wrap && 'wrap', col.extra && 'extra'].filter(Boolean).join(' ');

// --- State ---

const EXTRA_COLUMNS_KEY = 'orthophotos-status:extra-columns';
const MAP_SHARE_KEY = 'orthophotos-status:map-share';
const VIEW_KEY = 'orthophotos-status:view';

/** Browser storage can be missing or throw, e.g. in a private window; the page works without it. */
function loadSetting(key) {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function saveSetting(key, value) {
	try {
		localStorage.setItem(key, String(value));
	} catch {
		// Not remembered then.
	}
}

const state = {
	sortKey: 'id',
	sortDir: 1,
	filters: Object.fromEntries(COLUMNS.map((c) => [c.key, ''])),
	/** ID of a row, or of a part of a row. */
	selected: null,
	/** The same for the region under the mouse, on the map or in the table. */
	hovered: null,
	extraColumns: loadSetting(EXTRA_COLUMNS_KEY) === 'true',
	/** What the map and its legend show: 'status' or 'resolution'. */
	view: loadSetting(VIEW_KEY) === 'resolution' ? 'resolution' : 'status',
};

/** The row of an ID, which is the row's own or that of one of its parts. */
function rowOf(id) {
	return rowData.find((r) => r.id === id || r.parts.some((p) => p.id === id));
}

/**
 * A filter of a numeric column: `>5`, `<=20`, `=0`, or a plain number for equality. Several, separated by spaces,
 * must all hold: `>10 <=20`.
 */
function numericTest(filter) {
	const tests = filter
		.trim()
		.replace(/(<=|>=|<|>|=)\s+/g, '$1')
		.split(/\s+/)
		.map((part) => {
			const m = part.match(/^(<=|>=|<|>|=)?(-?\d+(?:\.\d+)?)$/);
			if (!m) return null;
			const n = Number(m[2]);
			const op = m[1] ?? '=';
			return (v) => ({ '<': v < n, '<=': v <= n, '>': v > n, '>=': v >= n, '=': v === n })[op];
		});
	if (tests.some((t) => !t)) return null;
	return (v) => v != null && tests.every((t) => t(v));
}

/**
 * The columns whose filter a row also passes through one of its parts, as the map draws the parts in their own
 * status and resolution: a click on the map's legend must not hide a row whose part has that colour.
 */
const PART_COLUMNS = new Set(['status', 'resolution']);

function matches(row) {
	return COLUMNS.every((col) => {
		const filter = state.filters[col.key].trim();
		if (!filter) return true;
		const candidates = PART_COLUMNS.has(col.key) ? [row, ...row.parts] : [row];
		return candidates.some((r) => matchesColumn(col, filter, r));
	});
}

/** Whether a row, or a part of one, passes a column's filter. */
function matchesColumn(col, filter, row) {
	if (col.options) return col.text(row) === filter;
	if (col.numeric) {
		const test = numericTest(filter);
		if (test) return test(col.value(row));
	}
	return textOf(col, row).toLowerCase().includes(filter.toLowerCase());
}

function compare(a, b) {
	const col = COLUMNS.find((c) => c.key === state.sortKey);
	const va = col.value(a);
	const vb = col.value(b);
	// Empty values go last in both directions.
	const ea = va == null || va === '';
	const eb = vb == null || vb === '';
	if (ea || eb) return ea === eb ? a.id.localeCompare(b.id) : ea ? 1 : -1;
	const d = typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb));
	return d * state.sortDir || a.id.localeCompare(b.id);
}

// --- Table ---

const container = document.getElementById('regions');
container.innerHTML = `
<div class="toolbar">
	<div class="legend">
		<span class="view" role="group" aria-label="Colour the map by">
			<button type="button" data-view="status">Status</button><button type="button" data-view="resolution">Resolution</button>
		</span>
		<button type="button" class="all" title="Show all regions"><span class="count"></span>:</button>
		<span class="entries"></span>
	</div>${
		filesListedOn
			? `<span class="listed" title="Date of the last listing of the storage box"><span class="wide">files </span>as of ${escapeHtml(filesListedOn)}</span>`
			: ''
	}
	<button type="button" class="clear" hidden>Clear filters</button>
	<button type="button" class="more" aria-pressed="false" title="${escapeHtml(
		'Also show ' +
			COLUMNS.filter((c) => c.extra)
				.map((c) => c.label)
				.join(', '),
	)}">More columns</button>
</div>
<div class="table-wrap">
	<table>
		<thead>
			<tr class="labels">${COLUMNS.map(
				(c) => `<th data-key="${c.key}" class="${classOf(c)}" aria-sort="none">
					<button type="button" title="${escapeHtml(c.title ?? 'Sort by ' + c.label)}">${c.label}<span class="arrow"></span></button>
				</th>`,
			).join('')}</tr>
			<tr class="filters">${COLUMNS.map((c) => {
				const label = `aria-label="Filter ${escapeHtml(c.label)}"`;
				if (c.options) {
					return `<th><select data-key="${c.key}" ${label}><option value="">All</option>${c.options
						.map((o) => `<option>${escapeHtml(o)}</option>`)
						.join('')}</select></th>`;
				}
				const placeholder = c.numeric ? '>0' : 'Filter';
				return `<th class="${classOf(c)}"><input type="search" data-key="${c.key}" placeholder="${placeholder}" ${label}></th>`;
			}).join('')}</tr>
		</thead>
		<tbody></tbody>
	</table>
</div>`;

const tbody = container.querySelector('tbody');
const countEl = container.querySelector('.count');
const legendEl = container.querySelector('.legend');
const clearButton = container.querySelector('.clear');
const moreButton = container.querySelector('.more');

function detailHtml(row) {
	const notes = row.notes.length
		? `<ul class="notes">${row.notes.map((n) => `<li>${formatNote(n)}</li>`).join('')}</ul>`
		: '<p class="muted">No notes.</p>';
	const size =
		row.kbPerTile == null ? '' : `${row.kbPerTile.toFixed(1)} KB/tile, ${row.kbPerKm2.toLocaleString('en-US')} KB/km²`;
	const fileFact = row.parts.length ? '' : escapeHtml(fileText(row.file));
	const facts = [
		['License', link(row.licenseName, row.licenseUrl)],
		['Creator', link(row.creatorName, row.creatorUrl)],
		['Checked', escapeHtml(row.checked)],
		['File', fileFact && `${fileFact} <span class="muted">(as of ${escapeHtml(filesListedOn)})</span>`],
		['File size', size],
	]
		.filter(([, v]) => v)
		.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
		.join('');
	const mapLink = row.bbox ? `<a href="#${escapeHtml(row.id)}" class="to-map">Show on map</a>` : '';
	return `<td colspan="${COLUMNS.length}"><div class="detail">
		<h2>${escapeHtml(row.name)} <code>${escapeHtml(row.id)}</code> ${mapLink}</h2>
		${notes}
		${facts ? `<dl>${facts}</dl>` : ''}
		${partsHtml(row.parts)}
	</div></td>`;
}

/** The regions a row stands for, each with its status and file. */
function partsHtml(parts) {
	if (!parts.length) return '';
	const done = parts.filter((p) => p.status === 'Released').length;
	const heading = filesListedOn
		? `${parts.length} parts, ${done} released <span class="muted">(files as of ${escapeHtml(filesListedOn)})</span>`
		: `${parts.length} parts`;
	const rows = parts
		.map(
			(p) => `<tr class="part${p.id === state.selected ? ' selected' : ''}" data-id="${escapeHtml(p.id)}" tabindex="0">
				<td>${statusHtml(p.status, p.statusColor)}</td>
				<td><code>${escapeHtml(p.id)}</code></td>
				<td class="wrap">${escapeHtml(p.name)}</td>
				<td>${escapeHtml(p.releaseDate)}</td>
				<td>${escapeHtml(fileText(p.file))}</td>
			</tr>`,
		)
		.join('');
	return `<h3>${heading}</h3>
		<table class="parts">
			<thead><tr><th>Status</th><th>ID</th><th>Name</th><th>Released</th><th>${filesListedOn ? 'File' : ''}</th></tr></thead>
			<tbody>${rows}</tbody>
		</table>`;
}

function render() {
	const rows = rowData.filter(matches).sort(compare);
	const selectedRow = rowOf(state.selected);
	tbody.innerHTML = rows
		.map((row) => {
			const selected = row === selectedRow;
			const cells = COLUMNS.map(
				(c) => `<td class="${classOf(c)}">${c.html ? c.html(row) : escapeHtml(textOf(c, row))}</td>`,
			).join('');
			const main = `<tr class="row${selected ? ' selected' : ''}" data-id="${escapeHtml(row.id)}" tabindex="0" aria-expanded="${selected}">${cells}</tr>`;
			return selected ? main + `<tr class="detail-row">${detailHtml(row)}</tr>` : main;
		})
		.join('');
	if (!rows.length)
		tbody.innerHTML = `<tr><td colspan="${COLUMNS.length}" class="muted empty">No region matches the filters.</td></tr>`;

	countEl.textContent =
		rows.length === rowData.length ? `${rowData.length} regions` : `${rows.length} of ${rowData.length} regions`;
	renderLegend();
	clearButton.hidden = !Object.values(state.filters).some((f) => f.trim());
	container.classList.toggle('extra-columns', state.extraColumns);
	moreButton.setAttribute('aria-pressed', String(state.extraColumns));
	for (const th of container.querySelectorAll('tr.labels th')) {
		const sorted = th.dataset.key === state.sortKey;
		th.setAttribute('aria-sort', sorted ? (state.sortDir > 0 ? 'ascending' : 'descending') : 'none');
		th.querySelector('.arrow').textContent = sorted ? (state.sortDir > 0 ? ' ▲' : ' ▼') : '';
	}
	markHoveredRow();
}

// --- Legend ---

/** The column a legend entry filters, and the entries of the current view. */
function legend() {
	if (state.view === 'resolution') {
		return { key: 'resolution', entries: resolutionInfo.map((r) => ({ ...r, value: r.filter })) };
	}
	return { key: 'status', entries: statusInfo.map((s) => ({ ...s, value: s.label })) };
}

/** The legend of the map, in the toolbar: a click on an entry filters the table, on the count shows all. */
function renderLegend() {
	const { key, entries } = legend();
	for (const button of legendEl.querySelectorAll('.view button')) {
		button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
	}
	const filter = state.filters[key].trim();
	legendEl.querySelector('.entries').innerHTML = entries
		.map(
			(e) =>
				`<button type="button" class="entry" data-value="${escapeHtml(e.value)}" aria-pressed="${filter === e.value}" title="${escapeHtml(e.description)}" style="color:${e.color}"><i class="dot" style="background:${e.color}"></i>${e.count} ${escapeHtml(e.label)}</button>`,
		)
		.join('<span class="sep"> &middot; </span>');
	legendEl.classList.toggle('filtered', Boolean(filter));
}

/** Sets a column's filter, in the state and in its field, and shows the table. */
function setFilter(key, value) {
	state.filters[key] = value;
	container.querySelector(`tr.filters [data-key="${key}"]`).value = value;
	render();
}

function setView(view) {
	state.view = view;
	saveSetting(VIEW_KEY, view);
	if (mapReady) map.setPaintProperty('regions-fill', 'fill-color', fillColor());
	renderLegend();
	renderMapInfo();
}

legendEl.addEventListener('click', (e) => {
	const viewButton = e.target.closest('.view button');
	if (viewButton) return setView(viewButton.dataset.view);
	const { key } = legend();
	if (e.target.closest('.all')) return setFilter(key, '');
	const entry = e.target.closest('.entry');
	if (entry) setFilter(key, state.filters[key].trim() === entry.dataset.value ? '' : entry.dataset.value);
});

/** Marks the row of the hovered region, or the row it is a part of while that one is closed. */
function markHoveredRow() {
	for (const tr of tbody.querySelectorAll('tr.hovered')) tr.classList.remove('hovered');
	if (state.hovered === null) return;
	const find = (id) => tbody.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
	(find(state.hovered) ?? find(rowOf(state.hovered).id))?.classList.add('hovered');
}

container.querySelector('tr.labels').addEventListener('click', (e) => {
	const th = e.target.closest('th');
	if (!th) return;
	if (state.sortKey === th.dataset.key) state.sortDir = -state.sortDir;
	else {
		state.sortKey = th.dataset.key;
		state.sortDir = 1;
	}
	render();
});

container.querySelector('tr.filters').addEventListener('input', (e) => {
	const key = e.target.dataset.key;
	if (!key) return;
	state.filters[key] = e.target.value;
	render();
});

clearButton.addEventListener('click', () => {
	for (const el of container.querySelectorAll('tr.filters input, tr.filters select')) el.value = '';
	for (const key of Object.keys(state.filters)) state.filters[key] = '';
	render();
});

moreButton.addEventListener('click', () => {
	state.extraColumns = !state.extraColumns;
	saveSetting(EXTRA_COLUMNS_KEY, state.extraColumns);
	if (!state.extraColumns) {
		// A hidden column must not filter or sort the table without showing it.
		for (const col of COLUMNS.filter((c) => c.extra)) {
			state.filters[col.key] = '';
			container.querySelector(`tr.filters [data-key="${col.key}"]`).value = '';
		}
		if (COLUMNS.find((c) => c.key === state.sortKey).extra) {
			state.sortKey = 'id';
			state.sortDir = 1;
		}
	}
	render();
});

tbody.addEventListener('click', (e) => {
	if (e.target.closest('a, button, input, select')) {
		if (e.target.closest('a.to-map')) {
			e.preventDefault();
			zoomTo(rowOf(state.selected).id, { always: true });
		}
		return;
	}
	// Selecting text to copy it shouldn't toggle the row.
	if (String(window.getSelection())) return;
	const tr = e.target.closest('tr.part, tr.row');
	if (tr) toggle(tr.dataset.id);
});

tbody.addEventListener('keydown', (e) => {
	const tr = e.target.closest('tr.part, tr.row');
	if (!tr || (e.key !== 'Enter' && e.key !== ' ')) return;
	e.preventDefault();
	toggle(tr.dataset.id);
});

// Escape unselects, unless it is meant for a filter or another field.
document.addEventListener('keydown', (e) => {
	if (e.key !== 'Escape' || !state.selected || e.target.closest('input, select, textarea')) return;
	select(null);
});

/** Selects a region, or if it is selected already, the row it is a part of, or none. */
function toggle(id) {
	const row = rowOf(id);
	const parent = row.id === id ? null : row.id;
	select(id === state.selected ? parent : id, { zoom: true });
}

/**
 * Selects a row or a part of one, or none with `null`: expands the row, highlights the region on the map
 * and puts it into the URL hash. `zoom` zooms the map to it, `scroll` scrolls its row into view.
 */
function select(id, { zoom = false, scroll = false } = {}) {
	const row = rowOf(id);
	if (!row) id = null;
	state.selected = id;
	// A filter that hides the selected region is cleared, so its row can be shown.
	if (row && !matches(row)) clearButton.click();
	render();
	history.replaceState(null, '', id === null ? location.pathname + location.search : `#${id}`);
	highlight(id);
	renderMapInfo();
	if (id === null) return;
	if (zoom) zoomTo(id);
	const tr = tbody.querySelector(`tr[data-id="${CSS.escape(id)}"]`);
	if (scroll) tr?.scrollIntoView({ behavior: 'smooth', block: 'center' });
	else if (tr && row.id === id) revealDetails(tr);
}

/** Scrolls the table so the opened details are visible, but never the row itself under the header. */
function revealDetails(tr) {
	const wrap = tbody.closest('.table-wrap');
	const below = tr.nextElementSibling.getBoundingClientRect().bottom - wrap.getBoundingClientRect().bottom;
	if (below <= 0) return;
	const roomAbove = tr.getBoundingClientRect().top - wrap.querySelector('thead').getBoundingClientRect().bottom;
	wrap.scrollBy({ top: Math.min(below + 8, roomAbove), behavior: 'smooth' });
}

// --- Divider between map and table ---

const mapEl = document.getElementById('map');
const divider = document.getElementById('divider');
const tableWrap = container.querySelector('.table-wrap');
const DEFAULT_SHARE = 0.5;

/** The map's share of the height that map and table have together. It stays when the window is resized. */
let mapShare = DEFAULT_SHARE;

function setMapShare(share) {
	mapShare = share;
	document.body.style.setProperty('--map-share', share);
	divider.setAttribute('aria-valuenow', Math.round(share * 100));
}

/** Gives the map this height in pixels, as far as the minimum heights in index.css allow, and remembers it. */
function resizeMap(height) {
	const total = mapEl.offsetHeight + tableWrap.offsetHeight;
	const min = parseFloat(getComputedStyle(mapEl).minHeight);
	setMapShare(Math.min(Math.max(height, min), Math.max(total - min, min)) / total);
	saveSetting(MAP_SHARE_KEY, mapShare);
}

const savedShare = Number(loadSetting(MAP_SHARE_KEY));
setMapShare(savedShare > 0 && savedShare < 1 ? savedShare : DEFAULT_SHARE);

divider.addEventListener('pointerdown', (e) => {
	if (e.button !== 0) return;
	const offset = mapEl.offsetHeight - e.clientY;
	const move = (e) => resizeMap(e.clientY + offset);
	divider.setPointerCapture(e.pointerId);
	divider.addEventListener('pointermove', move);
	divider.addEventListener('lostpointercapture', () => divider.removeEventListener('pointermove', move), {
		once: true,
	});
});

divider.addEventListener('dblclick', () => {
	setMapShare(DEFAULT_SHARE);
	saveSetting(MAP_SHARE_KEY, DEFAULT_SHARE);
});

divider.addEventListener('keydown', (e) => {
	const step = { ArrowUp: -20, ArrowDown: 20 }[e.key];
	if (!step) return;
	e.preventDefault();
	resizeMap(mapEl.offsetHeight + step);
});

// --- Map ---

/** The whole world, except Antarctica. */
const WORLD = [-180, -50, 180, 72.5];

/**
 * Keeps the map within the world: it can be zoomed out until all of `WORLD` is visible, and not be dragged
 * past the edges. MapLibre's own limits without world copies would always fill the width of the map, so that
 * a wide map never shows the whole world.
 */
function constrainMap(center, zoom) {
	const { clientWidth: width, clientHeight: height } = mapEl;
	if (!width || !height) return { center, zoom };
	const toMercator = (lngLat) => maplibregl.MercatorCoordinate.fromLngLat(lngLat);
	const worldHeight = toMercator([0, WORLD[1]]).y - toMercator([0, WORLD[3]]).y;
	// The world is 512 pixels wide at zoom 0.
	zoom = Math.min(Math.max(zoom, Math.log2(Math.min(width, height / worldHeight) / 512)), 22);
	const size = 512 * 2 ** zoom;
	// In the middle if the world is smaller than the map, otherwise without a gap at the edges.
	const clamp = (value, length) => {
		const half = length / size / 2;
		return half >= 0.5 ? 0.5 : Math.min(Math.max(value, half), 1 - half);
	};
	const { x, y } = toMercator(center);
	return { center: new maplibregl.MercatorCoordinate(clamp(x, width), clamp(y, height)).toLngLat(), zoom };
}

const map = new maplibregl.Map({
	container: 'map',
	style: 'style.json',
	bounds: WORLD,
	minZoom: -2,
	renderWorldCopies: false,
	transformConstrain: constrainMap,
	attributionControl: { compact: true },
	// The page itself doesn't scroll (see index.css), so the map can take the wheel and one-finger drags.
});
// MapLibre opens a compact attribution once it has a text, but not if it has this class already.
map.getContainer().querySelector('.maplibregl-ctrl-attrib').classList.add('maplibregl-compact');

/**
 * ID of a row or a part → the integer feature IDs that MapLibre's feature state needs. A row whose
 * parts are drawn one by one has one per part.
 */
const featureIds = new Map();
for (const f of regionFeatures.features) {
	const { id, part } = f.properties;
	featureIds.set(id, [...(featureIds.get(id) ?? []), f.id]);
	if (part) featureIds.set(part, [f.id]);
}
let highlighted = [];
let mapReady = false;

/** The ID of the part or the row that a map feature outlines. */
const regionId = (feature) => feature.properties.part ?? feature.properties.id;

/** Fills the line above the map: the hovered region, otherwise the selected one, otherwise a hint. */
function renderMapInfo() {
	const id = state.hovered ?? state.selected;
	const row = rowOf(id);
	const el = document.getElementById('map-info');
	if (!row) {
		el.innerHTML = '<span class="name muted">Hover over or tap a region for details</span>';
		return;
	}
	const part = row.parts.find((p) => p.id === id);
	const { name, status, statusColor } = part ?? row;
	const notes = row.notes.length;
	const more = [];
	const resolution = part ? part.resolution : row.resolution;
	if (state.view === 'resolution') more.push(resolution == null ? 'no resolution known' : `${resolution} cm`);
	if (part) more.push(`part of ${escapeHtml(row.name)}`);
	if (notes) more.push(`${notes} note${notes === 1 ? '' : 's'}`);
	// The spaces keep the items apart when copied, or without the gaps from index.css.
	el.innerHTML = [
		statusHtml(status, statusColor),
		`<b class="name">${escapeHtml(name)}</b>`,
		`<code class="muted">${escapeHtml(id)}</code>`,
		...more.map((text) => `<span class="more muted">&middot; ${text}</span>`),
	].join(' ');
}

// After a tap, browsers simulate mouse events, but nothing would end that hover.
let touched = false;
for (const type of ['pointerdown', 'pointermove']) {
	window.addEventListener(type, (e) => (touched = e.pointerType === 'touch'), { capture: true });
}

/** Marks a row or a part of one as hovered, or none with `null`: on the map, in the table and in the line above the map. */
function hover(id) {
	if (touched) id = null;
	if (id === state.hovered) return;
	setHoverState(false);
	state.hovered = id;
	setHoverState(true);
	markHoveredRow();
	renderMapInfo();
}

function setHoverState(hover) {
	if (!mapReady) return;
	for (const fid of featureIds.get(state.hovered) ?? []) map.setFeatureState({ source: 'regions', id: fid }, { hover });
}

tbody.addEventListener('mouseover', (e) => hover(e.target.closest('tr.part, tr.row')?.dataset.id ?? null));
tbody.addEventListener('mouseleave', () => hover(null));

function highlight(id) {
	if (!mapReady) return;
	for (const fid of highlighted) map.setFeatureState({ source: 'regions', id: fid }, { selected: false });
	highlighted = featureIds.get(id) ?? [];
	for (const fid of highlighted) map.setFeatureState({ source: 'regions', id: fid }, { selected: true });
}

/** How much of the map's width or height a region should fill, whichever is more. */
const MIN_FILL = 0.25;
const MAX_FILL = 0.5;
/** Tiny regions stay smaller than `MIN_FILL`, because closer up nothing would show where they are. */
const MAX_ZOOM = 6;

/**
 * Shows where a region is, with its surroundings, and zooms no further than needed for that. The map
 * doesn't move if the region is in view at a good size already, unless with `always`.
 */
function zoomTo(id, { always = false } = {}) {
	const row = rowOf(id);
	const { bbox } = row.parts.find((p) => p.id === id) ?? row;
	if (!bbox) return;
	const [w, s, e, n] = bbox;
	const { clientWidth: width, clientHeight: height } = map.getContainer();
	const nw = maplibregl.MercatorCoordinate.fromLngLat([w, n]);
	const se = maplibregl.MercatorCoordinate.fromLngLat([e, s]);
	const fillAtZoom0 = 512 * Math.max((se.x - nw.x) / width, (se.y - nw.y) / height);
	const minZoom = Math.min(Math.log2(MIN_FILL / fillAtZoom0), MAX_ZOOM);
	const maxZoom = Math.log2(MAX_FILL / fillAtZoom0);

	const zoom = map.getZoom();
	const inView = [
		[w, n],
		[e, n],
		[e, s],
		[w, s],
	]
		.map((corner) => map.project(corner))
		.every(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height);
	if (!always && inView && zoom >= minZoom && zoom <= maxZoom) return;

	map.flyTo({
		center: new maplibregl.MercatorCoordinate((nw.x + se.x) / 2, (nw.y + se.y) / 2).toLngLat(),
		zoom: Math.min(Math.max(zoom, minZoom), maxZoom, MAX_ZOOM),
	});
}

/**
 * The fill of the regions in the current view. Opaque, so that overlapping regions don't mix their colours.
 * Hovering and selecting only lighten the colour: 0 is the colour itself, 1 is white.
 */
function fillColor() {
	return [
		'interpolate',
		['linear'],
		[
			'+',
			['case', ['boolean', ['feature-state', 'selected'], false], 0.35, 0],
			['case', ['boolean', ['feature-state', 'hover'], false], 0.2, 0],
		],
		0,
		['to-color', ['get', state.view === 'resolution' ? 'resolutionColor' : 'statusColor']],
		1,
		'#fff',
	];
}

map.on('load', () => {
	// Region layers go below the basemap's labels slot so country names stay readable.
	const beforeId = map.getStyle().metadata?.beforeId;
	map.addSource('regions', { type: 'geojson', data: regionFeatures });

	map.addLayer(
		{
			id: 'regions-fill',
			type: 'fill',
			source: 'regions',
			paint: {
				'fill-color': fillColor(),
			},
		},
		beforeId,
	);
	map.addLayer(
		{
			id: 'regions-line',
			type: 'line',
			source: 'regions',
			paint: {
				'line-color': '#0d1117',
				'line-width': 0.5,
				// Lines can't get thinner than about a pixel, so they fade out when zooming out.
				'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.35, 5, 0.5, 8, 0.8],
			},
		},
		beforeId,
	);
	map.addLayer(
		{
			id: 'regions-highlight',
			type: 'line',
			source: 'regions',
			paint: {
				'line-color': '#fff',
				'line-width': 1,
				'line-opacity': [
					'case',
					['boolean', ['feature-state', 'selected'], false],
					1,
					['boolean', ['feature-state', 'hover'], false],
					0.7,
					0,
				],
			},
		},
		beforeId,
	);

	mapReady = true;
	highlight(state.selected);
	if (state.selected) zoomTo(state.selected);

	map.on('mousemove', 'regions-fill', (e) => {
		if (e.features.length) hover(regionId(e.features[0]));
		map.getCanvas().style.cursor = 'pointer';
	});
	map.on('mouseleave', 'regions-fill', () => {
		hover(null);
		map.getCanvas().style.cursor = '';
	});

	map.on('click', (e) => {
		const [feature] = map.queryRenderedFeatures(e.point, { layers: ['regions-fill'] });
		// A click beside all regions unselects.
		if (feature) select(regionId(feature), { scroll: true });
		else if (state.selected) select(null);
	});
});

// --- Start ---

function selectFromHash() {
	const id = decodeURIComponent(location.hash.slice(1));
	select(id || null, { zoom: true, scroll: Boolean(id) });
}

window.addEventListener('hashchange', selectFromHash);
render();
renderMapInfo();
if (location.hash) selectFromHash();
