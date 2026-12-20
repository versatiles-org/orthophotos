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
| 2   | merge  | Merge .versatiles files directly into the remote file  |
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
WORKER    CPU, LAST HOUR      FREE      REGION       TASK   DONE  LEFT  TASK FINISHES        THEN
worker-1  ▆▇▇▆▇▇▇▇▇▆▇▇  94 %  171 GB !  fr/bretagne  fetch  64 %  5.7h  12-20 23:40          5 more regions
worker-2  ▇▇▇▆▇▇▂▁▁▁▁▁  58 %  2.9 TB    hr           fetch  31 %  –     crashed 12-20 18:02  –

! worker-1: fr/bretagne needs about 240 GB more, but only 171 GB are free.
```

`LEFT` and `TASK FINISHES` (month, day and local time) are about the current task; merging and the waiting regions can't be estimated. The server that finishes next comes first. A `~` marks a rough estimate for a build that was started before it could report its progress.

`CPU, LAST HOUR` has a bar for every 5 minutes, and the average; `▇` means that all cores are busy, `·` that there is no measurement. The values come from the Hetzner Cloud, through its tool `hcloud` on your local machine. Without it, the column is left out, and workers that aren't in the active project of `hcloud` show `–`.

`FREE` is the space left on the disk of `dir_data`. The warning compares it with what the running region still needs: the missing tiles, estimated from the finished ones, and the merged result. It also appears when less than 20 GB are free.

These commands save logging in to the servers:

```bash
./workers.sh update                           # git pull and npm install on all idle workers
./workers.sh update worker-1                  # … on one
./workers.sh run worker-1 'fr/*' 1-2          # update it and start a build in tmux
```

Busy workers are never updated, because a running build still loads some of its code. `run` refuses if the worker is busy or can't be updated, if another worker is building one of the regions, or if one can't be reached to check that; `--force` ignores an unreachable one. The build starts in the tmux session that is open on the worker: in a pane with an empty prompt, or else in a new window. Without a session, it opens one called "orthophotos". With `all` or `1-3`, the tiles of each region are deleted once its result is uploaded, so that a batch like `fr/*` doesn't fill the disk. With `1-2` they stay, and you can merge again if the result turns out to be wrong. Task 3 without task 2 is refused: run it on the worker, once the result is checked.

### Sharing the regions

Instead of giving each server its own regions, put them into a queue that all servers take them from:

```bash
./workers.sh queue add hr ch 'fr/*'           # in this order
./workers.sh queue add de/bayern --on worker-2  # only worker-2, e.g. because of its disk
./workers.sh queue add lu --first             # before the others
./workers.sh queue remove ch
./workers.sh work worker-1                    # let an idle server build the queue
```

`work` starts `./work.sh` on the server. It takes the first region that isn't finished, that no other server is building and that fits on the disk, builds it with the tasks 1-3, and goes on until nothing is left for this server. Before each region it checks the server, and after each it updates the checkout. New regions can be added at any time; a server that has finished needs another `work`.

`./workers.sh` shows what is waiting, and what needs attention:

- **A region failed.** The servers go on with the others. `./workers.sh queue retry <region>` lets it be built again.
- **A build was stopped** with Ctrl+C. Its region is free again, and the server stops working on the queue. Its tiles stay there, so `work` on the same server goes on where it was stopped.
- **A server crashed.** Its region stays reserved. `work` on the same server goes on with it first; `queue retry` gives it to the others.
- **The disk is nearly full, or a check fails.** The server stops and prints why.

The disk space a region needs is estimated from its last result or its area, see `src/queue/choose.ts`. `--on` skips that check. The server's host name has to be the first part of its address in `workers`.

The queue is in the folder `.queue` next to the region files on the storage box. Builds started with `./run.sh` or `./workers.sh run` reserve their regions there as well, so nothing is built twice.

### Adding a build server

Any Linux server you can reach with SSH can be a worker. [docs/build-servers.md](docs/build-servers.md) lists what it needs and how to install the software. Then add it to `workers` in your local `config.env` and configure it:

```bash
./workers.sh setup worker-3    # write its config.env, and give it access to the storage box
./workers.sh check worker-3    # look for missing tools and settings, at any time
```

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
16["check.ts"]
17["countries.ts"]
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
R["jp2.ts"]
S["pipeline.ts"]
T["process_tiles.ts"]
U["temp.ts"]
V["tile-groups.ts"]
W["versatiles.ts"]
X["quality-map.ts"]
Y["validators.ts"]
Z["rate-limit.ts"]
10["remote-hashes.ts"]
11["remote-listing.ts"]
12["remote-zip.ts"]
13["wms.ts"]
14["xml.ts"]
15["zarr-shard.ts"]
29["fill-mask.worker.ts"]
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
2U["status.ts"]
end
18["build-quality-zones.ts"]
subgraph 19["quality-zones"]
1A["index.ts"]
1B["build.ts"]
1C["progress.ts"]
1D["steps.ts"]
end
1E["complete.ts"]
subgraph 1F["regions"]
subgraph 1G["**"]
1H["*.ts (56 files)"]
end
end
subgraph 1I["satellite"]
1J["index.ts"]
1K["bluemarble.ts"]
1L["raw-image.ts"]
1M["gebco.ts"]
1N["ocean.ts"]
1O["sentinel2.ts"]
1P["date-line.ts"]
end
subgraph 1Q["workers"]
1R["index.ts"]
21["check.ts"]
22["ssh.ts"]
23["command.ts"]
24["cpu.ts"]
25["disk.ts"]
26["report.ts"]
27["setup.ts"]
28["table.ts"]
end
subgraph 1S["run"]
1T["index.ts"]
1U["args.ts"]
1V["tasks.constants.ts"]
1W["cleanup.ts"]
1X["commands.ts"]
1Y["regions.ts"]
1Z["status.ts"]
20["tasks.ts"]
end
2A["preview.ts"]
subgraph 2B["server"]
2C["index.ts"]
2D["availability.ts"]
2E["vpl.ts"]
2F["coastline.ts"]
2G["frontend.ts"]
end
2H["publish-check.ts"]
2I["publish-hashes.ts"]
2J["publish-world.ts"]
subgraph 2K["queue"]
2L["choose.ts"]
2M["describe.ts"]
2N["entries.ts"]
2O["hold.ts"]
2P["index.ts"]
2Q["storage.ts"]
end
2R["run.ts"]
2S["status-build.ts"]
2T["status-fetch.ts"]
2V["work.ts"]
2W["workers.ts"]
end
1-->3
1-->6
3-->4
3-->17
4-->6
4-->16
4-->17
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
6-->T
6-->I
6-->X
6-->Z
6-->10
6-->11
6-->12
6-->J
6-->U
6-->V
6-->Y
6-->W
6-->13
6-->14
6-->15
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
R-->N
R-->S
S-->G
S-->I
T-->O
T-->N
T-->S
T-->U
T-->V
T-->Y
U-->N
V-->N
V-->W
W-->G
W-->K
W-->L
W-->M
W-->N
W-->X
X-->K
Y-->G
Y-->J
Z-->H
Z-->J
10-->G
10-->K
11-->G
11-->K
13-->G
13-->14
18-->6
18-->1A
1A-->1B
1B-->6
1B-->1C
1B-->1D
1E-->6
1E-->1H
1E-->1R
1H-->1J
1H-->6
1J-->1K
1J-->1M
1J-->1O
1K-->6
1K-->1L
1M-->6
1M-->1N
1M-->1L
1N-->1L
1O-->6
1O-->1P
1P-->6
1R-->1T
1R-->21
1R-->23
1R-->24
1R-->25
1R-->26
1R-->27
1R-->22
1R-->28
1T-->1U
1T-->1W
1T-->1X
1T-->1Y
1T-->1Z
1T-->20
1U-->1V
1W-->6
1X-->6
1Z-->6
1Z-->1V
20-->6
20-->1H
20-->1U
20-->1X
20-->1V
21-->1T
21-->22
23-->1T
24-->22
25-->6
27-->22
28-->6
28-->24
29-->M
2A-->6
2A-->1H
2A-->1T
2A-->2C
2C-->2D
2C-->2F
2C-->2G
2C-->2E
2D-->6
2D-->1H
2D-->2E
2E-->3
2E-->6
2E-->1H
2E-->2F
2F-->6
2G-->6
2H-->3
2H-->6
2H-->1H
2I-->6
2J-->6
2J-->1T
2J-->2C
2L-->6
2P-->2L
2P-->2M
2P-->2N
2P-->2O
2P-->2Q
2Q-->2N
2R-->6
2R-->2P
2R-->1H
2R-->1T
2S-->1H
2S-->8
2T-->6
2T-->1H
2T-->8
2V-->6
2V-->2P
2V-->1H
2V-->8
2V-->1R
2W-->6
2W-->2P
2W-->1H
2W-->1T
2W-->1R

class 0,2,5,7,19,1F,1G,1I,1Q,1S,2B,2K subgraphs;
classDef subgraphs fill-opacity:0.1, fill:#888, color:#888, stroke:#888;
```

## Notes

Also check the [EU/EC INSPIRE Geoportal](https://inspire-geoportal.ec.europa.eu/srv/eng/catalog.search#/overview?view=themeOverview&theme=oi) for more data sources.
