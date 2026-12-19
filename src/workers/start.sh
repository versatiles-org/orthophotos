#!/bin/sh
# Starts a build in tmux, for `npm run workers run`. Arguments: the folder of the checkout, the region
# or pattern, and the tasks. The caller has checked both, so they're safe inside quotes.

enter_checkout "$1"
require_idle
command -v tmux >/dev/null || refuse 'tmux is not installed'

# The shell after the build keeps the window open, so its output can still be read.
command="./run.sh '$2' $3; exec \"\${SHELL:-sh}\""
if tmux has-session -t =orthophotos 2>/dev/null; then
	# Without -d, so that attaching to the session shows this build.
	pane=$(tmux new-window -P -F '#{pane_id}' -t =orthophotos: -c "$PWD" "$command")
else
	pane=$(tmux new-session -d -P -F '#{pane_id}' -s orthophotos -x 200 -y 50 -c "$PWD" "$command")
fi || refuse 'tmux could not start the build'

# Missing tools or settings stop a build within seconds.
sleep "${START_CHECK_SECONDS:-10}"
if [ -z "$(node_processes 'src/run\.ts')" ]; then
	printf 'ended\n'
	tmux capture-pane -p -t "$pane" | grep . | tail -n 15
	exit 0
fi
printf 'running\n'
git log -1 --format='%h %s'
