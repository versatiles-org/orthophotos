#!/bin/sh
# Put in front of `start.sh`, see `loadScript()` in `ssh.ts`.

# Prints the ID of the session to use: the one someone is looking at, or the last one used.
find_session() {
	tmux list-sessions -F '#{?session_attached,1,0} #{session_activity} #{session_id}' 2>/dev/null |
		sort -k 1,1nr -k 2,2nr | head -n 1 | cut -d ' ' -f 3
}

# Prints the ID of a pane of the session with a shell waiting for a command, if there is one. One that is
# in the current folder already is preferred.
find_idle_pane() {
	tmux list-panes -s -t "$1" -F '#{pane_id} #{pane_pid} #{pane_in_mode} #{cursor_y} #{pane_current_path}' | {
		found=
		while read -r pane pid mode row path; do
			# Scrolling: the keys would go to tmux.
			[ "$mode" = 0 ] || continue
			case "$(ps -o comm= -p "$pid")" in
			sh | bash | dash | zsh | ksh | fish | -sh | -bash | -dash | -zsh | -ksh | -fish | */sh | */bash | */zsh) ;;
			*) continue ;;
			esac
			# tmux calls a pane "bash" even while a build started with `bash -c` runs in it.
			[ -z "$(pgrep -P "$pid")" ] || continue
			# The prompt has to be empty, or the command would be added to what someone has typed.
			tmux capture-pane -p -t "$pane" -S "$row" -E "$row" | grep -q '[$#%] *$' || continue
			found=${found:-$pane}
			if [ "$path" = "$(pwd -P)" ]; then
				found=$pane
				break
			fi
		done
		printf '%s' "$found"
	}
}

# Runs the command in the current folder: in an idle pane, in a new window of the session, or in a new
# session "orthophotos" if there is none. Sets `pane`, which is then the visible one of its session.
run_in_tmux() {
	session=$(find_session)
	if [ -z "$session" ]; then
		pane=$(tmux new-session -d -P -F '#{pane_id}' -s orthophotos -x 200 -y 50 -c "$PWD") || return
	else
		pane=$(find_idle_pane "$session")
		[ -n "$pane" ] || pane=$(tmux new-window -P -F '#{pane_id}' -t "$session:" -c "$PWD") || return
		tmux select-window -t "$pane" && tmux select-pane -t "$pane" || return
	fi
	# Typed into a shell, so the window stays open after the command and has it in its history.
	tmux send-keys -t "$pane" -l "cd '$PWD' && $1" && tmux send-keys -t "$pane" Enter
}
