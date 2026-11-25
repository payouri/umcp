export {
  type BunPlatformOptions,
  createBunPlatform,
} from './bun/index.ts';
export {
  createFakePlatform,
  FAKE_MASTER_KEY,
  type FakePlatform,
  type FakePlatformOptions,
  type FakeProcessIo,
  type FakeProgram,
  type FakeStopStep,
} from './fake/index.ts';
export type {
  ClaudeCli,
  ClaudeMcpHttpEntry,
  DownloadOptions,
  ExitStatus,
  HttpServer,
  Isolation,
  Platform,
  RunOptions,
  RunResult,
  ServeOptions,
  SpawnedProcess,
  SpawnOptions,
  Systemd,
  Timer,
  UiIndex,
} from './platform.ts';
