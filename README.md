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

`./workers.sh` shows what your build servers are doing and when they finish. List their SSH addresses as `workers` in the `config.env` of your local machine, separated by spaces, or one per line between double quotes (without comments between them). If the checkout isn't in `~/orthophotos`, add its folder: `root@worker-1.example.org:/path/to/orthophotos`. Your SSH key must give access to the servers without a password.

```
WORKER    CPU                 FREE              REGION          TASK   DONE  LEFT  ENDS
worker-1  ▆▇▇▆▇▇▇▇▇▆▇▇  94 %  171 GB  59 % !  ┬ fr/bretagne +5  fetch  64 %  5.7h  12-20 23:40
                                              ├ pl/opolskie     fetch  22 %  18h   12-21 12:00
                                              └ ee              fetch  8 %   –     failed 12-20 16:10
worker-2  ▇▇▇▆▇▇▂▁▁▁▁▁  12 %  2.9 TB  85 %      hr              fetch  31 %  –     crashed 12-20 18:02

TO DO (2)
  disk        worker-1  fr/bretagne needs about 240.3 GB more, but only 171.0 GB are free.
  black fill  ee  3 areas  12-20 07:53
              → npm run check:fill -- ee

QUEUE (9)
  reserved    worker-2  de/bayern, be (again from 12-20 19:00)
  next        fr/  corse, normandie, occitanie
              at, pt, sk
              pl/  wielkopolskie

No fill in 11 regions checked in the last 3 days.
```

