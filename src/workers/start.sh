#!/bin/sh
# Starts a build in tmux, for `./workers.sh run`. Arguments: the folder of the checkout, the region
# or pattern, and the tasks. The caller has checked both, so they're safe inside quotes. Without a region, the
# worker builds those of the queue.

enter_checkout "$1"
require_idle
command -v tmux >/dev/null || refuse 'tmux is not installed'
if [ -n "$2" ]; then command="./run.sh '$2' $3"; else command=./work.sh; fi
run_in_tmux "$command" || refuse 'tmux could not start the build'

# Missing tools or settings stop a build within seconds.
sleep "${START_CHECK_SECONDS:-10}"
if [ -z "$(node_processes 'src/(run|work)\.ts')" ]; then
	printf 'ended\n'
	tmux capture-pane -p -t "$pane" | grep . | tail -n 15
	exit 0
fi
printf 'running\n'
git log -1 --format='%h %s'
tmux display-message -p -t "$pane" '#{session_name}'
tmux display-message -p -t "$pane" '#{window_index}'
