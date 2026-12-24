// Adds or removes the pet's hooks in a Claude Code settings file.
//   node hook/install.js install|remove [path\to\settings.json]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EVENTS = [
  'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest',
  'Notification', 'Stop', 'StopFailure', 'Interrupt', 'SubagentStart', 'SubagentStop', 'SessionEnd',
];

// The script is loaded from inside try/catch: if it is moved or broken, node still exits 0.
// (Exit code 2 from a hook would block Claude.) The comment marks our entries.
const MARK = '/*personazhyk-hook*/';
const WRAPPER = `${MARK}try{require(process.argv[1]).run()}catch{}`;

function ourHandler(node, script) {
  return { type: 'command', command: node, args: ['-e', WRAPPER, script], timeout: 5 };
}

const isOurs = (handler) => Array.isArray(handler?.args) && handler.args.some((a) => String(a).startsWith(MARK));
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

// Returns a copy without our handlers. Only containers that we emptied are dropped.
function withoutOurs(settings) {
  const next = structuredClone(settings);
  if (next.hooks === undefined) return next;
  if (!isObject(next.hooks)) throw new Error('"hooks" is not an object');
  let removed = false;
  for (const [event, groups] of Object.entries(next.hooks)) {
    if (!Array.isArray(groups)) throw new Error(`"hooks.${event}" is not a list`);
    const kept = groups.filter((group) => {
      if (!Array.isArray(group?.hooks) || !group.hooks.some(isOurs)) return true;
      removed = true;
      group.hooks = group.hooks.filter((h) => !isOurs(h));
      return group.hooks.length > 0;
    });
    if (kept.length === 0 && groups.length > 0) delete next.hooks[event];
    else next.hooks[event] = kept;
  }
  if (removed && Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

function withOurs(settings, node, script) {
  const next = withoutOurs(settings);
  next.hooks ??= {};
  for (const event of EVENTS) {
    (next.hooks[event] ??= []).push({ hooks: [ourHandler(node, script)] });
  }
  return next;
}

// Returns { changed, backup }. Throws without touching the file if it cannot be understood.
function editSettings(file, change) {
  let target = file;
  let text = null;
  try {
    target = fs.realpathSync(file); // keep a symlinked settings file a symlink
    text = fs.readFileSync(target, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  let settings = {};
  if (text !== null && text.trim() !== '') {
    try {
      settings = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (err) {
      throw new Error(`${file} is not valid JSON, nothing was changed: ${err.message}`);
    }
  }
  if (!isObject(settings)) throw new Error(`${file} does not hold a JSON object, nothing was changed`);
  const next = change(settings);
  if (JSON.stringify(next) === JSON.stringify(settings)) return { changed: false, backup: null };

  fs.mkdirSync(path.dirname(target), { recursive: true });
  let backup = null;
  if (text !== null) {
    backup = `${target}.bak-personazhyk-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(target, backup, fs.constants.COPYFILE_EXCL);
  }
  const tmp = `${target}.personazhyk-tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, target);
  return { changed: true, backup };
}

// Read only. 'yes': every event has our hook and it points at this script and an existing node;
// 'partial': some of ours are there, but an update or a move left them incomplete; 'no': none.
function status(file, script = path.join(__dirname, 'hook.js')) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return 'no';
    throw err;
  }
  const settings = text.trim() === '' ? {} : JSON.parse(text.replace(/^\uFEFF/, ''));
  const ours = (event) => (Array.isArray(settings?.hooks?.[event]) ? settings.hooks[event] : [])
    .flatMap((group) => (Array.isArray(group?.hooks) ? group.hooks : []))
    .filter(isOurs);
  const same = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(b).toLowerCase();
  const good = (h) => same(h.args[2], script) && (!path.isAbsolute(h.command) || fs.existsSync(h.command));
  if (!EVENTS.some((event) => ours(event).length > 0)) return 'no';
  return EVENTS.every((event) => ours(event).some(good)) ? 'yes' : 'partial';
}

const install = (file, node = process.execPath, script = path.join(__dirname, 'hook.js')) =>
  editSettings(file, (settings) => withOurs(settings, node, script));
const remove = (file) => editSettings(file, withoutOurs);

function main([action, file, ...rest]) {
  // A mistyped option must never fall through to the real settings file.
  if (!['install', 'remove'].includes(action) || rest.length > 0 || file?.startsWith('-')) {
    console.error('Usage: node hook/install.js install|remove [path\\to\\settings.json]');
    return 1;
  }
  const target = path.resolve(file ?? path.join(os.homedir(), '.claude', 'settings.json'));
  try {
    const { changed, backup } = action === 'install' ? install(target) : remove(target);
    console.log(changed ? `Hooks ${action === 'install' ? 'installed in' : 'removed from'} ${target}` : `Nothing to change in ${target}`);
    if (backup) console.log(`Backup: ${backup}`);
    return 0;
  } catch (err) {
    console.error(err.message);
    return 1;
  }
}

module.exports = { EVENTS, WRAPPER, install, remove, status };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
