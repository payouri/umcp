import type { ImageRegistry } from '../src/launch/image-registry.ts';

/** A registry that is never reachable: a test that follows a tag sees it fail, offline. */
export const unreachableImages: ImageRegistry = {
  resolve: (repository, tag) =>
    Promise.reject(new Error(`no registry in tests for ${repository}:${tag}`)),
};
