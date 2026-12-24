const test = require('node:test');
const assert = require('node:assert');
const { parseReport } = require('../src/lib/report');

test('a watcher line is read into an object', () => {
  const report = parseReport('{"screens":[[0,0,1920,1080,1,5]],"fg":["C:\\\\a.exe",0,0,1920,1080],"windows":[[5,1,2,300,200,0]],"display":true,"media":[["Chrome","Music"]]}');
  assert.deepStrictEqual(report.screens, [{ x: 0, y: 0, width: 1920, height: 1080, full: true, cover: 5 }]);
  assert.strictEqual(report.fg.exe, 'C:\\a.exe');
  assert.deepStrictEqual(report.windows, [{ id: 5, x: 1, y: 2, width: 300, height: 200, max: false }]);
  assert.deepStrictEqual(report.media, [{ app: 'Chrome', type: 'Music' }]);
});

test('anything else is ignored', () => {
  for (const line of ['', 'warning', '{', '{"screens":5}']) assert.strictEqual(parseReport(line), null);
});
