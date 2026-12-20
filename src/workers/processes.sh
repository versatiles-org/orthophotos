#!/bin/sh
# Put in front of the other scripts in this folder, see `runScript()` in `ssh.ts`.

# Prints "<pid> <command>" for every Node.js process whose command matches the pattern.
node_processes() {
	for pid in $(pgrep -f "$1"); do
		command=$(ps -o args= -p "$pid") || continue
		# Not the shell or npm around it.
		case "$command" in node\ * | */node\ *) printf '%s %s\n' "$pid" "$command" ;; esac
	done
}

# Ends the script with a message for the user, and an exit code (default 1).
refuse() {
	printf '%s\n' "$1" >&2
	exit "${2:-1}"
}

# Changes to the checkout.
enter_checkout() {
	cd "$1" 2>/dev/null || refuse "no folder \"$1\""
}

# Refuses with exit code 3 (BUSY in ssh.ts) if a script of this repository is running.
require_idle() {
	busy=$(node_processes 'src/[a-z-]*\.ts' | head -n 1 | sed 's/^.*src\///')
	[ -z "$busy" ] || refuse "busy with \"$busy\"" 3
}

# Prints one setting of `config.env` in the current folder. The others stay unread, as the file also holds credentials.
setting() {
	sed -n "s/^$1=//p" config.env 2>/dev/null | tail -n 1 |
		sed -e 's/[[:space:]]#.*$//' -e 's/[[:space:]]*$//' -e "s/^[\"']//" -e "s/[\"']\$//"
}

# Logs in to the storage box of `config.env`. Prints why, if that fails or `ssh_dir` is missing there.
storage_login() {
	login_port=$(setting ssh_port)
	login_key=$(setting ssh_id)
	login_output=$(ssh -o BatchMode=yes -o ConnectTimeout=10 ${login_port:+-p "$login_port"} ${login_key:+-i "$login_key"} \
		"$(setting ssh_host)" "ls -d '$(setting ssh_dir)'" </dev/null 2>&1) && return
	printf '%s' "$login_output" | tail -n 1 | tr -d '\r'
	return 1
}
