/**
 * The seam between the Gateway and the operating system. The Gateway only
 * knows this interface: the real implementation lives in `./bun`, and the
 * tests inject the fake from `./fake`.
 */

/**
 * How the processes of an aggregated server are kept together (spec section
 * 9.1): in a sub-cgroup of their own when systemd delegated one to the
 * Gateway, in a process group otherwise.
 */
export type Isolation = 'cgroup' | 'process-group';

export interface SpawnOptions {
  command: string;
  args: readonly string[];
  /** The whole environment of the child: nothing is inherited. */
  env: Readonly<Record<string, string>>;
  cwd?: string;
  /**
   * The server the process belongs to. In cgroup mode it names the sub-cgroup
   * `srv-<name>` and carries the memory ceiling; in process-group mode it is
   * ignored, `memoryMaxBytes` included.
   */
  group?: {
    name: string;
    /** Written to `memory.max`: a server over it is killed alone. */
    memoryMaxBytes?: number;
  };
}

export interface ExitStatus {
  /** `null` when a signal ended the process. */
  code: number | null;
  signal: string | null;
}

export interface SpawnedProcess {
  readonly pid: number;
  readonly stdout: ReadableStream<Uint8Array>;
  readonly stderr: ReadableStream<Uint8Array>;
  /**
   * Writes to the child's stdin. Never rejects with a broken-pipe error: a
   * child that went away is reported by `exited`, and the write is dropped.
   */
  write(data: string | Uint8Array): Promise<void>;
  /** Resolves once the process itself has ended, whatever the pipes did. */
  readonly exited: Promise<ExitStatus>;
  /** Closes the child's stdin: the polite first step of a stop. */
  closeStdin(): void;
  /**
   * Signals every process of the server, not only the child: each pid of its
   * cgroup, or its whole process group. `SIGKILL` in cgroup mode is one
   * `cgroup.kill`.
   */
  kill(signal?: 'SIGTERM' | 'SIGKILL'): void;
  /**
   * Resolves once no process of the server is left (`populated 0` in cgroup
   * mode) and its cgroup is removed. Rejects when the processes outlive a
   * generous deadline, even after a `SIGKILL`. Calling it again returns the
   * same promise.
   */
  release(): Promise<void>;
  /**
   * What the server holds in memory (`memory.current` of its cgroup), or
   * undefined when it is not measurable: process-group mode, or a server
   * that has ended.
   */
  memoryBytes(): Promise<number | undefined>;
}

export interface RunOptions {
  command: string;
  args: readonly string[];
  /** The whole environment of the child: nothing is inherited. */
  env: Readonly<Record<string, string>>;
  cwd?: string;
}

export interface RunResult {
  /** `null` when a signal ended the process, or when it could not start. */
  code: number | null;
  /** What it wrote on stdout then on stderr, the end of it (64 KiB at most). */
  output: string;
}

export interface DownloadOptions {
  url: string;
  /** Lowercase hex SHA-256 of the file: a mismatch rejects and leaves nothing. */
  sha256: string;
  /** The file to write. Its directory exists. */
  destination: string;
}

/** The UI's HTML import, opaque to everything but the Bun platform. */
export type UiIndex = object;

export interface ServeOptions {
  port: number;
  /** Loopback unless `umcp serve --host` says otherwise. */
  hostname: string;
  fetch: (request: Request) => Response | Promise<Response>;
  /** Served on `/ui` and `/ui/*`, ahead of `fetch`, with no guard: public code. */
  ui?: UiIndex;
}

export interface HttpServer {
  readonly port: number;
  stop(): Promise<void>;
}

/** A pending timer. Cancelling one that already fired does nothing. */
export interface Timer {
  cancel(): void;
}

/** The `systemd --user` manager, as `umcp install` and `umcp uninstall` drive it. */
export interface Systemd {
  /**
   * The major version of `systemctl --version` (`255`). Undefined when there is
   * no `systemctl`, or when it does not give one.
   */
  version(): Promise<number | undefined>;
  daemonReload(): Promise<void>;
  /** Whether the unit is running now. */
  isActive(unit: string): Promise<boolean>;
  enableNow(unit: string): Promise<void>;
  restart(unit: string): Promise<void>;
  /** Stops and disables the unit. Does nothing for a unit systemd does not know. */
  disableNow(unit: string): Promise<void>;
  /** `loginctl enable-linger` for the current user. */
  enableLinger(): Promise<void>;
}

/**
 * The systemd watchdog (spec section 14.2). Outside a unit with `WatchdogSec=`
 * (dev, CI, a process group, macOS, Docker) there is none, and nothing is sent.
 */
