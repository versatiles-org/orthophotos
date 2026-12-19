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

Install Node.js dependencies:

```bash
npm install
```

### Configuration

Create a `config.env` file:

```bash
dir_data=/mnt/volume/        # Directory for storing large datasets and final outputs
dir_temp=/root/temp/          # Directory used for temporary files during processing
ssh_host=your.ssh.host        # Hostname for remote storage
ssh_port=22                   # SSH port
ssh_id=/root/.ssh/id           # Path to SSH private key
ssh_dir=/path/to/remote/data   # Remote base directory for uploads
workers="root@worker-1.example.org" # Optional: build servers for `npm run workers`
```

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

### Several build servers

`npm run workers` shows what your build servers are doing and when they finish. List their SSH addresses, separated by spaces, as `workers` in the `config.env` of your local machine. If the checkout isn't in `~/orthophotos`, add its folder: `root@worker-1.example.org:/path/to/orthophotos`. Your SSH key must give access to the servers without a password.

```
WORKER    REGION       TASK   DONE  TASK FINISHES            THEN
worker-1  fr/bretagne  fetch  64 %  today, 23:40             5 more regions
worker-2  hr           fetch  31 %  crashed today, 18:02     –
```

The time is the end of the current task; merging and the waiting regions can't be estimated. A `~` marks a rough estimate for a build that was started before it could report its progress.

Two more commands save logging in to the servers:

```bash
npm run workers update worker-1               # git pull and npm install
npm run workers run worker-1 'fr/*' 1-2       # start a build in the tmux session "orthophotos"
```

Both refuse while the worker is busy. `run` also refuses if another worker is building one of the regions, or can't be reached to check that; `npm run workers -- run … --force` ignores an unreachable one. Task 3 can't be started this way, because it deletes the tiles: check the result first, then run it on the worker.

Before rebuilding regions for a release, work through [docs/building-a-release.md](docs/building-a-release.md).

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
13["check.ts"]
14["countries.ts"]
end
subgraph 5["lib"]
6["index.ts"]
G["array.ts"]
H["command.ts"]
I["delay.ts"]
J["progress.ts"]
K["retry.ts"]
L["config.ts"]
M["constants.ts"]
N["fill-mask.ts"]
O["fs.ts"]
P["framework.ts"]
Q["gdal.ts"]
R["geometry.ts"]
S["pipeline.ts"]
T["process_tiles.ts"]
U["validators.ts"]
V["quality-map.ts"]
W["rate-limit.ts"]
X["remote-hashes.ts"]
Y["remote-listing.ts"]
Z["remote-zip.ts"]
10["versatiles.ts"]
11["wms.ts"]
12["xml.ts"]
1B["fill-mask.worker.ts"]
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
24["status.ts"]
end
15["build-quality-zones.ts"]
subgraph 16["quality-zones"]
17["index.ts"]
18["build.ts"]
19["progress.ts"]
1A["steps.ts"]
end
1C["preview.ts"]
subgraph 1D["run"]
1E["index.ts"]
1F["args.ts"]
1G["tasks.constants.ts"]
1H["commands.ts"]
1I["regions.ts"]
1J["status.ts"]
1K["tasks.ts"]
end
subgraph 1L["regions"]
subgraph 1M["**"]
1N["*.ts (52 files)"]
end
end
subgraph 1O["satellite"]
1P["index.ts"]
1Q["bluemarble.ts"]
1R["sentinel2.ts"]
end
subgraph 1S["server"]
1T["index.ts"]
1U["availability.ts"]
1V["vpl.ts"]
1W["coastline.ts"]
1X["frontend.ts"]
end
1Y["publish-check.ts"]
1Z["publish-hashes.ts"]
20["publish-world.ts"]
21["run.ts"]
22["status-build.ts"]
23["status-fetch.ts"]
25["workers.ts"]
subgraph 26["workers"]
27["index.ts"]
28["command.ts"]
29["report.ts"]
2A["ssh.ts"]
2B["table.ts"]
end
end
1-->3
1-->6
3-->4
3-->14
4-->6
4-->13
4-->14
6-->8
6-->G
6-->H
6-->L
6-->M
6-->I
6-->N
6-->P
6-->O
6-->Q
6-->R
6-->S
6-->T
6-->J
6-->V
6-->W
6-->X
6-->Y
6-->Z
6-->K
6-->U
6-->10
6-->11
6-->12
8-->9
8-->B
8-->E
8-->D
8-->F
9-->A
B-->C
B-->D
F-->6
H-->I
H-->J
H-->K
K-->I
N-->H
N-->O
O-->H
P-->M
Q-->H
Q-->O
S-->H
S-->J
T-->G
T-->P
T-->O
T-->S
T-->U
U-->H
U-->K
V-->L
W-->I
W-->K
X-->H
X-->L
Y-->H
Y-->L
10-->H
10-->L
10-->M
10-->N
10-->O
10-->V
11-->H
11-->12
15-->6
15-->17
17-->18
18-->6
18-->19
18-->1A
1B-->N
1C-->6
1C-->1E
1C-->1T
1E-->1F
1E-->1H
1E-->1I
1E-->1J
1E-->1K
1F-->1G
1H-->6
1J-->6
1J-->1G
1K-->6
1K-->1N
1K-->1F
1K-->1H
1K-->1G
1N-->1P
1N-->6
1P-->1Q
1P-->1R
1Q-->6
1R-->6
1T-->1U
1T-->1W
1T-->1X
1T-->1V
1U-->6
1U-->1N
1U-->1V
1V-->3
1V-->6
1V-->1N
1V-->1W
1W-->6
1X-->6
1Y-->3
1Y-->6
1Y-->1N
1Z-->6
20-->6
20-->1E
20-->1T
21-->6
21-->1E
22-->1N
22-->8
23-->6
23-->1N
23-->8
25-->6
25-->1N
25-->1E
25-->27
27-->1E
27-->28
27-->29
27-->2A
27-->2B
28-->1E

class 0,2,5,7,16,1D,1L,1M,1O,1S,26 subgraphs;
classDef subgraphs fill-opacity:0.1, fill:#888, color:#888, stroke:#888;
```

## Notes

Also check the [EU/EC INSPIRE Geoportal](https://inspire-geoportal.ec.europa.eu/srv/eng/catalog.search#/overview?view=themeOverview&theme=oi) for more data sources.
