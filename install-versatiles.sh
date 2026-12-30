#!/usr/bin/env bash
set -euo pipefail

# Installs the versatiles of the commit in `versatiles.version` into ~/.versatiles/<commit>/, unless it is there.
# `./work.sh` runs it before every region. A build uses the binary of the commit that was pinned when it started, to
# its end, so an update never changes a region halfway (`src/lib/versatiles-bin.ts`). Needs Rust, see
# docs/build-servers.md.

cd "$(dirname "$0")"
commit=$(tr -d '[:space:]' <versatiles.version)
if ! [[ $commit =~ ^[0-9a-f]{40}$ ]]; then
	echo 'versatiles.version must hold the full hash of a commit of versatiles-rs' >&2
	exit 1
fi
root=$HOME/.versatiles/$commit
[ -x "$root/bin/versatiles" ] && exit 0

mkdir -p "$HOME/.versatiles"
# Two runs on the same server would compile it twice.
exec 9>"$HOME/.versatiles/.lock"
flock 9
[ -x "$root/bin/versatiles" ] && exit 0

# Into a folder of its own first, so that a binary in $root is always complete.
partial=$root.partial
if grep -q "^\"versatiles [^\"]*#$commit)\"" "$HOME/.cargo/.crates.toml" 2>/dev/null; then
	# `cargo install` without --root built this commit before.
	mkdir -p "$partial/bin"
	cp "$HOME/.cargo/bin/versatiles" "$partial/bin/versatiles"
else
	echo "Installing versatiles ${commit:0:8} from versatiles.version, which takes about half an hour..."
	# shellcheck source=/dev/null
	[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
	cargo install --git https://github.com/versatiles-org/versatiles-rs.git --rev "$commit" \
		--locked --all-features --force --root "$partial" versatiles
fi
mv "$partial" "$root"
echo "Installed $("$root/bin/versatiles" --version) of ${commit:0:8} in $root"
