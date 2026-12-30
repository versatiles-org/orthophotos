# Build servers

Any Linux server you can reach with SSH can build regions, wherever it's hosted. This page describes what it needs and how to add it as a worker. The commands for daily use are in "Several build servers" in the [README](../README.md).

Only add servers you trust: `setup` copies the logins in your `config.env` to them, and they can write to the storage.

## Requirements

|              |                                                                                                                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **System**   | Linux with `apt`, and GDAL 3.8 or later in its packages. We use Debian 13. The processor can be x86-64 or ARM.                                                                                                                                        |
| **Login**    | With an SSH key and without a password. The user doesn't have to be root, but needs root once to install the software.                                                                                                                                |
| **Software** | The tools from "Install the software". `./workers.sh check` reports what is missing.                                                                                                                                                                  |
| **Cores**    | As many as you can get: tiling keeps all cores busy, unless a slow source sets the pace. Ours have 16.                                                                                                                                                |
| **Memory**   | 32 GB for all regions. One step of `fr/*`, `lu`, `sk` and the districts of Nordrhein-Westfalen can take 20 GB (`memoryGB` in the code of the regions). At least 4 GB to compile `versatiles`.                                                         |
| **Disk**     | Depends on the region: 2.5 to 6 times the size of its result, plus 20 GB. 300 GB are enough for nearly all of them; [building-a-release.md](building-a-release.md) explains the estimate. The Sentinel-2 layer needs 1.5 TB, for example on a volume. |
| **Network**  | Downloads of up to several TB per region, so watch out for traffic limits. The server has to reach the sources and the storage.                                                                                                                       |

## Storage

Results go to a server with SSH and SFTP, the same one for all workers: `ssh_host` and `ssh_dir` in `config.env`. The code calls it the storage box, because ours is one from Hetzner, but any Linux server with OpenSSH works. The folder `ssh_dir` has to exist.

Without storage, a worker can still build with the tasks `1-2`. The results then stay in its `dir_data`, and there is no queue.

## Install the software

On the new server, as root. As another user, put `sudo` in front of `apt-get`, `bash -` and `./install-dependencies.sh`.

```bash
# Tools, and Node.js 22 or later
apt-get update
apt-get install -y build-essential curl git openssh-client pkg-config procps sudo tmux
curl -fsSL https://deb.nodesource.com/setup_lts.x | bash -
apt-get install -y nodejs

# This repository
git clone https://github.com/versatiles-org/orthophotos.git ~/orthophotos
cd ~/orthophotos
npm ci
./install-dependencies.sh

# Rust and GDAL, for the versatiles of versatiles.version, which ./work.sh installs before its first region
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
. ~/.cargo/env
curl -fsSL https://raw.githubusercontent.com/versatiles-org/versatiles-rs/dev/scripts/install-gdal.sh | bash
cargo install --git https://github.com/versatiles-org/versatiles-rs.git --branch dev --locked --all-features --force versatiles
```

The last command installs a `versatiles` in `PATH`, for the checks and for working by hand. The builds use another one: the commit of versatiles-rs in `versatiles.version`, which `./install-versatiles.sh` compiles into `~/.versatiles/<commit>/` in about half an hour. `src/work.ts` runs it before every region, so the loop of `./work.sh` and the builds it starts next to it get a new commit at their next region, and `./workers.sh run` runs it before its build. A build keeps the binary it started with, so a new commit never changes a region halfway, also while other builds run on the same server. `./workers.sh` lists the workers that don't have the commit yet.

To update the builds, set `versatiles.version` to a newer commit of `dev` whose CI has passed, and push it. Each worker installs it before its next region. Commits that move or change tiles, such as a new conversion of a coordinate system, make the regions built before and after differ, so build the regions that need it again. Why it has to be `dev` is explained in "Tools" in [building-a-release.md](building-a-release.md).

The VersaTiles team has a script for these steps on its own Hetzner servers, in a private repository. It does nothing else that a worker needs.

## Add the server

1. On your own machine, add the server to `workers` in `config.env`:

   ```bash
   workers="root@worker-1.example.org root@worker-2.example.org:/path/to/orthophotos"
   ```

   The folder is only needed if the checkout isn't in `~/orthophotos`. The first part of the address has to be the host name of the server (`hostname -s`), because the queue knows it by that name. If it isn't, or if the server has another port or only an IP address, add an entry to your `~/.ssh/config` and use its name in `workers`:

   ```
   Host worker-3
     HostName 192.0.2.10
     User root
     Port 2222
   ```

2. Log in once with `ssh`, to accept the host key of the server. Do the same for the storage.

3. Configure the server:

   ```bash
   ./workers.sh setup worker-3                                   # data in ~/orthophotos-data
   ./workers.sh setup worker-3 --data /mnt/volume/orthophotos    # … or on a volume
   ```

   `setup` writes the server's `config.env`, which only its user can read, with all settings and logins from yours, except for the folders, the SSH key and `workers`. To a `config.env` that's already there, it only adds the settings and logins that it lacks, such as one added to yours later; the lines it has stay as they are, so run `setup` again after adding a login. On a server with systemd, where it runs as root, it sets `DefaultOOMPolicy=continue` for the user's systemd (`/etc/systemd/user.conf.d/orthophotos-oom.conf`): tmux starts every window in a systemd scope, and with the default `stop`, a process that the kernel ends for lack of memory takes its whole window with it, `./work.sh` included. With `continue`, only that build fails, and the queue builds it again later. `check` warns if the setting is missing. It also creates an SSH key if there is none, and adds it to the storage. That only works with a Hetzner storage box. For any other server it prints the key: add it to `~/.ssh/authorized_keys` there, and run `setup` again.

4. At the end, `setup` runs `./workers.sh check`, which looks for missing tools, folders and settings, tests the login to the storage, and warns if `versatiles` lacks a fix this pipeline needs. It changes nothing, so you can run it any time, also on busy servers. `./workers.sh run` runs it too, and refuses to start a build if something is missing.

5. Try it with a small region, and look at the overview:

   ```bash
   ./workers.sh run worker-3 li 1-2
   ./workers.sh
   ```

## CPU usage

The column `CPU` in `./workers.sh` is only there for servers in the Hetzner Cloud, see the [README](../README.md). Everything else works the same on other servers.
