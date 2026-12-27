// The plugin the owner uploads to their Claude account, so that cloud sessions report to the pet:
// a zip with the hooks, the sender and the channel's secret name.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { EVENTS, AGENT_EVENTS } = require('../cloud-send');

const COMMAND = '[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0; node "${CLAUDE_PLUGIN_ROOT}/hooks/send.js" || exit 0';

function pluginFiles(channel) {
  const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
  const hooks = [{ type: 'command', command: COMMAND, timeout: 9 }];
  // After a tool only the answered question matters; any tool may have been asked about.
  const handler = () => [{ hooks }];
  return {
    '.claude-plugin/plugin.json': json({
      name: 'zhuchok-hmara', version: '1.2.0',
      description: 'Tells the desktop pet (Personazhyk) that a cloud session works or has finished.',
    }),
    'hooks/hooks.json': json({ hooks: Object.fromEntries([...EVENTS, 'PostToolUseFailure', ...AGENT_EVENTS].map((event) => [event, handler(event)])) }),
    'hooks/send.js': fs.readFileSync(path.join(__dirname, '..', 'cloud-send.js'), 'utf8'),
    'channel.json': json({ channel }),
  };
}

// A zip without compression: a few small files need no library.
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const file = Buffer.from(name);
    const head = Buffer.alloc(26); // version .. extra length, the same in both records
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x800, 2); // names are UTF-8
    head.writeUInt32LE(0x00210000, 6); // 1980-01-01, so that the same plugin is the same file
    head.writeUInt32LE(zlib.crc32(data), 10);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(file.length, 22);
    locals.push(Buffer.from('PK\x03\x04'), head, file, data);
    const tail = Buffer.alloc(14); // comment length .. offset of the local record
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x00'), head, tail, file);
    offset += 4 + head.length + file.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06');
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const pluginZip = (channel) => zip(pluginFiles(channel));

// For an installing agent: the plugin as a folder (plugin/) and as a zip, both holding the secret.
function writePlugin(folder, channel) {
  if (!path.isAbsolute(folder)) throw new Error('the folder must be an absolute path');
  const write = (name, data) => {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, data, { mode: 0o600 });
  };
  for (const [name, text] of Object.entries(pluginFiles(channel))) write(path.join('plugin', name), text);
  write('zhuchok-hmara.zip', pluginZip(channel)); // last: once it is there, everything is
}

module.exports = { pluginFiles, pluginZip, writePlugin };
