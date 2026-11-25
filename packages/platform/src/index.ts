export { createBunPlatform } from './bun/index.ts';
export {
  createFakePlatform,
  type FakePlatform,
  type FakeProcessIo,
  type FakeProgram,
} from './fake/index.ts';
export type {
  ExitStatus,
  HttpServer,
  Platform,
  ServeOptions,
  SpawnedProcess,
  SpawnOptions,
  UiIndex,
} from './platform.ts';
