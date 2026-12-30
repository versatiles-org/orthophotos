#!/bin/sh
# Prints what a build server is doing, for `./workers.sh`. Argument: the folder of the checkout. It only reads.
#
# Output: one fact per line, fields separated by tabs.
#   now      <unix time>
#   process  <pid> <arguments of run.ts>                               a running build
#   queued   <pid>                                                     a running build that `work.ts` started
#   loop     <pid>                                                     a running `./work.sh`
#   status   <pid> <JSON of src/run/status.ts>                         a build that saves its status, running or not
#   files    <pid> <region> <task> <total> <done> <recent> <seconds>   a running build that doesn't save its status:
#            `recent` of the `done` items were finished in the last `seconds`
#   disk     <setting> <mount point> <free KiB> <size KiB>             for dir_data and dir_temp
#   tiles    <region> <items> <finished> <KiB>                         every region with local tiles
#   versatiles <commit>                                                every installed commit of install-versatiles.sh

enter_checkout "$1"
# Prints the finished items in a folder of tiles. Further arguments are conditions for find.
finished_items() {
	folder=$1
	shift
	find "$folder" -type f \( -name '*.versatiles' -o -name '*.skip' \) ! -name '.*' "$@" 2>/dev/null | wc -l | tr -d ' '
}
data=$(setting dir_data)
[ -d "$data" ] || refuse 'no dir_data in config.env'

now=$(date +%s)
printf 'now\t%s\n' "$now"

for file in "$data"/.status/*.json; do
	[ -f "$file" ] || continue
	pid=${file##*/}
	printf 'status\t%s\t%s\n' "${pid%.json}" "$(cat "$file")"
done

node_processes 'src/run\.ts' | while read -r pid command; do
	arguments=${command#*src/run.ts}
	arguments=${arguments# }
	printf 'process\t%s\t%s\n' "$pid" "$arguments"
	# Then the queue notes how the build ends, and looks for fill in its result.
	parent=$(ps -o ppid= -p "$pid" | tr -d ' ')
	case "$(ps -o args= -p "$parent" 2>/dev/null)" in *src/work.ts*) printf 'queued\t%s\n' "$pid" ;; esac

	[ -f "$data/.status/$pid.json" ] && continue

	# Started with a version that doesn't save its status: look at the files. The region is the one
	# whose tiles changed last.
	pattern=${arguments%% *}
	started=$((now - $(ps -o etimes= -p "$pid")))
	newest=0
	region=
	for items in "$data"/*/items.ndjson "$data"/*/*/items.ndjson; do
		[ -f "$items" ] || continue
		id=${items#"$data"/}
		id=${id%/items.ndjson}
		# shellcheck disable=SC2254 # the pattern is meant to match, e.g. `de/*`
		case "$id" in $pattern) ;; *) continue ;; esac
		changed=$(stat -c %Y "$data/$id/tiles" 2>/dev/null || stat -c %Y "$items")
		[ "$changed" -ge "$newest" ] && newest=$changed && region=$id
	done
	[ -n "$region" ] || continue

	dir=$data/$region
	task=fetch
	if [ -f "$dir/filelist.txt" ] && [ "$(stat -c %Y "$dir/filelist.txt")" -ge "$started" ]; then
		task=merge
		[ -f "$dir/result.versatiles" ] && [ "$(stat -c %Y "$dir/result.versatiles")" -ge "$started" ] && task=upload
	fi

	seconds=$((now - started))
	[ "$seconds" -gt 7200 ] && seconds=7200
	minutes=$((seconds / 60 + 1))
	printf 'files\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$pid" "$region" "$task" \
		"$(grep -c . "$dir/items.ndjson")" \
		"$(finished_items "$dir/tiles")" "$(finished_items "$dir/tiles" -mmin "-$minutes")" \
		"$((minutes * 60))"
done

# Takes the regions of the queue one after another, and starts more next to its own.
for pid in $(pgrep -f 'work\.sh'); do
	case "$(ps -o args= -p "$pid" 2>/dev/null)" in *bash\ *work.sh) printf 'loop\t%s\n' "$pid" ;; esac
done

for name in dir_data dir_temp; do
	folder=$(setting "$name")
	[ -d "$folder" ] || continue
	# The mount point is the last column and may contain spaces.
	df -Pk "$folder" | awk -v name="$name" 'NR == 2 {
		mount = $6
		for (i = 7; i <= NF; i++) mount = mount " " $i
		printf "disk\t%s\t%s\t%s\t%s\n", name, mount, $4, $2
	}'
done

for items in "$data"/*/items.ndjson "$data"/*/*/items.ndjson; do
	dir=${items%/items.ndjson}
	[ -d "$dir/tiles" ] || continue
	if [ -d "$dir/groups" ]; then
		# Containers of single items are only there until their group is assembled, and take several times
		# the space. Counting them would make the forecast for the whole region far too high.
		finished=$(($(cat "$dir"/groups/*.items 2>/dev/null | wc -l) + $(find "$dir/tiles" -name '*.skip' | wc -l)))
		folder=$dir/groups
	else
		finished=$(finished_items "$dir/tiles")
		folder=$dir/tiles
	fi
	printf 'tiles\t%s\t%s\t%s\t%s\n' "${dir#"$data"/}" "$(grep -c . "$items")" \
		"$finished" "$(du -sk "$folder" 2>/dev/null | cut -f 1)"
done

for binary in "$HOME"/.versatiles/*/bin/versatiles; do
	[ -x "$binary" ] || continue
	commit=${binary%/bin/versatiles}
	printf 'versatiles\t%s\n' "${commit##*/}"
done
