/** Puts downloaded tiles of a web map together with a GDAL VRT, without resampling them. */

const TILE_SIZE = 256;
/** Half the width of the world in EPSG:3857, in metres. */
const HALF_WORLD = Math.PI * 6378137;

/** A rectangle of XYZ tiles: `x` and `y` are the tile in its northwest corner. */
export interface TileGrid {
	zoom: number;
	x: number;
	y: number;
	columns: number;
	rows: number;
}

export interface MosaicTile {
	column: number;
	row: number;
	/** File name relative to the VRT. */
	file: string;
}

/** A VRT with the bands red, green, blue and alpha. It's transparent where a tile is missing, and opaque elsewhere. */
export function buildMosaicVrt({ zoom, x, y, columns, rows }: TileGrid, tiles: MosaicTile[]): string {
	const width = (2 * HALF_WORLD) / 2 ** zoom;
	const pixel = width / TILE_SIZE;
	const transform = [x * width - HALF_WORLD, pixel, 0, HALF_WORLD - y * width, 0, -pixel];
	const rects = ({ column, row }: MosaicTile) =>
		`<SrcRect xOff="0" yOff="0" xSize="${TILE_SIZE}" ySize="${TILE_SIZE}"/>` +
		`<DstRect xOff="${column * TILE_SIZE}" yOff="${row * TILE_SIZE}" xSize="${TILE_SIZE}" ySize="${TILE_SIZE}"/>`;
	const properties =
		`<SourceProperties RasterXSize="${TILE_SIZE}" RasterYSize="${TILE_SIZE}" DataType="Byte" ` +
		`BlockXSize="${TILE_SIZE}" BlockYSize="1"/>`;
	const source = (tile: MosaicTile, band: number) =>
		`<SourceFilename relativeToVRT="1">${tile.file}</SourceFilename><SourceBand>${band}</SourceBand>${properties}`;
	const bands = ['Red', 'Green', 'Blue'].map(
		(name, i) =>
			`<VRTRasterBand dataType="Byte" band="${i + 1}"><ColorInterp>${name}</ColorInterp>\n` +
			tiles.map((tile) => `<SimpleSource>${source(tile, i + 1)}${rects(tile)}</SimpleSource>\n`).join('') +
			`</VRTRasterBand>\n`,
	);
	// 255 wherever there is a tile
	const alpha =
		`<VRTRasterBand dataType="Byte" band="4"><ColorInterp>Alpha</ColorInterp>\n` +
		tiles
			.map(
				(tile) =>
					`<ComplexSource>${source(tile, 1)}${rects(tile)}` +
					`<ScaleOffset>255</ScaleOffset><ScaleRatio>0</ScaleRatio></ComplexSource>\n`,
			)
			.join('') +
		`</VRTRasterBand>\n`;
	return (
		`<VRTDataset rasterXSize="${columns * TILE_SIZE}" rasterYSize="${rows * TILE_SIZE}">\n<SRS>EPSG:3857</SRS>\n` +
		`<GeoTransform>${transform.join(', ')}</GeoTransform>\n${bands.join('')}${alpha}</VRTDataset>\n`
	);
}
