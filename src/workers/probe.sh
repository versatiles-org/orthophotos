#!/bin/sh
# Prints what a build server is doing, for `npm run workers`. Runs there as `sh -s -- <checkout>` with this
# file as input, so it also works with checkouts older than this file. It only reads.
#
# Output: one fact per line, fields separated by tabs.
#   error    <message>
#   now      <unix time>
#   process  <pid> <arguments of run.ts>                               a running build
#   status   <pid> <JSON of src/run/status.ts>                         a build that saves its status, running or not
#   files    <pid> <region> <task> <total> <done> <recent> <seconds>   a running build that doesn't save its status:
#            `recent` of the `done` items were finished in the last `seconds`

cd "$1" 2>/dev/null || {
	printf 'error\tno folder "%s"\n' "$1"
	exit 0
}
# Only this setting is read: the file also holds credentials.
data=$(sed -n 's/^dir_data=//p' config.env 2>/dev/null | tail -n 1 |
	sed -e 's/[[:space:]]#.*$//' -e 's/[[:space:]]*$//' -e "s/^[\"']//" -e "s/[\"']\$//")
[ -d "$data" ] || {
	printf 'error\tno dir_data in config.env\n'
	exit 0
}

now=$(date +%s)
printf 'now\t%s\n' "$now"

for file in "$data"/.status/*.json; do
	[ -f "$file" ] || continue
	pid=${file##*/}
	printf 'status\t%s\t%s\n' "${pid%.json}" "$(cat "$file")"
done

for pid in $(pgrep -f 'src/run\.ts'); do
	command=$(ps -o args= -p "$pid") || continue
	# Not the shell or npm around it.
	case "$command" in node\ * | */node\ *) ;; *) continue ;; esac
	arguments=${command#*src/run.ts}
	arguments=${arguments# }
	printf 'process\t%s\t%s\n' "$pid" "$arguments"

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
		"$(find "$dir/tiles" -type f \( -name '*.versatiles' -o -name '*.skip' \) | wc -l | tr -d ' ')" \
		"$(find "$dir/tiles" -type f \( -name '*.versatiles' -o -name '*.skip' \) -mmin "-$minutes" | wc -l | tr -d ' ')" \
		"$((minutes * 60))"
done
