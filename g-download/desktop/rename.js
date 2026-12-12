'use strict';

// The app was called G-Save until 0.4.0. A G-Save that updates itself puts
// G-Download in its own place, still named "G-Save.app". renamePlan says
// whether this copy should rename itself to "G-Download.app" (and where),
// or null. Plain Node, so it can be tested.

const path = require('node:path');

const OLD = 'G-Save.app';
const NEW = 'G-Download.app';

function renamePlan(execPath, { platform = process.platform, exists } = {}) {
  if (platform !== 'darwin') return null;
  const bundle = path.resolve(execPath, '..', '..', '..');   // …/G-Save.app/Contents/MacOS/G-Download
  if (path.basename(bundle) !== OLD) return null;
  const to = path.join(path.dirname(bundle), NEW);
  if (exists(to)) return { from: bundle, to, blocked: true }; // a G-Download.app is already there
  return { from: bundle, to, exec: path.join(to, 'Contents', 'MacOS', 'G-Download') };
}

module.exports = { renamePlan };
