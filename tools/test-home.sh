#!/bin/sh
# Runs a command under a temporary HOME, deleted afterwards.
#
# Bun reads HOME once, when it starts: a preload cannot change what
# os.homedir() returns. Without this, a Gateway that a test starts with no
# XDG_DATA_HOME sweeps the packages of the Gateway installed on the host.
# tools/check-test-home.ts refuses a test run that did not go through here.
set -eu
home=$(mktemp -d "${TMPDIR:-/tmp}/umcp-test-home-XXXXXX")
trap 'rm -rf "$home"' EXIT
trap 'exit 130' INT TERM
status=0
HOME="$home" UMCP_TEST_HOME="$home" "$@" || status=$?
exit "$status"
