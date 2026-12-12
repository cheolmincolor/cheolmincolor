'use strict';

// The app was called G-Save until 0.4.0. A G-Save that updates itself puts
// G-Download in its own place, still named "G-Save.app". On its first start
// G-Download quits, and a small shell script renames the bundle
// "G-Download.app" and opens it again. (Renaming the bundle while the app
// runs makes Electron crash, so the app must quit first.)
// Plain Node, so it can be tested.

const path = require('node:path');

const OLD = 'G-Save.app';
const NEW = 'G-Download.app';

// What to rename, or null. blocked: a G-Download.app is already there
// (never overwrite it) or an earlier rename failed.
function renamePlan(execPath, { platform = process.platform, exists, failedMark } = {}) {
  if (platform !== 'darwin') return null;
  const bundle = path.resolve(execPath, '..', '..', '..');   // …/G-Save.app/Contents/MacOS/G-Download
  if (path.basename(bundle) !== OLD) return null;
  const to = path.join(path.dirname(bundle), NEW);
  if (exists(to)) return { from: bundle, to, blocked: 'G-Download.app이 이미 있습니다' };
  if (failedMark && exists(failedMark)) return { from: bundle, to, blocked: '이전에 이름 바꾸기에 실패했습니다' };
  return { from: bundle, to };
}

// sh renameScript PID FROM TO FAILED-MARK OPENER
// Waits for the app (PID) to quit, renames FROM to TO and opens TO with
// OPENER ("open" on a Mac). If the rename fails it leaves FAILED-MARK, so
// the app does not try again, and opens FROM.
const renameScript = [
  'PID="$1"; FROM="$2"; TO="$3"; MARK="$4"; OPENER="$5"',
  'i=0; while kill -0 "$PID" 2>/dev/null && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done',
  'if [ ! -e "$TO" ] && mv "$FROM" "$TO"; then',
  '  "$OPENER" "$TO"',
  'else',
  '  : > "$MARK"',
  '  "$OPENER" "$FROM"',
  'fi',
  '',
].join('\n');

module.exports = { renamePlan, renameScript };
