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
WORKER    CPU, LAST HOUR      FREE      REGION       TASK   DONE  TASK FINISHES         THEN
worker-1  ▆▇▇▆▇▇▇▇▇▆▇▇  94 %  171 GB !  fr/bretagne  fetch  64 %  today, 23:40          5 more regions
worker-2  ▇▇▇▆▇▇▂▁▁▁▁▁  58 %  2.9 TB    hr           fetch  31 %  crashed today, 18:02  –

! worker-1: fr/bretagne needs about 240 GB more, but only 171 GB are free.
```

The time is the end of the current task; merging and the waiting regions can't be estimated. A `~` marks a rough estimate for a build that was started before it could report its progress.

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

1. Install the software on the server: the checkout in `~/orthophotos`, its dependencies, tmux and `versatiles`, see "Tools" in [docs/building-a-release.md](docs/building-a-release.md). On our Hetzner servers, `./server-run orthophotos <server>` in the `hetzner` repo does all of it.
2. For large regions, mount a volume. [docs/building-a-release.md](docs/building-a-release.md) explains how much space a region needs.
3. Add the server to `workers` in your local `config.env`, and log in once with `ssh` to accept its host key.
4. Configure it:

```bash
./workers.sh setup worker-3                                   # data in ~/orthophotos-data
./workers.sh setup worker-3 --data /mnt/volume/orthophotos    # … or on a volume
```

`setup` writes the server's `config.env`, which only its user can read, with all settings and logins from yours, except for the folders, the SSH key and `workers`. It creates an SSH key if there is none, and adds it to the storage box next to the existing ones. A `config.env` that's already there isn't changed.

At the end it runs `./workers.sh check`, which looks for missing tools, folders and settings, tests the login to the storage box, and warns if `versatiles` lacks a fix this pipeline needs. It changes nothing, so you can run it any time, also on busy servers. `./workers.sh run` runs it too, and refuses to start a build if something is missing.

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
15["check.ts"]
16["countries.ts"]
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
14["zarr-shard.ts"]
28["fill-mask.worker.ts"]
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
2T["status.ts"]
end
17["build-quality-zones.ts"]
subgraph 18["quality-zones"]
19["index.ts"]
1A["build.ts"]
1B["progress.ts"]
1C["steps.ts"]
end
1D["complete.ts"]
subgraph 1E["regions"]
subgraph 1F["**"]
1G["*.ts (56 files)"]
end
end
subgraph 1H["satellite"]
1I["index.ts"]
1J["bluemarble.ts"]
1K["raw-image.ts"]
1L["gebco.ts"]
1M["ocean.ts"]
1N["sentinel2.ts"]
1O["date-line.ts"]
end
subgraph 1P["workers"]
1Q["index.ts"]
20["check.ts"]
21["ssh.ts"]
22["command.ts"]
23["cpu.ts"]
24["disk.ts"]
25["report.ts"]
26["setup.ts"]
27["table.ts"]
end
subgraph 1R["run"]
1S["index.ts"]
1T["args.ts"]
1U["tasks.constants.ts"]
1V["cleanup.ts"]
1W["commands.ts"]
1X["regions.ts"]
1Y["status.ts"]
1Z["tasks.ts"]
end
29["preview.ts"]
subgraph 2A["server"]
2B["index.ts"]
2C["availability.ts"]
2D["vpl.ts"]
2E["coastline.ts"]
2F["frontend.ts"]
end
2G["publish-check.ts"]
2H["publish-hashes.ts"]
2I["publish-world.ts"]
subgraph 2J["queue"]
2K["choose.ts"]
2L["describe.ts"]
2M["entries.ts"]
2N["hold.ts"]
2O["index.ts"]
2P["storage.ts"]
end
2Q["run.ts"]
2R["status-build.ts"]
2S["status-fetch.ts"]
2U["work.ts"]
2V["workers.ts"]
end
1-->3
1-->6
3-->4
3-->16
4-->6
4-->15
4-->16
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
6-->14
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
17-->6
17-->19
19-->1A
1A-->6
1A-->1B
1A-->1C
1D-->6
1D-->1G
1D-->1Q
1G-->1I
1G-->6
1I-->1J
1I-->1L
1I-->1N
1J-->6
1J-->1K
1L-->6
1L-->1M
1L-->1K
1M-->1K
1N-->6
1N-->1O
1O-->6
1Q-->1S
1Q-->20
1Q-->22
1Q-->23
1Q-->24
1Q-->25
1Q-->26
1Q-->21
1Q-->27
1S-->1T
1S-->1V
1S-->1W
1S-->1X
1S-->1Y
1S-->1Z
1T-->1U
1V-->6
1W-->6
1Y-->6
1Y-->1U
1Z-->6
1Z-->1G
1Z-->1T
1Z-->1W
1Z-->1U
20-->1S
20-->21
22-->1S
23-->21
24-->6
26-->21
27-->6
27-->23
28-->M
29-->6
29-->1G
29-->1S
29-->2B
2B-->2C
2B-->2E
2B-->2F
2B-->2D
2C-->6
2C-->1G
2C-->2D
2D-->3
2D-->6
2D-->1G
2D-->2E
2E-->6
2F-->6
2G-->3
2G-->6
2G-->1G
2H-->6
2I-->6
2I-->1S
2I-->2B
2K-->6
2O-->2K
2O-->2L
2O-->2M
2O-->2N
2O-->2P
2P-->2M
2Q-->6
2Q-->2O
2Q-->1G
2Q-->1S
2R-->1G
2R-->8
2S-->6
2S-->1G
2S-->8
2U-->6
2U-->2O
2U-->1G
2U-->8
2U-->1Q
2V-->6
2V-->2O
2V-->1G
2V-->1S
2V-->1Q

class 0,2,5,7,18,1E,1F,1H,1P,1R,2A,2J subgraphs;
classDef subgraphs fill-opacity:0.1, fill:#888, color:#888, stroke:#888;
```

## Notes

Also check the [EU/EC INSPIRE Geoportal](https://inspire-geoportal.ec.europa.eu/srv/eng/catalog.search#/overview?view=themeOverview&theme=oi) for more data sources.
