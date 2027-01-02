[![Code coverage](https://codecov.io/gh/versatiles-org/orthophotos/branch/main/graph/badge.svg)](https://app.codecov.io/github/versatiles-org/orthophotos)
[![CI status](https://img.shields.io/github/actions/workflow/status/versatiles-org/orthophotos/ci.yml)](https://github.com/versatiles-org/orthophotos/actions/workflows/ci.yml)

# Orthophotos

This repository contains scripts and tools to fetch, process, and serve raster tiles generated from orthophotos. It provides automated workflows for downloading raw orthophoto data from European national agencies, processing it into `*.versatiles` containers, and preparing a server to preview them.

## Contents

- **`/src/regions/`**: TypeScript region definitions — each file defines metadata and a pipeline for fetching + converting orthophoto data.
- **`/src/`**: TypeScript source code for the pipeline, utilities, status checking, and server preparation.
- **`/web/`**: HTML and related files used to run a test server that previews all processed orthophoto data.
- **`/data/`**: NUTS TopoJSON reference data for region matching.

## Region statuses

<!--- This chapter is generated automatically --->

Each region has one of these statuses. The [status page](https://versatiles.org/orthophotos/) shows them on a map, with the regions being built now.

|                                                                    | Status   | Meaning                                                                | Regions |
| ------------------------------------------------------------------ | -------- | ---------------------------------------------------------------------- | ------: |
| <img src="docs/status/outdated.svg" width="12" height="12" alt=""> | Outdated | On the map, but newer imagery or a needed fix of the scraper is known. |       4 |
| <img src="docs/status/released.svg" width="12" height="12" alt=""> | Released | On the map and current.                                                |     128 |
| <img src="docs/status/built.svg" width="12" height="12" alt="">    | Built    | A new file is uploaded, but hasn't passed the fill check yet.          |         |
| <img src="docs/status/building.svg" width="12" height="12" alt=""> | Building | A build server is building it.                                         |         |
| <img src="docs/status/ready.svg" width="12" height="12" alt="">    | Ready    | The scraper is written or updated, but hasn't made a release since.    |      49 |
| <img src="docs/status/planned.svg" width="12" height="12" alt="">  | Planned  | A source is known, but there is no scraper yet.                        |      61 |
| <img src="docs/status/blocked.svg" width="12" height="12" alt="">  | Blocked  | The licence or a technical problem stops it.                           |      38 |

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
1C["check.ts"]
1D["countries.ts"]
end
subgraph 5["lib"]
6["index.ts"]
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
S["jp2.ts"]
T["pipeline.ts"]
U["openaerialmap.ts"]
V["process_tiles.ts"]
W["temp.ts"]
X["tile-groups.ts"]
Y["versatiles.ts"]
Z["quality-map.ts"]
10["versatiles-bin.ts"]
11["validators.ts"]
12["raster-windows.ts"]
13["rate-limit.ts"]
14["remote-hashes.ts"]
15["remote-listing.ts"]
16["remote-zip.ts"]
17["tile-mosaic.ts"]
18["wms-region.ts"]
19["wms.ts"]
1A["xml.ts"]
1B["zarr-shard.ts"]
2S["fill-mask.worker.ts"]
end
subgraph 7["status"]
8["index.ts"]
9["geojson.ts"]
A["ascii.ts"]
B["html.ts"]
C["current.ts"]
D["legend.ts"]
E["stats.ts"]
F["regions.ts"]
G["style.ts"]
3C["status.ts"]
end
1E["build-quality-zones.ts"]
subgraph 1F["quality-zones"]
1G["index.ts"]
1H["build.ts"]
1I["progress.ts"]
1J["steps.ts"]
end
1K["check-fill.ts"]
subgraph 1L["fill-check"]
1M["check.ts"]
24["cells.ts"]
end
subgraph 1N["regions"]
subgraph 1O["**"]
1P["*.ts (91 files)"]
end
end
subgraph 1Q["satellite"]
1R["index.ts"]
1S["bluemarble.ts"]
1T["raw-image.ts"]
1U["gebco.ts"]
1V["ocean.ts"]
1W["sentinel2.ts"]
1X["date-line.ts"]
end
subgraph 1Y["server"]
1Z["index.ts"]
20["availability.ts"]
21["vpl.ts"]
22["coastline.ts"]
23["frontend.ts"]
end
25["complete.ts"]
subgraph 26["workers"]
27["index.ts"]
2H["check.ts"]
2I["ssh.ts"]
2J["command.ts"]
2K["cpu.ts"]
2L["disk.ts"]
2M["report.ts"]
2N["sections.ts"]
2O["style.ts"]
2P["setup.ts"]
2Q["table.ts"]
2R["versatiles.ts"]
end
subgraph 28["run"]
29["index.ts"]
2A["args.ts"]
2B["tasks.constants.ts"]
2C["cleanup.ts"]
2D["commands.ts"]
2E["regions.ts"]
2F["status.ts"]
2G["tasks.ts"]
end
2T["preview.ts"]
2U["publish-check.ts"]
2V["publish-hashes.ts"]
2W["publish-world.ts"]
subgraph 2X["queue"]
2Y["capacity.ts"]
2Z["choose.ts"]
30["describe.ts"]
31["entries.ts"]
32["forecast.ts"]
33["hold.ts"]
34["index.ts"]
35["retry.ts"]
36["storage.ts"]
end
37["run.ts"]
38["status-build.ts"]
39["status-dev.ts"]
3A["status-fetch.ts"]
3B["status-legend.ts"]
3D["work.ts"]
3E["workers.ts"]
end
1-->3
1-->6
3-->4
3-->1D
4-->6
4-->1C
4-->1D
6-->8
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
6-->U
6-->T
6-->V
6-->J
6-->Z
6-->12
6-->13
6-->14
6-->15
6-->16
6-->K
6-->W
6-->X
6-->17
6-->11
6-->Y
6-->18
6-->19
6-->1A
6-->1B
8-->9
8-->B
8-->F
8-->E
8-->G
9-->A
B-->C
B-->D
B-->E
F-->6
G-->6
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
S-->O
S-->T
T-->H
T-->J
U-->H
U-->K
V-->P
V-->O
V-->T
V-->W
V-->X
V-->11
W-->O
X-->O
X-->Y
Y-->H
Y-->L
Y-->M
Y-->N
Y-->O
Y-->Z
Y-->10
Z-->L
11-->H
11-->K
13-->I
13-->K
14-->H
14-->L
15-->H
15-->L
18-->H
18-->Q
18-->K
18-->11
18-->19
19-->H
19-->O
19-->K
19-->1A
1E-->6
1E-->1G
1G-->1H
1H-->6
1H-->1I
1H-->1J
1K-->1M
1K-->6
1K-->1Z
1M-->6
1M-->1P
1M-->1Z
1M-->8
1M-->24
1P-->1R
1P-->6
1R-->1S
1R-->1U
1R-->1W
1S-->6
1S-->1T
1U-->6
1U-->1V
1U-->1T
1V-->1T
1W-->6
1W-->1X
1X-->6
1Z-->20
1Z-->22
1Z-->23
1Z-->21
20-->6
20-->1P
20-->21
21-->3
21-->6
21-->1P
21-->22
22-->6
23-->6
25-->6
25-->1P
25-->27
27-->29
27-->2H
27-->2J
27-->2K
27-->2L
27-->2M
27-->2N
27-->2P
27-->2I
27-->2O
27-->2Q
27-->2R
29-->2A
29-->2C
29-->2D
29-->2E
29-->2F
29-->2G
2A-->2B
2C-->6
2D-->6
2D-->10
2F-->6
2F-->2B
2G-->1M
2G-->6
2G-->1P
2G-->2A
2G-->2D
2G-->2F
2G-->2B
2H-->29
2H-->2I
2J-->29
2K-->2I
2L-->6
2M-->2F
2N-->2O
2P-->2I
2Q-->6
2Q-->2K
2Q-->2O
2S-->N
2T-->6
2T-->1P
2T-->29
2T-->1Z
2U-->3
2U-->6
2U-->1P
2V-->6
2W-->6
2W-->29
2W-->1Z
2Z-->6
32-->2L
34-->2Y
34-->2Z
34-->30
34-->31
34-->32
34-->33
34-->35
34-->36
36-->31
36-->35
37-->6
37-->34
37-->1P
37-->29
38-->1P
38-->8
39-->38
3A-->6
3A-->34
3A-->1P
3A-->8
3B-->1P
3B-->D
3D-->1M
3D-->6
3D-->34
3D-->1P
3D-->29
3D-->1Z
3D-->8
3D-->27
3E-->6
3E-->10
3E-->34
3E-->1P
3E-->29
3E-->27

class 0,2,5,7,1F,1L,1N,1O,1Q,1Y,26,28,2X subgraphs;
classDef subgraphs fill-opacity:0.1, fill:#888, color:#888, stroke:#888;
```

## Notes

Also check the [EU/EC INSPIRE Geoportal](https://inspire-geoportal.ec.europa.eu/srv/eng/catalog.search#/overview?view=themeOverview&theme=oi) for more data sources.

For countries outside the EU, the [aerial imagery atlas of technicalgis.com](https://www.technicalgis.com/aerial-imagery-atlas/) is a good starting point. Read its country pages, too, because they link to the services. It isn't complete: "None known" doesn't mean that there is no source, and licences have to be checked at the agency itself.
