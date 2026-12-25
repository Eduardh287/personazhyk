// What runs the hook. Windows needs Node.js as before. Elsewhere the pet's own Electron acts as
// Node (ELECTRON_RUN_AS_NODE): a system Node.js may be missing or too old for the hook, which would
// then fail without a word. /bin/sh sets the variable and stays quiet if the pet's folder is gone.
// Its script is fixed and every path reaches it as an argument, so nothing in a path is run.
const fs = require('node:fs');
const { findNode } = require('../programs');

const RUN_AS_NODE = 'ELECTRON_RUN_AS_NODE=1';
const GUARD = `[ -x "$1" ] || exit 0; ${RUN_AS_NODE} exec "$@"`;

// A node path, { command, prefix, program } for Electron as Node, or null.
function hookRuntime({ platform = process.platform, execPath = process.execPath, env = process.env, exists = fs.existsSync } = {}) {
  if (platform !== 'win32' && exists('/bin/sh') && exists(execPath)) {
    return { command: '/bin/sh', prefix: ['-c', GUARD, 'sh', execPath], program: execPath };
  }
  return findNode({ env, exists, platform });
}

module.exports = { RUN_AS_NODE, GUARD, hookRuntime };
