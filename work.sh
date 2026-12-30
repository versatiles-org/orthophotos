#!/usr/bin/env bash
# Builds the regions of the queue one after another, see "Sharing the regions" in README.md.

# As a function, because bash reads a script while it runs it, and `git pull` may change this one. One region per
# run: after the pull it starts itself again, so that a change to this script takes effect at the next region.
main() {
	# Installs the versatiles of versatiles.version, then builds one region. Ends with an error when there is nothing
	# left to build, or something has to be fixed first.
	node --env-file=config.env --import tsx/esm src/work.ts || exit
	# So that every region is built with the current code.
	{ git pull --quiet --ff-only && npm install --no-audit --no-fund --loglevel=error; } ||
		{ echo 'Stopped: could not update the checkout.' >&2; exit 1; }
	exec ./work.sh
}

cd "$(dirname "$0")" && main
