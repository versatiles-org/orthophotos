/**
 * Configuration module that validates all required environment variables at startup.
 */

export interface Config {
	dirData: string;
	dirTemp: string;
	ssh?: SshConfig;
	/** S3 credentials of the Copernicus Data Space Ecosystem, for the satellite pipeline. */
	cdse?: CdseConfig;
	/** Login of a Geotorget account with the permission for Lantmäteriet's "Ortofoto Nedladdning", for the region `se`. */
	lantmateriet?: LoginConfig;
	/** Build servers for `./workers.sh`. */
	workers: WorkerConfig[];
}

export interface WorkerConfig {
	/** SSH address, e.g. `root@worker-1.example.org`. */
	address: string;
	/** Folder of the orthophotos checkout on the server, absolute or relative to the home folder. */
	dir: string;
}

export interface LoginConfig {
	user: string;
	password: string;
}

export interface CdseConfig {
	accessKey: string;
	secretKey: string;
}

export interface SshConfig {
	host: string;
	port?: string;
	keyFile?: string;
	dir: string;
}

function getRequiredEnv(name: string): string {
	const value = process.env[name];
	if (value === undefined || value === '') {
		throw new Error(`Required environment variable "${name}" is not set`);
	}
	return value;
}

function getOptionalEnv(name: string): string | undefined {
	return process.env[name];
}

/**
 * Parses the setting `workers`: SSH addresses separated by spaces or commas, each with an optional
 * folder of the checkout (`root@host:/path`). Without one it's `orthophotos` in the home folder.
 */
export function parseWorkers(value: string): WorkerConfig[] {
	return value
		.split(/[\s,]+/)
		.filter(Boolean)
		.map((entry) => {
			// The address and the folder end up in an ssh command, so only harmless characters may pass.
			const match = /^((?:\w[\w.-]*@)?\w[\w.-]*)(?::([\w/][\w./-]*))?$/.exec(entry);
			if (!match)
				throw new Error(`Invalid entry in "workers": ${JSON.stringify(entry)}. Use user@host or user@host:/path.`);
			return { address: match[1], dir: match[2] ?? 'orthophotos' };
		});
}

let cachedConfig: Config | undefined;

export function getConfig(): Config {
	if (cachedConfig) return cachedConfig;

	cachedConfig = {
		dirData: getRequiredEnv('dir_data'),
		dirTemp: getRequiredEnv('dir_temp'),
		workers: parseWorkers(getOptionalEnv('workers') ?? ''),
	};

	const sshHost = getOptionalEnv('ssh_host');
	if (sshHost) {
		cachedConfig.ssh = {
			host: sshHost,
			port: getOptionalEnv('ssh_port'),
			keyFile: getOptionalEnv('ssh_id'),
			dir: getOptionalEnv('ssh_dir') || '/',
		};
	}

	const cdseAccessKey = getOptionalEnv('cdse_s3_access_key');
	const cdseSecretKey = getOptionalEnv('cdse_s3_secret_key');
	if (cdseAccessKey && cdseSecretKey) {
		cachedConfig.cdse = { accessKey: cdseAccessKey, secretKey: cdseSecretKey };
	}

	const lantmaterietUser = getOptionalEnv('lantmateriet_user');
	const lantmaterietPassword = getOptionalEnv('lantmateriet_password');
	if (lantmaterietUser && lantmaterietPassword) {
		cachedConfig.lantmateriet = { user: lantmaterietUser, password: lantmaterietPassword };
	}

	return cachedConfig;
}

/** SFTP URL of a file on the remote, given by its absolute path. */
export function sftpUrl(path: string): string {
	const ssh = getConfig().ssh;
	if (!ssh) throw new Error('SSH configuration is missing');
	path = path.replace(/\/\/+/g, '/');
	if (!path.startsWith('/')) path = '/' + path;
	return `sftp://${ssh.host}:${ssh.port ?? ''}${path}`;
}
