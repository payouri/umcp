import { KEY_SOURCE_VARIABLE } from '@umcp/platform';
import { AGENT_LABEL } from './paths.ts';

const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * The LaunchAgent of the Gateway. A plist expands no `~` or `%h`, so the
 * paths are written in full. The key is read from the Keychain, named by the
 * environment; launchd restarts the Gateway whenever it ends (`KeepAlive`).
 */
export function renderPlist(options: {
  binary: string;
  log: string;
  port: number;
}): string {
  const { binary, log, port } = options;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(binary)}</string>
    <string>serve</string>
    <string>--port</string>
    <string>${port}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>${KEY_SOURCE_VARIABLE}</key>
    <string>keychain</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${escapeXml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(log)}</string>
</dict>
</plist>
`;
}
