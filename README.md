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

Before rebuilding regions for a release, work through [docs/building-a-release.md](docs/building-a-release.md).

## Preview Server

The preview server shows all processed orthophoto data using VersaTiles. It generates a `.vpl` ([VersaTiles Pipeline Language](https://versatiles.org/versatiles-rs/vpl/)) file that references orthophoto and satellite containers via SFTP, with GeoJSON masks for clean region clipping.

```bash
npm run server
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
1K["fill-mask.worker.ts"]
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
25["status.ts"]
end
15["build-quality-zones.ts"]
subgraph 16["quality-zones"]
17["index.ts"]
18["build.ts"]
19["progress.ts"]
1A["steps.ts"]
end
1B["build-stats.ts"]
subgraph 1C["regions"]
subgraph 1D["**"]
1E["*.ts (52 files)"]
end
end
subgraph 1F["satellite"]
1G["index.ts"]
1H["bluemarble.ts"]
1I["sentinel2.ts"]
end
1J["check-remote.ts"]
1L["preview.ts"]
subgraph 1M["run"]
1N["index.ts"]
1O["args.ts"]
1P["tasks.constants.ts"]
1Q["commands.ts"]
1R["regions.ts"]
1S["status.ts"]
1T["tasks.ts"]
end
subgraph 1U["server"]
1V["index.ts"]
1W["availability.ts"]
1X["vpl.ts"]
1Y["coastline.ts"]
1Z["frontend.ts"]
end
20["publish-hashes.ts"]
21["publish-world-local.ts"]
22["publish-world.ts"]
23["run.ts"]
24["status-check.ts"]
26["workers.ts"]
subgraph 27["workers"]
28["index.ts"]
29["report.ts"]
2A["table.ts"]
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
1B-->6
1B-->1E
1B-->8
1E-->1G
1E-->6
1G-->1H
1G-->1I
1H-->6
1I-->6
1J-->3
1J-->6
1J-->1E
1K-->N
1L-->6
1L-->1N
1L-->1V
1N-->1O
1N-->1Q
1N-->1R
1N-->1S
1N-->1T
1O-->1P
1Q-->6
1S-->6
1S-->1P
1T-->6
1T-->1E
1T-->1Q
1T-->1P
1V-->1W
1V-->1Y
1V-->1Z
1V-->1X
1W-->6
1W-->1E
1W-->1X
1X-->3
1X-->6
1X-->1E
1X-->1Y
1Y-->6
1Z-->6
20-->6
21-->6
21-->1N
21-->1V
22-->6
22-->1N
22-->1V
23-->6
23-->1E
23-->1N
24-->1E
24-->8
26-->6
26-->1E
26-->28
28-->1N
28-->29
28-->2A

class 0,2,5,7,16,1C,1D,1F,1M,1U,27 subgraphs;
classDef subgraphs fill-opacity:0.1, fill:#888, color:#888, stroke:#888;
```

## Notes

Also check the [EU/EC INSPIRE Geoportal](https://inspire-geoportal.ec.europa.eu/srv/eng/catalog.search#/overview?view=themeOverview&theme=oi) for more data sources.
