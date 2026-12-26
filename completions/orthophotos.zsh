# Tab completion of ./run.sh and ./workers.sh for zsh. Load it at the end of ~/.zshrc:
#
#   source /path/to/orthophotos/completions/orthophotos.zsh

(( $+functions[compdef] )) || { autoload -Uz compinit && compinit }

# Suggests the lines that src/complete.ts prints for the last argument, `regions` or `workers`. The
# arguments before it are options for compadd, added by _arguments. Uses `checkout` of the caller.
_orthophotos_values() {
	local -a values used
	values=(${(f)"$(cd -q $checkout && node --env-file-if-exists=config.env --import tsx/esm src/complete.ts ${@[-1]} 2>/dev/null)"})
	# Without the words that are already on the command line, except the one being completed
	used=($words)
	used[CURRENT]=()
	values=(${values:|used})
	compadd "${@[1,-2]}" -a values
}

_orthophotos() {
	local checkout=${${~${(Q)words[1]}}:A:h} script=${words[1]:t}
	local curcontext=$curcontext state line
	typeset -A opt_args

	# Other projects have a run.sh, too.
	if [[ ! -f $checkout/src/complete.ts ]]; then
		_default
		return
	fi

	if [[ $script == run.sh ]]; then
		_arguments '(- *)--help[show the usage]' '1:region:_orthophotos_values regions' \
			'2:tasks:((1\:fetch 2\:"merge and upload" 3\:"delete the local files" 1-2\:"fetch, merge and upload" all\:"fetch, merge, upload and delete"))'
		return
	fi

	_arguments -C '(- *)--help[show the usage]' \
		'1:command:((update\:"update idle workers" run\:"start a build on an idle worker" queue\:"show or edit the queue that all workers share" work\:"let an idle worker build the queue" check\:"look for missing tools and settings" setup\:"configure a new worker"))' \
		'*::argument:->arguments'
	[[ $state == arguments ]] || return
	case $words[1] in
		work) _arguments '1:worker:_orthophotos_values workers' ;;
		queue)
			_arguments '--on[only this worker may build them]:worker:_orthophotos_values workers' \
				'--first[before the others]' \
				'1:action:((add\:"add regions" remove\:"remove regions" retry\:"build failed or crashed regions again"))' \
				'*:region:_orthophotos_values regions'
			;;
		update | check) _arguments '*:worker:_orthophotos_values workers' ;;
		setup)
			_arguments '--data[folder for dir_data on the worker]:folder' '--temp[folder for dir_temp on the worker]:folder' \
				'1:worker:_orthophotos_values workers'
			;;
		run)
			_arguments '--force[start even if another worker cannot be reached]' \
				'1:worker:_orthophotos_values workers' '2:region:_orthophotos_values regions' \
				'3:tasks:((1\:fetch 2\:"merge and upload" 1-2\:"fetch, merge and upload" all\:"fetch, merge, upload and delete"))'
			;;
	esac
}

compdef _orthophotos run.sh workers.sh