`LEFT` and `ENDS` (month, day and local time) are about the current task; merging and the waiting regions can't be estimated. The regions of a server are joined by a line and sorted by when they end; the server whose first region ends next comes first. A `~` marks a rough estimate for a build that was started before it could report its progress. `+5` after a region counts the regions after it in the same build, for builds started with a pattern such as `'fr/*'`. A build that failed or crashed in the last 24 hours keeps a row of its own until its region is built again, also while the server builds other regions.

In a terminal, the lines of a server after its first are dimmed. Red marks what has to be done now: a failed or crashed build whose region isn't in the queue again, a worker that can't be reached, a disk that gets too full, and the section `TO DO`. Yellow marks what is worth a look: a build that has done nothing for an hour, an idle worker while the queue still has regions, a failed build that will be built again (`failed 12-21 17:11, again 12-21 18:11`), and the section `TO LOOK AT`. The bars and numbers of `CPU`, and the free space in `FREE`, are coloured by their percentage on a scale from red (0 %) through yellow (50 %) to green (100 %), so a worker with an idle processor or a filling disk stands out. There are no colours in a pipe, or with `NO_COLOR` set.

`CPU` has a bar for every 5 minutes of the last hour, and the newest of them as a number; `▇` means that all cores are busy, `·` that there is no measurement. The values come from the Hetzner Cloud, through its tool `hcloud` on your local machine. Without it, the column is left out, and workers that aren't in the active project of `hcloud` show `–`.

`FREE` is the space left on the disk of `dir_data`, and its share of the disk. The warning compares it with what the running region still needs: the missing tiles, estimated from the finished ones, and the merged result. It also appears when less than 20 GB are free.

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
./workers.sh queue                            # show the whole queue
./workers.sh work worker-1                    # let an idle server build the queue
```

`work` starts `./work.sh` on the server. It takes the first region that isn't finished, that no other server is building and that fits on the disk, builds it with the tasks 1-3, looks for fill in the uploaded file as `npm run check:fill` does, and goes on until nothing is left for this server. Before each region it checks the server, and after each it updates the checkout. `./workers.sh` shows the result of each check for three days, black fill in `TO DO`, white fill in `TO LOOK AT` and the others as a count, unless the file was deleted or renamed since; the full report is in `.queue/checked/` on the storage box. New regions can be added at any time; a server that has finished needs another `work`.

`./workers.sh` shows what is waiting in the section `QUEUE`: under `reserved` the regions that only one server may build, with `(again)` after those that failed there, and under `next` those that any server takes, in this order. Neighbours of the same country share a line. Long lists are shortened; `./workers.sh queue` shows all of them. What needs attention is in `TO DO`:

- **A region failed.** The servers go on with the others. Most failures are servers of the sources that are down for a while, so a region that failed on a server is built there again after 1 hour, and after 4 hours if it fails again (`src/queue/retry.ts`). The server builds other regions meanwhile, and the retry comes when its current one is done, or next to it if there is room. Only after the third failure is the region marked as failed (`failed` in `TO DO`). `queue retry` starts a waiting retry at once. After a fix, `./workers.sh queue retry <region>` gives it back to the server it failed on (`<region> @<server>` in the queue): its tiles are there, so it only repeats what failed. It builds the region when its current one is done, or at once with `./run.sh <region> all` in a tmux window of its own. `--anywhere` gives it to every server instead, e.g. if that server is gone.
- **A build was stopped** with Ctrl+C. The server stops working on the queue. Its tiles stay there, so its region stays in the queue for that server only (`<region> @<server>`), and `work` on the same server goes on where it was stopped. To let any server build it, from the beginning, add it again without `--on`.
- **A server crashed.** Its region stays reserved. `work` on the same server goes on with it first; `queue retry` gives it to the others.
- **The disk is nearly full, or a check fails.** The server stops and prints why.

The disk space a region needs is estimated from its last result or its area, see `src/queue/choose.ts`. `--on` skips that check. For a region that is running, the server reserves what it still needs: from 20 finished items on, as `./workers.sh` forecasts it from them (`src/queue/forecast.ts`), before that the estimate less what its data folder holds. The server's host name has to be the first part of its address in `workers`.

The queue is in the folder `.queue` next to the region files on the storage box. Builds started with `./run.sh` or `./workers.sh run` reserve their regions there as well, so nothing is built twice.

**Several builds on one server.** A region with a slow source (a WMS, or a download limited per client like `pl/*`) leaves most cores idle. So while `./work.sh` builds a region, it starts the next one of the queue in a tmux window of its own (`work.ts --region <region>`) when the processor was busy less than half of the last 30 minutes, at least 40 % of the memory is free, the disk has room for it and for what the running builds still need, and fewer than six builds run there (`src/queue/capacity.ts`). Regions that size themselves to the memory of the machine (`memoryGB`, such as `fr/*` and the districts of Nordrhein-Westfalen) never run next to each other. Next to one of them, two more regions may start, if the memory it leaves is at least 8 GB and the processor was busy less than 65 % (`src/queue/capacity.ts`), because a converting French région alone keeps it at about half; each converts 1 image at a time instead of 4 (`CONVERT_CONCURRENCY=1`), because the other one takes its memory with every image it converts, and the available memory says nothing in between. Two regions with slow sources can then share that memory while a French région spends hours downloading its archives. Ctrl+C in the window of `./work.sh` stops only its own build. To restart a build of the queue, for newer code, start `./work.sh` again in the window of `./work.sh`, and `node --env-file=config.env --import tsx/esm src/work.ts --region <region>` in the window of a region next to it: both go on where the build stopped, and the queue notes a failure for a retry and looks for fill in the result. A region of the queue restarted with `./run.sh` misses both, and so does a server without `./work.sh`, which takes nothing from the queue: `./workers.sh` warns about either. Other regions can also be started by hand: start each with `./run.sh <region> all` in a tmux window of its own on the server. They share the disk, so add up the space they need. `./workers.sh` shows all of them. `./work.sh` leaves out the regions that these builds reserve. Never start a second `./work.sh` on the same server: it would take the region its server has reserved as its own, and build it a second time. `./workers.sh update` and `run` refuse busy servers, because a running build loads some code later, such as the worker thread of `maskFillFile`. A `git pull` by hand is safe if `git diff --stat <its commit> origin/main -- package.json package-lock.json src/lib/fill-mask.ts src/lib/fill-mask.worker.ts src/lib/command.ts src/lib/fs.ts src/lib/retry.ts src/lib/delay.ts src/lib/progress.ts` shows nothing: these are the files that thread loads (December 2026).

### Adding a build server

Any Linux server you can reach with SSH can be a worker. [docs/build-servers.md](docs/build-servers.md) lists what it needs and how to install the software. Then add it to `workers` in your local `config.env` and configure it:

```bash
./workers.sh setup worker-3    # write its config.env (or add new settings to it), and give it access to the storage box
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
2I["fill-mask.worker.ts"]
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
2X["status.ts"]
end
18["build-quality-zones.ts"]
subgraph 19["quality-zones"]
1A["index.ts"]
1B["build.ts"]
1C["progress.ts"]
1D["steps.ts"]
end
1E["check-fill.ts"]
subgraph 1F["fill-check"]
1G["cells.ts"]
end
subgraph 1H["regions"]
subgraph 1I["**"]
1J["*.ts (56 files)"]
end
end
subgraph 1K["satellite"]
1L["index.ts"]
1M["bluemarble.ts"]
1N["raw-image.ts"]
1O["gebco.ts"]
1P["ocean.ts"]
1Q["sentinel2.ts"]
1R["date-line.ts"]
end
subgraph 1S["server"]
1T["index.ts"]
1U["availability.ts"]
1V["vpl.ts"]
1W["coastline.ts"]
1X["frontend.ts"]
end
1Y["complete.ts"]
subgraph 1Z["workers"]
20["index.ts"]
2A["check.ts"]
2B["ssh.ts"]
2C["command.ts"]
2D["cpu.ts"]
2E["disk.ts"]
2F["report.ts"]
2G["setup.ts"]
2H["table.ts"]
end
subgraph 21["run"]
22["index.ts"]
23["args.ts"]
24["tasks.constants.ts"]
25["cleanup.ts"]
26["commands.ts"]
27["regions.ts"]
28["status.ts"]
29["tasks.ts"]
end
2J["preview.ts"]
2K["publish-check.ts"]
2L["publish-hashes.ts"]
2M["publish-world.ts"]
subgraph 2N["queue"]
2O["choose.ts"]
2P["describe.ts"]
2Q["entries.ts"]
2R["hold.ts"]
2S["index.ts"]
2T["storage.ts"]
end
2U["run.ts"]
2V["status-build.ts"]
2W["status-fetch.ts"]
2Y["work.ts"]
2Z["workers.ts"]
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
1E-->1G
1E-->6
1E-->1J
1E-->1T
1E-->8
1J-->1L
1J-->6
1L-->1M
1L-->1O
1L-->1Q
1M-->6
1M-->1N
1O-->6
1O-->1P
1O-->1N
1P-->1N
1Q-->6
1Q-->1R
1R-->6
1T-->1U
1T-->1W
1T-->1X
1T-->1V
1U-->6
1U-->1J
1U-->1V
1V-->3
1V-->6
1V-->1J
1V-->1W
1W-->6
1X-->6
1Y-->6
1Y-->1J
1Y-->20
20-->22
20-->2A
20-->2C
20-->2D
20-->2E
20-->2F
20-->2G
20-->2B
20-->2H
22-->23
22-->25
22-->26
22-->27
22-->28
22-->29
23-->24
25-->6
26-->6
28-->6
28-->24
29-->6
29-->1J
29-->23
29-->26
29-->24
2A-->22
2A-->2B
2C-->22
2D-->2B
2E-->6
2G-->2B
2H-->6
2H-->2D
2I-->M
2J-->6
2J-->1J
2J-->22
2J-->1T
2K-->3
2K-->6
2K-->1J
2L-->6
2M-->6
2M-->22
2M-->1T
2O-->6
2S-->2O
2S-->2P
2S-->2Q
2S-->2R
2S-->2T
2T-->2Q
2U-->6
2U-->2S
2U-->1J
2U-->22
2V-->1J
2V-->8
2W-->6
2W-->1J
2W-->8
2Y-->6
2Y-->2S
2Y-->1J
2Y-->8
2Y-->20
2Z-->6
2Z-->2S
2Z-->1J
2Z-->22
2Z-->20

class 0,2,5,7,19,1F,1H,1I,1K,1S,1Z,21,2N subgraphs;
classDef subgraphs fill-opacity:0.1, fill:#888, color:#888, stroke:#888;
```

## Notes

Also check the [EU/EC INSPIRE Geoportal](https://inspire-geoportal.ec.europa.eu/srv/eng/catalog.search#/overview?view=themeOverview&theme=oi) for more data sources.
