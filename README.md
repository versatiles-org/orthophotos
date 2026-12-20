[![Code coverage](https://codecov.io/gh/versatiles-org/orthophotos/branch/main/graph/badge.svg)](https://app.codecov.io/github/versatiles-org/orthophotos)
[![CI status](https://img.shields.io/github/actions/workflow/status/versatiles-org/orthophotos/ci.yml)](https://github.com/versatiles-org/orthophotos/actions/workflows/ci.yml)

# Orthophotos

This repository contains scripts and tools to fetch, process, and serve raster tiles generated from orthophotos. It provides automated workflows for downloading raw orthophoto data from European national agencies, processing it into `*.versatiles` containers, and preparing a server to preview them.

## Contents

- **`/src/regions/`**: TypeScript region definitions — each file defines metadata and a pipeline for fetching + converting orthophoto data.
- **`/src/`**: TypeScript source code for the pipeline, utilities, status checking, and server preparation.
- **`/web/`**: HTML and related files used to run a test server that previews all processed orthophoto data.
- **`/data/`**: NUTS TopoJSON reference data for region matching.

## Setup

### Prerequisites

- Node.js >= 22
- External CLI tools: `7z`, `curl`, `gdal_translate`, `gdalbuildvrt`, `ssh`, `unzip`, `versatiles`; for preview and publishing also `ogr2ogr` (part of GDAL)

Install CLI dependencies (macOS or Linux):

```bash
./install-dependencies.sh
```

`versatiles` has to be installed separately, in a build with GDAL: on macOS [with Homebrew](https://github.com/versatiles-org/homebrew-versatiles), on Linux by [compiling it](https://github.com/versatiles-org/versatiles-rs#building-from-source-on-debianubuntu-with-gdal). Or use [Docker](#docker), which includes everything.

Install Node.js dependencies:

```bash
npm install
```

### Configuration

Copy the example and set the two folders in it, `dir_data` and `dir_temp`:

```bash
cp config.example.env config.env
```

Everything else is optional and described in the file. Without a storage box (`ssh_host`), the results stay on your machine, see [Building and previewing a region locally](#building-and-previewing-a-region-locally).

## Running the Pipeline

```bash
./run.sh <region> <task>
```

### Tasks

| #   | Name   | Description                                            |
| --- | ------ | ------------------------------------------------------ |
| 1   | fetch  | Download source data + per-file versatiles mosaic tile |
| 2   | merge  | Merge .versatiles files + upload to remote             |
| 3   | delete | Remove local data and temp directories                 |

Task spec supports: numbers (`2`), names (`fetch`), ranges (`1-3`), comma lists (`fetch,2-3`), `all` (full pipeline).

### Examples

```bash
./run.sh de/berlin 1         # Fetch orthophoto data for Berlin
./run.sh de/berlin 1-2       # Fetch and merge
./run.sh de/berlin all       # Full pipeline: fetch, merge, delete
```

### Building and previewing a region locally

You don't need a storage box to work on a region:

```bash
./run.sh de/bremen 1-2       # Fetch and merge a small region
npm run preview              # Show it on http://localhost:8080/preview.html
```

Bremen is one of the smallest regions: it downloads 8 GB and takes about 80 minutes on a laptop. The result is `<dir_data>/de/bremen/result.versatiles`. Without a storage box, `run.sh` refuses `all`, because task 3 would delete the only copy. The preview shows all regions merged on your machine, cut at the country borders, but without the satellite layer. With a storage box in `config.env`, `npm run preview -- --local` does the same.

### Docker

The image contains all tools. This builds the same region in the folder `temp/` and shows it:

```bash
docker build -t orthophotos .
docker run --rm -it -v "$PWD/temp:/data" orthophotos ./run.sh de/bremen 1-2
docker run --rm -it -v "$PWD/temp:/data" -p 8080:8080 orthophotos npm run preview
```

Pass other settings from `config.example.env` with `-e`, and build the image again after changing the code.

### Releases

Before rebuilding regions for a release, work through [docs/building-a-release.md](docs/building-a-release.md).

### Several build servers

`./workers.sh` shows what your build servers are doing and when they finish. List their SSH addresses, separated by spaces, as `workers` in the `config.env` of your local machine. If the checkout isn't in `~/orthophotos`, add its folder: `root@worker-1.example.org:/path/to/orthophotos`. Your SSH key must give access to the servers without a password.

```
WORKER    FREE      REGION       TASK   DONE  TASK FINISHES         THEN
worker-1  171 GB !  fr/bretagne  fetch  64 %  today, 23:40          5 more regions
worker-2  2.9 TB    hr           fetch  31 %  crashed today, 18:02  –

! worker-1: fr/bretagne needs about 240 GB more, but only 171 GB are free.
```

The time is the end of the current task; merging and the waiting regions can't be estimated. A `~` marks a rough estimate for a build that was started before it could report its progress.

`FREE` is the space left on the disk of `dir_data`. The warning compares it with what the running region still needs: the missing tiles, estimated from the finished ones, and the merged result. It also appears when less than 20 GB are free.

Two more commands save logging in to the servers:

```bash
./workers.sh update                           # git pull and npm install on all idle workers
./workers.sh update worker-1                  # … on one
./workers.sh run worker-1 'fr/*' 1-2          # update it and start a build in tmux
```

Busy workers are never updated, because a running build still loads some of its code. `run` refuses if the worker is busy or can't be updated, if another worker is building one of the regions, or if one can't be reached to check that; `--force` ignores an unreachable one. The build starts in the tmux session that is open on the worker: in a pane with an empty prompt, or else in a new window. Without a session, it opens one called "orthophotos". Task 3 can't be started this way, because it deletes the tiles: check the result first, then run it on the worker.

### Tab completion

For zsh, add this line at the end of `~/.zshrc`. `./run.sh` and `./workers.sh` then suggest commands, workers, regions and tasks:

```bash
source /path/to/orthophotos/completions/orthophotos.zsh
```

## Preview Server

The preview server shows all processed orthophoto data using VersaTiles. It generates a `.vpl` ([VersaTiles Pipeline Language](https://versatiles.org/versatiles-rs/vpl/)) file that references orthophoto and satellite containers via SFTP, with GeoJSON masks for clean region clipping.

```bash
npm run preview
```

The demo is publicly accessible at [versatiles.org/satellite_demo/](https://versatiles.org/satellite_demo/).

## Development

```bash
npm run check          # Lint + format check + typecheck + tests
npm run lint           # ESLint
npm run test           # Run tests (vitest)
npm run test:coverage  # Run tests with coverage
npm run typecheck      # TypeScript type checking
npm run format         # Auto-format with Prettier
```

### Dependency Graph

<!--- This chapter is generated automatically --->

```mermaid
---
config:
  layout: elk
---
flowchart TB

subgraph 0["src"]
1["build-country-masks.ts"]
subgraph 2["country-masks"]
3["index.ts"]
4["build.ts"]
14["check.ts"]
15["countries.ts"]
end
subgraph 5["lib"]
6["index.ts"]
G["command.ts"]
H["delay.ts"]
I["progress.ts"]
J["retry.ts"]
K["config.ts"]
L["constants.ts"]
M["fill-mask.ts"]
N["fs.ts"]
O["framework.ts"]
P["gdal.ts"]
Q["geometry.ts"]
R["pipeline.ts"]
S["process_tiles.ts"]
T["temp.ts"]
U["tile-groups.ts"]
V["versatiles.ts"]
W["quality-map.ts"]
X["validators.ts"]
Y["rate-limit.ts"]
Z["remote-hashes.ts"]
10["remote-listing.ts"]
11["remote-zip.ts"]
12["wms.ts"]
13["xml.ts"]
21["fill-mask.worker.ts"]
end
subgraph 7["status"]
8["index.ts"]
9["geojson.ts"]
A["ascii.ts"]
B["html.ts"]
C["current.ts"]
D["stats.ts"]
E["regions.ts"]
F["style.ts"]
2F["status.ts"]
end
16["build-quality-zones.ts"]
subgraph 17["quality-zones"]
18["index.ts"]
19["build.ts"]
1A["progress.ts"]
1B["steps.ts"]
end
1C["complete.ts"]
subgraph 1D["regions"]
subgraph 1E["**"]
1F["*.ts (53 files)"]
end
end
subgraph 1G["satellite"]
1H["index.ts"]
1I["bluemarble.ts"]
1J["sentinel2.ts"]
1K["date-line.ts"]
end
subgraph 1L["workers"]
1M["index.ts"]
1W["command.ts"]
1X["disk.ts"]
1Y["report.ts"]
1Z["ssh.ts"]
20["table.ts"]
end
subgraph 1N["run"]
1O["index.ts"]
1P["args.ts"]
1Q["tasks.constants.ts"]
1R["cleanup.ts"]
1S["commands.ts"]
1T["regions.ts"]
1U["status.ts"]
1V["tasks.ts"]
end
22["preview.ts"]
subgraph 23["server"]
24["index.ts"]
25["availability.ts"]
26["vpl.ts"]
27["coastline.ts"]
28["frontend.ts"]
end
29["publish-check.ts"]
2A["publish-hashes.ts"]
2B["publish-world.ts"]
2C["run.ts"]
2D["status-build.ts"]
2E["status-fetch.ts"]
2G["workers.ts"]
end
1-->3
1-->6
3-->4
3-->15
4-->6
4-->14
4-->15
6-->8
6-->G
6-->K
6-->L
6-->H
6-->M
6-->O
6-->N
6-->P
6-->Q
6-->R
6-->S
6-->I
6-->W
6-->Y
6-->Z
6-->10
6-->11
6-->J
6-->T
6-->U
6-->X
6-->V
6-->12
6-->13
8-->9
8-->B
8-->E
8-->D
8-->F
9-->A
B-->C
B-->D
F-->6
G-->H
G-->I
G-->J
J-->H
M-->G
M-->N
N-->G
O-->L
P-->G
P-->N
R-->G
R-->I
S-->O
S-->N
S-->R
S-->T
S-->U
S-->X
T-->N
U-->N
U-->V
V-->G
V-->K
V-->L
V-->M
V-->N
V-->W
W-->K
X-->G
X-->J
Y-->H
Y-->J
Z-->G
Z-->K
10-->G
10-->K
12-->G
12-->13
16-->6
16-->18
18-->19
19-->6
19-->1A
19-->1B
1C-->6
1C-->1F
1C-->1M
1F-->1H
1F-->6
1H-->1I
1H-->1J
1I-->6
1J-->6
1J-->1K
1K-->6
1M-->1O
1M-->1W
1M-->1X
1M-->1Y
1M-->1Z
1M-->20
1O-->1P
1O-->1R
1O-->1S
1O-->1T
1O-->1U
1O-->1V
1P-->1Q
1R-->6
1S-->6
1U-->6
1U-->1Q
1V-->6
1V-->1F
1V-->1P
1V-->1S
1V-->1Q
1W-->1O
1X-->6
20-->6
21-->M
22-->6
22-->1F
22-->1O
22-->24
24-->25
24-->27
24-->28
24-->26
25-->6
25-->1F
25-->26
26-->3
26-->6
26-->1F
26-->27
27-->6
28-->6
29-->3
29-->6
29-->1F
2A-->6
2B-->6
2B-->1O
2B-->24
2C-->6
2C-->1F
2C-->1O
2D-->1F
2D-->8
2E-->6
2E-->1F
2E-->8
2G-->6
2G-->1F
2G-->1O
2G-->8
2G-->1M

class 0,2,5,7,17,1D,1E,1G,1L,1N,23 subgraphs;
classDef subgraphs fill-opacity:0.1, fill:#888, color:#888, stroke:#888;
```

## Notes

Also check the [EU/EC INSPIRE Geoportal](https://inspire-geoportal.ec.europa.eu/srv/eng/catalog.search#/overview?view=themeOverview&theme=oi) for more data sources.
