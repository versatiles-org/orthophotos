#!/bin/sh
# Checks whether builds can run on a server, for `./workers.sh check`, `setup` and `run`. It changes nothing.
# Arguments: the folder of the checkout, the required commands, and where the local machine's `config.env`
# has the results uploaded to: `ssh_host` and `ssh_dir`, or nothing. The last one is the name of the worker there.
#
# Output: one finding per line, as "<problem|warning><tab><text>". Every command that could read from standard
# input gets /dev/null, because this script itself comes from there.

enter_checkout "$1"
commands=$2
storage=${3:+$3:${4%/}}
name_there=$5

problem() { printf 'problem\t%s\n' "$1"; }
warning() { printf 'warning\t%s\n' "$1"; }

# A build runs in a login shell in tmux, which may find more than this one.
login_path=$("${SHELL:-sh}" -lc 'printf "\n%s" "$PATH"' </dev/null 2>/dev/null | tail -n 1)
PATH=${login_path:-$PATH}
export PATH

missing=
for command in $commands; do
	command -v "$command" >/dev/null || missing="$missing $command"
done
[ -z "$missing" ] || problem "not installed:$missing"

node -e 'process.exit(parseInt(process.versions.node) < 22 ? 1 : 0)' </dev/null 2>/dev/null || problem 'needs Node.js 22 or later'
[ -d node_modules ] || problem 'no node_modules: run npm ci in the checkout'

if command -v versatiles >/dev/null; then
	if ! versatiles mosaic --help </dev/null 2>/dev/null | grep -q '^ *tile '; then
		problem 'versatiles was built without GDAL, so it has no "mosaic tile"'
	fi
fi

# Builds use the versatiles of versatiles.version, see install-versatiles.sh.
pinned=$(tr -d '[:space:]' <versatiles.version 2>/dev/null)
if [ -n "$pinned" ] && [ ! -x "$HOME/.versatiles/$pinned/bin/versatiles" ]; then
	warning "versatiles $(printf %.8s "$pinned") of versatiles.version isn't installed: ./work.sh installs it before its next region, or run ./install-versatiles.sh"
fi

# See setup.sh.
if [ "$(id -u)" = 0 ] && command -v systemctl >/dev/null; then
	policy=$(systemctl --user show -p DefaultOOMPolicy --value </dev/null 2>/dev/null)
	[ -z "$policy" ] || [ "$policy" = continue ] ||
		warning 'a build that runs out of memory would end its whole tmux window, with ./work.sh: run ./workers.sh setup'
fi

if [ ! -f config.env ]; then
	problem 'no config.env'
	exit 0
fi
for name in dir_data dir_temp; do
	folder=$(setting "$name")
	if [ -z "$folder" ]; then
		problem "$name is missing in config.env"
	elif [ ! -d "$folder" ]; then
		problem "$name in config.env is not a folder: $folder"
	elif [ ! -w "$folder" ]; then
		problem "$name in config.env is not writable: $folder"
	fi
done

host=$(setting ssh_host)
if [ -z "$host" ]; then
	[ -z "$storage" ] || problem 'no ssh_host in config.env, so results would not be uploaded'
	exit 0
fi
folder=$(setting ssh_dir)
[ -z "$storage" ] || [ "$host:${folder%/}" = "$storage" ] ||
	warning 'uploads to another place than the config.env of this machine says (ssh_host, ssh_dir)'

# Reservations in the queue carry the host name, like `getOwnName()` in `hold.ts`.
own_name=$(uname -n)
own_name=${own_name%%.*}
[ -z "$name_there" ] || [ "$own_name" = "$name_there" ] ||
	warning "its host name is \"$own_name\", so the queue doesn't recognize it as \"$name_there\", see docs/build-servers.md"
message=$(storage_login) || problem "no access to the storage box: $message"
