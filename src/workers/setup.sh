#!/bin/sh
# Configures a server, for `./workers.sh setup`. Arguments: the folder of the checkout, the folders for
# `dir_data` and `dir_temp` (empty for the default), and the name of the storage box in `known_hosts`.
# `input_config` and `input_known_hosts` print what comes from the local machine, see `runScript()` in `ssh.ts`.
#
# Output: one fact per line, fields separated by tabs.
#   config  <written|kept>
#   added   <name>           a shared setting that an existing config.env lacked, one line each
#   oom     set              systemd now lets a tmux window live on if one of its processes runs out of memory
#   login   <ok|failed>      whether the server can log in to the storage box
#   key     <public key>

enter_checkout "$1"
data=${2:-$HOME/orthophotos-data}
temp=${3:-$HOME/orthophotos-temp}
umask 077

if [ -e config.env ]; then
	# Settings added locally since, such as a new login, are appended. Lines that are there stay as they are.
	input_config >config.env.shared || refuse 'could not read the shared settings'
	added=
	while IFS= read -r line; do
		name=${line%%=*}
		grep -q "^$name=" config.env && continue
		if [ -z "$added" ]; then
			# A file that doesn't end with a line break would join the first line to its last.
			[ -z "$(tail -c 1 config.env)" ] || echo >>config.env
			printf '# Added by "./workers.sh setup"\n' >>config.env
			added=1
		fi
		printf '%s\n' "$line" >>config.env || refuse 'could not add to config.env'
		printf 'added\t%s\n' "$name"
	done <config.env.shared
	rm -f config.env.shared
	printf 'config\tkept\n'
else
	mkdir -p "$data" "$temp" || refuse 'could not create the folders for dir_data and dir_temp'
	{
		printf '# Written by "./workers.sh setup"\n'
		printf 'dir_data=%s\ndir_temp=%s\nssh_id=%s\n' "$data" "$temp" "$HOME/.ssh/id_ed25519"
		input_config
	} >config.env.new && mv config.env.new config.env || refuse 'could not write config.env'
	printf 'config\twritten\n'
fi

# On Debian 13, tmux starts every window in a systemd scope, and systemd stops the whole scope once the kernel
# has ended one of its processes for lack of memory: the build, and ./work.sh with it (December 2026). With
# "continue", only that build fails, and the queue builds it again later.
oom_config=/etc/systemd/user.conf.d/orthophotos-oom.conf
if [ "$(id -u)" = 0 ] && command -v systemctl >/dev/null && [ ! -f "$oom_config" ]; then
	(umask 022 && mkdir -p "${oom_config%/*}" && printf '[Manager]\nDefaultOOMPolicy=continue\n' >"$oom_config") ||
		refuse "could not write $oom_config"
	# Without it, the setting counts from the next start of the user's systemd.
	systemctl --user daemon-reload </dev/null >/dev/null 2>&1
	printf 'oom\tset\n'
fi

[ -n "$(setting ssh_host)" ] || exit 0
mkdir -p "$HOME/.ssh"
# As the local machine knows it, so that nobody has to trust an unknown key.
[ -z "$4" ] || ssh-keygen -F "$4" >/dev/null 2>&1 || input_known_hosts >>"$HOME/.ssh/known_hosts"

key=$(setting ssh_id)
case "$key" in
'') key=$HOME/.ssh/id_ed25519 ;;
'~/'*) key=$HOME/${key#??} ;;
esac
[ -f "$key" ] || ssh-keygen -q -t ed25519 -N '' -C "$(hostname)" -f "$key" </dev/null || refuse 'could not create an SSH key'
if storage_login >/dev/null; then printf 'login\tok\n'; else printf 'login\tfailed\n'; fi
printf 'key\t%s\n' "$(ssh-keygen -y -P '' -f "$key" </dev/null)"
