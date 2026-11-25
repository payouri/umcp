import { homedir } from 'node:os';

/** Set by tools/test-home.sh to the temporary HOME it made. */
export const TEST_HOME_VARIABLE = 'UMCP_TEST_HOME';

export function assertTestHome(
  home: string,
  testHome: string | undefined,
): void {
  if (testHome === undefined || testHome === '' || home !== testHome) {
    throw new Error(
      `the tests run under the real HOME (${home}): a Gateway that a test starts could delete the folders of the host. Run them through tools/test-home.sh, as the test scripts do: sh tools/test-home.sh bun test <file>`,
    );
  }
}

assertTestHome(homedir(), process.env[TEST_HOME_VARIABLE]);