export interface Watchdog {
  /**
   * `WatchdogSec` in milliseconds, from `$WATCHDOG_USEC`. Undefined when the
   * process is not under a watchdog. Detected once, when the platform is made.
   */
  readonly intervalMs: number | undefined;
  /**
   * Sends `WATCHDOG=1` to the manager. Rejects when the send fails (no
   * `systemd-notify`, a socket that cannot be written): the caller decides
   * what to do with a missed beat, and systemd what it costs.
   */
  notify(): Promise<void>;
}

/** The `launchd` user domain (`gui/<uid>`), as `umcp install` and `umcp uninstall` drive it on macOS. */
export interface Launchd {
  /** `launchctl bootstrap`: loads the agent from its plist and, with `RunAtLoad`, starts it. */
  bootstrap(plistPath: string): Promise<void>;
  /** `launchctl bootout`: stops and unloads the agent, and resolves once launchd no longer knows it. Does nothing for a label launchd does not know. */
  bootout(label: string): Promise<void>;
}

/** The operating systems the Gateway runs on. */
export type HostOs = 'linux' | 'darwin';

export interface ClaudeMcpHttpEntry {
  name: string;
  url: string;
  /** Written as is, a `${VAR}` included: Claude Code expands it, not a shell. */
  header: string;
}

/** The `claude` command line. */
export interface ClaudeCli {
  /** Whether `claude` is in the `PATH`. */
  available(): Promise<boolean>;
  /** Whether an MCP entry of this name exists, in any scope. */
  hasMcpEntry(name: string): Promise<boolean>;
  /** `claude mcp add --transport http --scope user`. */
  addHttpMcpEntry(entry: ClaudeMcpHttpEntry): Promise<void>;
}

export interface Platform {
  /** The system the Gateway runs on: it picks systemd or launchd for the service. */
  readonly os: HostOs;
  /** Detected once, when the platform is made. */
  readonly isolation: Isolation;
  /** Rejects with an `EADDRINUSE` error when the port is taken. */
  serve(options: ServeOptions): Promise<HttpServer>;
  spawn(options: SpawnOptions): SpawnedProcess;
  /**
   * Runs a command to its end, outside any server's cgroup: an installation,
   * an extraction. Never rejects: a command that cannot start ends with a
   * `null` code and its error as `output`.
   */
  run(options: RunOptions): Promise<RunResult>;
  /** Downloads a file and checks its SHA-256. Rejects on a network error or a mismatch. */
  download(options: DownloadOptions): Promise<void>;
  /**
   * Writes `bytes` into the `memory.max` of the Gateway's own `gateway` leaf,
   * so that a leak ends in an OOM of the Gateway alone. Does nothing in
   * process-group mode, where there is no leaf. Rejects when the write fails.
   */
  limitGatewayMemory(bytes: number): Promise<void>;
  /**
   * What the `gateway` leaf holds that the kernel cannot take back before an
   * OOM: `memory.current` minus the `inactive_file` of `memory.stat`.
   * Undefined in process-group mode, or when it cannot be read.
   */
  gatewayUsedMemoryBytes(): Promise<number | undefined>;
  /** The PSS of the Gateway's own process, or undefined where it cannot be read. */
  gatewayPssBytes(): Promise<number | undefined>;
  /**
   * `memory.current` of the cgroup that holds `pid`, the init process of a
   * container. It counts the page cache. Undefined when the process or its
   * cgroup cannot be read.
   */
  cgroupMemoryOfPid(pid: number): Promise<number | undefined>;
  /** The clock, in milliseconds. Only differences between two reads mean anything. */
  now(): number;
  /** Runs `callback` once, after `delayMs`. */
  setTimer(callback: () => void, delayMs: number): Timer;
  /**
   * The master key of the Vault: 32 bytes. Under a `systemd --user` service it
   * is the credential `universal-mcp-key`; in dev and in tests, a key file.
   * Rejects when the provider holds no usable key.
   */
  masterKey(): Promise<Uint8Array>;
  readonly systemd: Systemd;
  readonly watchdog: Watchdog;
  readonly launchd: Launchd;
  /**
   * The master key of the Keychain item `universal-mcp/universal-mcp-key`, made
   * there on first use (`Bun.secrets`). What `umcp install` reads on macOS; the
   * service reads it through `masterKey`, once the plist points it there.
   */
  keychainMasterKey(): Promise<Uint8Array>;
  /** Removes the Keychain item. Does nothing when there is none. */
  deleteKeychainMasterKey(): Promise<void>;
  readonly claude: ClaudeCli;
  /**
   * Seals the master key into `path` with `systemd-creds --user encrypt`, under
   * the credential name `universal-mcp-key`. The file is what the unit loads.
   */
  sealMasterKey(key: Uint8Array, path: string): Promise<void>;
  /** The master key sealed in `path`, by `systemd-creds --user decrypt`. */
  unsealMasterKey(path: string): Promise<Uint8Array>;
}
