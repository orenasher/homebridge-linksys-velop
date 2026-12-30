'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ConnectionHistory, within } = require('../lib/history');

const M = 60 * 1000;
const dev = (id, online, mac = '02:00:00:00:00:01') => ({
  deviceID: id, knownInterfaces: [{ macAddress: mac }], connections: online ? [{ macAddress: mac, ipAddress: '10.0.0.5' }] : [],
});
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'velop-hist-')), 'h.json');

test('history: records connected times, merges short drops, splits on gaps', () => {
  const h = new ConnectionHistory(tmp());
  let t = 1_000_000_000;
  h.update([dev('a', true), dev('b', false)], t, 10 * M);
  h.update([dev('a', true)], (t += M), 10 * M);
  h.update([dev('a', false)], (t += M), 10 * M); // a goes away
  h.update([dev('a', true)], (t += 0.5 * M), 10 * M); // back within a minute: same span
  h.update([dev('a', false)], (t += M), 10 * M);
  h.update([dev('a', false)], (t += 5 * M), 10 * M);
  h.update([dev('a', true)], (t += M), 10 * M); // a new span
  const spans = h.data.devices.a.spans;
  assert.equal(spans.length, 2);
  assert.equal(spans[0][1] - spans[0][0], 3.5 * M);
  assert.equal(spans[1][1], null);
  assert.equal(h.data.devices.b, undefined, 'never connected: nothing recorded');
  assert.deepEqual(h.data.devices.a.macs, ['02:00:00:00:00:01']);

  // Homebridge away for an hour: the time in between is not counted either way.
  h.update([dev('a', true)], (t += 60 * M), 2 * M);
  assert.equal(h.data.cover.length, 2);
  assert.equal(h.data.devices.a.spans.length, 3);
  assert.equal(h.data.devices.a.spans[1][1] - h.data.devices.a.spans[1][0], 0);
});

test('history: survives a restart, and old days are dropped', () => {
  const file = tmp();
  const h = new ConnectionHistory(file);
  const t = Date.now() - 40 * 24 * 60 * M;
  h.update([dev('a', true)], t);
  h.update([dev('a', true)], t + M);
  h.save(true, t + M);
  const again = new ConnectionHistory(file).load();
  const s = again.data.devices.a.spans[0];
  assert.equal(s[1], t + M, 'an open span ends where the plugin last saw it');
  again.update([dev('a', true)], Date.now());
  assert.equal(again.data.devices.a.spans.length, 1, 'the 40-day-old span is gone');
});

test('history: connected time within a window', () => {
  assert.equal(within([[0, 10], [20, null]], 5, 25, 30), 10);
});

test('settings screen server reads the connection history', () => {
  const { connectionHistory } = require('../homebridge-ui/server');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'velop-ui-'));
  const before = process.env.HOMEBRIDGE_STORAGE_PATH;
  process.env.HOMEBRIDGE_STORAGE_PATH = dir;
  try {
    assert.equal(connectionHistory({}).available, false);
    const now = Date.now();
    fs.writeFileSync(path.join(dir, 'linksys-velop-history.json'), JSON.stringify({
      version: 1, lastSeen: now - M, cover: [[now - 90 * M, null]],
      devices: { a: { macs: ['X'], spans: [[now - 80 * M, now - 70 * M], [now - 30 * M, null]] }, b: { macs: ['Y'], spans: [[now - 60 * M, now - 50 * M]] } },
    }));
    const all = connectionHistory({});
    assert.equal(all.summary.a.on, true);
    assert.equal(all.summary.b.on, false);
    assert.equal(all.summary.b.lastOn, now - 50 * M);
    assert.equal(all.spans, undefined);
    const one = connectionHistory({ id: 'a' });
    assert.equal(one.spans.length, 2);
    assert.equal(one.spans[1][1], null);
  } finally {
    if (before === undefined) delete process.env.HOMEBRIDGE_STORAGE_PATH; else process.env.HOMEBRIDGE_STORAGE_PATH = before;
  }
});

test('names: remembered by MAC, written back after the router loses one, and forgotten when cleared in the settings', async (t) => {
  const { NameMemory, rememberName } = require('../lib/names');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'velop-names-')), 'n.json');
  const mem = new NameMemory(file);
  const named = (name) => [{ deviceID: 'a', knownInterfaces: [{ macAddress: '02:00:00:00:00:01' }], connections: [], properties: name ? [{ name: 'userDeviceName', value: name }] : [] }];
  assert.deepEqual(mem.check(named('Phone'), 1000), []);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).names['02:00:00:00:00:01'].name, 'Phone');
  assert.deepEqual(mem.check(named(''), 2000), [], 'one reading without the name is not enough');
  const lost = mem.check(named(''), 3000);
  assert.deepEqual(lost, [{ deviceID: 'a', name: 'Phone', macs: ['02:00:00:00:00:01'] }]);
  assert.deepEqual(mem.check(named(''), 4000), [], 'at most once an hour');
  rememberName(file, ['02:00:00:00:00:01'], '');
  const fresh = new NameMemory(file);
  fresh.check(named(''), 5000);
  assert.deepEqual(fresh.check(named(''), 6000), [], 'cleared on purpose: not written back');
});
