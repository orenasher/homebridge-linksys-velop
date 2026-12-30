'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { LinksysVelopPlatform } = require('../lib/platform');
const { makeApi, makeLog, Service, Characteristic } = require('./fake-homebridge');
const { MockRouter, MAC, NIGHT, OPEN, BLOCKED, day } = require('./mock-router');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await sleep(10); }
}

async function boot(t, config = {}, opts = {}) {
  const router = opts.router || new MockRouter('secret');
  const port = opts.port || await router.listen();
  const dir = opts.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'velop-'));
  const api = makeApi(dir);
  const log = makeLog();
  const platform = new LinksysVelopPlatform(log, { platform: 'LinksysVelop', host: `127.0.0.1:${port}`, password: 'secret', ...config }, api);
  for (const a of opts.cached || []) { platform.configureAccessory(a); api.registered.push(a); }
  api.emit('didFinishLaunching');
  t.after(async () => { platform.stop(); if (!opts.router) await router.close(); });
  if (!opts.noWait) await until(() => platform.firstPollDone);
  const acc = (name) => api.registered.find((a) => a.displayName === name);
  const sw = (name, subtype) => acc(name).getServiceById(Service.Switch, subtype).getCharacteristic(Characteristic.On);
  const sets = () => router.calls.filter((c) => c.action === 'parentalcontrol/SetParentalControlSettings');
  return { router, port, dir, api, log, platform, acc, sw, sets };
}

const LIVING = 'PlayStation סלון';
const BASEMENT = 'PlayStation מרתף';

test('discovers every device under parental controls and reads its state', async (t) => {
  const { api, sw, acc, log } = await boot(t);
  assert.deepEqual(api.registered.map((a) => a.displayName).sort(), [LIVING, BASEMENT, 'PS5 BB0001', 'PS5 CC0001', 'smart plug'].sort());
  assert.equal(await sw(LIVING, 'pause').get(), false);
  assert.equal(await sw(LIVING, 'schedule').get(), true);
  assert.equal(await sw('PS5 CC0001', 'pause').get(), true);
  assert.equal(await sw('PS5 CC0001', 'schedule').get(), false);
  assert.equal(await sw('smart plug', 'pause').get(), false);
  assert.equal(await sw('smart plug', 'schedule').get(), false);
  const occ = (n) => acc(n).getServiceById(Service.OccupancySensor, 'presence').getCharacteristic(Characteristic.OccupancyDetected).get();
  assert.equal(await occ(LIVING), 1);
  assert.equal(await occ('PS5 CC0001'), 0);
  assert.equal(acc(LIVING).getServiceById(Service.Switch, 'pause').getCharacteristic(Characteristic.ConfiguredName).value, `${LIVING} Pause`);
  assert.ok(!log.text().includes('secret'));
});

test('pause and resume restores the schedule and leaves other devices alone', async (t) => {
  const { router, sw, sets, dir } = await boot(t);
  const others = () => JSON.stringify(router.state.parental.rules.slice(1));
  const before = others();

  await sw(LIVING, 'pause').set(true);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(BLOCKED));
  assert.equal(others(), before);
  assert.equal(sets().length, 1);
  await until(() => router.props('id-a').blockAllManually === 'true');
  assert.equal(await sw(LIVING, 'schedule').get(), true, 'schedule switch keeps its state while paused');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'linksys-velop.json'), 'utf8'));
  assert.deepEqual(saved.devices[MAC.consoleA].schedule, day(NIGHT));

  await sw(LIVING, 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(NIGHT));
  assert.equal(others(), before);
  await until(() => !('blockAllManually' in router.props('id-a')));
  assert.equal(router.props('id-a').showInPCList, 'true');
});

test('schedule switch turns the schedule off and back on', async (t) => {
  const { router, sw } = await boot(t);
  await sw(LIVING, 'schedule').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(OPEN));
  assert.equal(await sw(LIVING, 'pause').get(), false);
  await sw(LIVING, 'schedule').set(true);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(NIGHT));
});

test('schedule switch while paused does not lift the pause', async (t) => {
  const { router, sw, sets } = await boot(t);
  // PS5 CC0001 is paused and its schedule is unknown.
  await sw('PS5 CC0001', 'schedule').set(true);
  assert.deepEqual(router.rule(MAC.consoleC).wanSchedule, day(BLOCKED));
  assert.equal(sets().length, 0, 'nothing written');
  await sw('PS5 CC0001', 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleC).wanSchedule, day(NIGHT), 'default 22:00-06:00 schedule applied');
  // ...and with the schedule switch off, resuming opens the device completely.
  await sw('PS5 BB0001', 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleBWifi).wanSchedule, day(OPEN));
});

test('a scene flipping several switches writes to the router once', async (t) => {
  const { router, sw, sets } = await boot(t);
  await Promise.all([sw(LIVING, 'pause').set(true), sw(BASEMENT, 'pause').set(true), sw('smart plug', 'pause').set(true)]);
  assert.equal(sets().length, 1);
  for (const mac of [MAC.consoleA, MAC.consoleBLan, MAC.plug]) assert.deepEqual(router.rule(mac).wanSchedule, day(BLOCKED));
  await Promise.all([sw(LIVING, 'pause').set(false), sw(BASEMENT, 'pause').set(false), sw('smart plug', 'pause').set(false)]);
  assert.equal(sets().length, 2);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(NIGHT));
  assert.deepEqual(router.rule(MAC.plug).wanSchedule, day(OPEN));
});

test('changes made in the Linksys app are picked up and survive a pause', async (t) => {
  const { router, sw, platform } = await boot(t);
  const custom = day('0'.repeat(14) + '1'.repeat(28) + '0'.repeat(6)); // 21:00-07:00
  router.rule(MAC.consoleA).wanSchedule = custom;
  await platform.poll();
  await sw(LIVING, 'pause').set(true);
  await sw(LIVING, 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, custom);

  // Changed in the app after our last poll, right before a pause from HomeKit.
  const later = day('0'.repeat(16) + '1'.repeat(32));
  router.rule(MAC.consoleA).wanSchedule = later;
  await sw(LIVING, 'pause').set(true);
  await sw(LIVING, 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, later);

  // Paused in the app.
  await until(() => !platform.writing);
  router.rule(MAC.consoleA).wanSchedule = day(BLOCKED);
  await platform.poll();
  assert.equal(await sw(LIVING, 'pause').get(), true);
  assert.equal(await sw(LIVING, 'schedule').get(), true);
});

test('two addresses of one console can be combined into one switch', async (t) => {
  const { router, api, sw } = await boot(t, { devices: [{ name: 'Basement PS5', macs: [MAC.consoleBLan.toLowerCase(), MAC.consoleBWifi] }] });
  assert.equal(api.registered.length, 4);
  assert.equal(await sw('Basement PS5', 'pause').get(), false, 'only one of the two addresses is blocked');
  await sw('Basement PS5', 'pause').set(true);
  assert.deepEqual(router.rule(MAC.consoleBLan).wanSchedule, day(BLOCKED));
  assert.deepEqual(router.rule(MAC.consoleBWifi).wanSchedule, day(BLOCKED));
  await sw('Basement PS5', 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleBLan).wanSchedule, day(NIGHT));
  assert.deepEqual(router.rule(MAC.consoleBWifi).wanSchedule, day(NIGHT));
  assert.equal(router.state.parental.rules.length, 5);
});

test('a device with no rule yet, options per device, hidden devices and custom labels', async (t) => {
  const { router, api, acc, sw } = await boot(t, {
    exclude: [MAC.plug],
    labels: { pause: 'השהיה', schedule: '' },
    presenceSensorType: 'contact',
    devices: [{ name: 'Phone', macs: [MAC.phone], scheduleSwitch: false, pauseStart: '20:00', pauseEnd: '07:30' },
      { name: 'Broken', macs: ['zz'] }],
  });
  assert.equal(api.registered.length, 5);
  assert.ok(!acc('smart plug'));
  assert.ok(!acc('Phone').getServiceById(Service.Switch, 'schedule'));
  assert.equal(acc('Phone').getServiceById(Service.Switch, 'pause').displayName, 'Phone השהיה');
  assert.equal(acc(LIVING).getServiceById(Service.Switch, 'schedule').displayName, `${LIVING} Schedule`);
  const contact = acc('Phone').getServiceById(Service.ContactSensor, 'presence').getCharacteristic(Characteristic.ContactSensorState);
  assert.equal(await contact.get(), 0);
  await sw('Phone', 'pause').set(true);
  assert.equal(router.state.parental.rules.length, 6);
  assert.deepEqual(router.rule(MAC.phone).wanSchedule, day(BLOCKED));
  await until(() => router.props('id-e').showInPCList === 'true');
});

test('"on = internet allowed" mode inverts the pause switch', async (t) => {
  const { router, sw } = await boot(t, { pauseSwitchMode: 'internet' });
  assert.equal(await sw(LIVING, 'pause').get(), true);
  assert.equal(await sw('PS5 CC0001', 'pause').get(), false);
  await sw(LIVING, 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(BLOCKED));
  assert.equal(await sw(LIVING, 'pause').get(), false);
});

test('errors reach HomeKit and nothing is written when the router is down', async (t) => {
  const { router, sw, log, platform } = await boot(t);
  router.down = true;
  platform.client.timeout = 500;
  await assert.rejects(() => sw(LIVING, 'pause').set(true), /HAP status/);
  router.down = false;
  await platform.poll();
  assert.equal(await sw(LIVING, 'pause').get(), false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(NIGHT));
  assert.ok(log.text().includes('Change failed'));
});

test('a slow router does not make HomeKit time out', async (t) => {
  const { router, sw, platform } = await boot(t);
  platform.setWaitMs = 150;
  router.delay = 700;
  const started = Date.now();
  await sw(LIVING, 'pause').set(true);
  assert.ok(Date.now() - started < 650, 'HomeKit was answered before the router finished');
  await until(() => router.rule(MAC.consoleA).wanSchedule.sunday === BLOCKED);
  await until(() => !platform.writing);
  assert.equal(await sw(LIVING, 'pause').get(), true);
});

test('wrong password: clear message, no credentials in the log, switches report an error', async (t) => {
  const router = new MockRouter('other');
  const port = await router.listen();
  t.after(() => router.close());
  const { log, api, platform } = await boot(t, { password: 'Sup3r@Secret' }, { router, port, noWait: true });
  await until(() => platform.reachable === false);
  const text = log.text();
  assert.match(text, /rejected the password/);
  assert.ok(!text.includes('Sup3r') && !text.includes(Buffer.from('admin:Sup3r@Secret').toString('base64')));
  assert.equal(api.registered.length, 0);
});

test('restart: accessories are reused, work before the router answers, and stale ones go away', async (t) => {
  const first = await boot(t, { rebootSwitch: true });
  assert.equal(first.api.registered.length, 6);
  await first.sw(LIVING, 'pause').set(true);
  first.platform.stop();

  const router = first.router;
  router.down = true;
  const second = await boot(t, { exclude: [MAC.plug] }, { router, port: first.port, dir: first.dir, cached: first.api.registered, noWait: true });
  // Router still unreachable: the switch exists already and reports the failure instead of ignoring the tap.
  second.platform.client.timeout = 300;
  await assert.rejects(() => second.sw(LIVING, 'pause').set(false), /HAP status/);
  router.down = false;
  await second.platform.poll();
  assert.deepEqual(second.api.registered.map((a) => a.displayName).sort(), [LIVING, BASEMENT, 'PS5 BB0001', 'PS5 CC0001'].sort());
  assert.equal(await second.sw(LIVING, 'pause').get(), true);
  assert.equal(await second.sw(LIVING, 'schedule').get(), true, 'remembered across the restart');
  await second.sw(LIVING, 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(NIGHT), 'schedule restored from the saved file');
});

test('restart switch reboots the router and turns itself off', async (t) => {
  const { router, acc } = await boot(t, { rebootSwitch: true });
  const on = acc('Restart Router').getServiceById(Service.Switch, 'restart').getCharacteristic(Characteristic.On);
  await on.set(true);
  assert.equal(router.rebooted, 1);
  await on.set(false);
  assert.equal(router.rebooted, 1);
  assert.equal(await on.get(), false);
});

test('parental controls switched off on the router', async (t) => {
  const router = new MockRouter('secret');
  router.state.parental.isParentalControlEnabled = false;
  const port = await router.listen();
  t.after(() => router.close());
  const { sw, log } = await boot(t, {}, { router, port });
  assert.equal(await sw('PS5 CC0001', 'pause').get(), false, 'nothing is actually blocked');
  await sw(LIVING, 'pause').set(true);
  assert.equal(router.state.parental.isParentalControlEnabled, true);
  assert.match(log.text(), /switched them on/);
});

test('not configured: stays quiet', () => {
  const api = makeApi(os.tmpdir());
  const log = makeLog();
  const p = new LinksysVelopPlatform(log, { platform: 'LinksysVelop' }, api);
  api.emit('didFinishLaunching');
  assert.equal(p.disabled, true);
  assert.match(log.text(), /Not configured/);
});

// ---------------------------------------------------------------- several schedules per device

const { nightlyWeek, windowWeek, combineWeeks } = require('../lib/schedule');

const TWO = [
  { id: 'night', name: 'Night', start: '22:00', end: '06:00' },
  { id: 'homework', name: 'Homework', start: '16:00', end: '18:00', days: ['sunday', 'monday'] },
];
const HOMEWORK = windowWeek('16:00', '18:00', ['sunday', 'monday']);
const BOTH = combineWeeks([nightlyWeek('22:00', '06:00'), HOMEWORK]);

test('several schedules: one switch each, combined into the router rule', async (t) => {
  const { router, acc, sw, platform } = await boot(t, { devices: [{ name: 'Console', macs: [MAC.consoleA], schedules: TWO }] });
  assert.ok(!acc('Console').getServiceById(Service.Switch, 'schedule'), 'the single Schedule switch is replaced');
  assert.equal(acc('Console').getServiceById(Service.Switch, 'schedule:homework').displayName, 'Console Homework');
  assert.equal(await sw('Console', 'schedule:night').get(), true);
  assert.equal(await sw('Console', 'schedule:homework').get(), true);

  // The router only had the night schedule: the plugin adds the new one by itself.
  await until(() => router.rule(MAC.consoleA).wanSchedule.sunday === BOTH.sunday);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, BOTH);
  assert.notEqual(BOTH.sunday, BOTH.tuesday);
  await until(() => !platform.writing);

  await sw('Console', 'schedule:homework').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(NIGHT));
  await sw('Console', 'schedule:night').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(OPEN));
  await sw('Console', 'schedule:homework').set(true);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, HOMEWORK);

  await sw('Console', 'pause').set(true);
  await sw('Console', 'schedule:night').set(true);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(BLOCKED), 'still paused');
  await sw('Console', 'pause').set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, BOTH);
  // Other devices were never touched.
  assert.deepEqual(router.rule(MAC.consoleBLan).wanSchedule, day(NIGHT));
  assert.deepEqual(router.rule(MAC.consoleC).wanSchedule, day(BLOCKED));
});

test('several schedules: a change made elsewhere is put back, a pause made elsewhere is respected', async (t) => {
  const { router, sw, platform, sets } = await boot(t, { devices: [{ name: 'Console', macs: [MAC.consoleA], schedules: TWO }] });
  await until(() => router.rule(MAC.consoleA).wanSchedule.sunday === BOTH.sunday);
  await until(() => !platform.writing);

  router.rule(MAC.consoleA).wanSchedule = day(OPEN);
  await platform.poll();
  await until(() => router.rule(MAC.consoleA).wanSchedule.sunday === BOTH.sunday);
  await until(() => !platform.writing);

  router.rule(MAC.consoleA).wanSchedule = day(BLOCKED);
  const writes = sets().length;
  await platform.poll();
  await sleep(400);
  assert.equal(await sw('Console', 'pause').get(), true);
  assert.equal(sets().length, writes, 'a pause is not overwritten');
});

test('several schedules: the plugin gives up instead of writing forever', async (t) => {
  const router = new MockRouter('secret');
  const port = await router.listen();
  t.after(() => router.close());
  const realRun = router.run.bind(router);
  router.run = (action, request) => (action.endsWith('SetParentalControlSettings') ? { result: 'OK', output: {} } : realRun(action, request));
  const { platform, sets, log } = await boot(t, { devices: [{ name: 'Console', macs: [MAC.consoleA], schedules: TWO }] }, { router, port });
  for (let i = 0; i < 6; i++) { await until(() => !platform.writing); await sleep(300); await platform.poll(); }
  await until(() => !platform.writing);
  await sleep(300);
  assert.ok(sets().length <= 2, `wrote ${sets().length} times`);
  assert.match(log.text(), /keeps a different schedule/);
});

test('several schedules without switches always apply; bad rows are skipped', async (t) => {
  const { router, acc, log } = await boot(t, {
    devices: [{ name: 'Console', macs: [MAC.consoleA], scheduleSwitch: false,
      schedules: [{ name: 'Homework', start: '16:00', end: '18:00', days: ['sunday', 'monday'] }, { name: 'Broken', start: '25:00', end: '26:00' }, {}] }],
  });
  await until(() => router.rule(MAC.consoleA).wanSchedule.sunday === HOMEWORK.sunday);
  assert.equal(acc('Console').services.filter((s) => s.subtype && s.subtype.startsWith('schedule')).length, 0);
  assert.match(log.text(), /schedule "Broken" ignored/);
});

test('removing a schedule in the settings removes its switch', async (t) => {
  const first = await boot(t, { devices: [{ name: 'Console', macs: [MAC.consoleA], schedules: TWO }] });
  await until(() => first.router.rule(MAC.consoleA).wanSchedule.sunday === BOTH.sunday);
  await until(() => !first.platform.writing);
  first.platform.stop();
  const second = await boot(t, { devices: [{ name: 'Console', macs: [MAC.consoleA], schedules: [TWO[0]] }] },
    { router: first.router, port: first.port, dir: first.dir, cached: first.api.registered });
  assert.ok(!second.acc('Console').getServiceById(Service.Switch, 'schedule:homework'));
  assert.ok(second.acc('Console').getServiceById(Service.Switch, 'schedule:night'));
  await until(() => first.router.rule(MAC.consoleA).wanSchedule.sunday === NIGHT);
});

test('names: changed in the settings are applied, changed in the Home app are kept', async (t) => {
  const cfg = (name, pause) => ({ labels: { pause }, devices: [{ name, macs: [MAC.consoleA] }] });
  const first = await boot(t, cfg('Console', 'Pause'));
  const configured = (ctx) => ctx.acc(ctx.api.registered.find((a) => a.context.id === MAC.consoleA).displayName)
    .getServiceById(Service.Switch, 'pause').getCharacteristic(Characteristic.ConfiguredName);
  assert.equal(configured(first).value, 'Console Pause');
  configured(first).updateValue('My own name'); // renamed in the Home app
  first.platform.stop();

  const same = await boot(t, cfg('Console', 'Pause'), { router: first.router, port: first.port, dir: first.dir, cached: first.api.registered });
  assert.equal(configured(same).value, 'My own name');
  same.platform.stop();

  const renamed = await boot(t, cfg('טלוויזיה', 'השהיה'), { router: first.router, port: first.port, dir: first.dir, cached: same.api.registered });
  assert.equal(configured(renamed).value, 'טלוויזיה השהיה');
  assert.equal(renamed.api.registered.find((a) => a.context.id === MAC.consoleA).displayName, 'טלוויזיה');
});

test('blank rows left by the settings form are ignored without a warning', async (t) => {
  const { api, log } = await boot(t, { devices: [{ pauseSwitch: true, macs: [''] }, {}], exclude: [''] });
  assert.equal(api.registered.length, 5);
  assert.ok(!log.text().includes('no valid MAC'));
});

// ---------------------------------------------------------------- one tile for everything

const GROUP = 'Linksys Velop';
const subs = (accessory) => accessory.services.map((s) => s.subtype).filter(Boolean);

test('one tile: every switch and sensor lives in a single accessory', async (t) => {
  const { router, api, acc, sw } = await boot(t, { grouping: 'single', rebootSwitch: true });
  assert.deepEqual(api.registered.map((a) => a.displayName).sort(), [GROUP, 'Restart Router']);
  const group = acc(GROUP);
  assert.equal(subs(group).length, 15, '5 devices x (pause, schedule, connected)');
  assert.equal(group.getServiceById(Service.Switch, `${MAC.consoleA}|pause`).displayName, `${LIVING} Pause`);
  assert.equal(group.getServiceById(Service.Switch, `${MAC.consoleA}|pause`).getCharacteristic(Characteristic.ConfiguredName).value, `${LIVING} Pause`);
  assert.equal(await sw(GROUP, `${MAC.consoleA}|pause`).get(), false);
  assert.equal(await sw(GROUP, `${MAC.consoleA}|schedule`).get(), true);
  assert.equal(await sw(GROUP, `${MAC.consoleC}|pause`).get(), true);
  const occ = (mac) => group.getServiceById(Service.OccupancySensor, `${mac}|presence`).getCharacteristic(Characteristic.OccupancyDetected).get();
  assert.equal(await occ(MAC.consoleA), 1);
  assert.equal(await occ(MAC.consoleC), 0);

  await sw(GROUP, `${MAC.consoleA}|pause`).set(true);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(BLOCKED));
  assert.deepEqual(router.rule(MAC.consoleBLan).wanSchedule, day(NIGHT));
  assert.equal(await sw(GROUP, `${MAC.consoleA}|pause`).get(), true);
  assert.equal(await sw(GROUP, `${MAC.consoleBLan}|pause`).get(), false);
  await sw(GROUP, `${MAC.consoleA}|pause`).set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(NIGHT));
});

test('one tile: several schedules and per-device choices still apply', async (t) => {
  const { router, acc, sw, platform } = await boot(t, {
    grouping: 'single', groupName: 'בקרת הורים', presenceSensors: false,
    devices: [{ name: 'Console', macs: [MAC.consoleA], schedules: TWO }, { name: 'Phone', macs: [MAC.phone], scheduleSwitch: false, presenceSensor: true }],
  });
  const group = acc('בקרת הורים');
  assert.deepEqual(subs(group).filter((x) => x.startsWith(MAC.consoleA)).sort(),
    [`${MAC.consoleA}|pause`, `${MAC.consoleA}|schedule:homework`, `${MAC.consoleA}|schedule:night`]);
  assert.deepEqual(subs(group).filter((x) => x.startsWith(MAC.phone)).sort(), [`${MAC.phone}|pause`, `${MAC.phone}|presence`]);
  await until(() => router.rule(MAC.consoleA).wanSchedule.sunday === BOTH.sunday);
  await until(() => !platform.writing);
  await sw('בקרת הורים', `${MAC.consoleA}|schedule:homework`).set(false);
  assert.deepEqual(router.rule(MAC.consoleA).wanSchedule, day(NIGHT));
});

test('one tile: switching layouts replaces the tiles and keeps the names', async (t) => {
  const first = await boot(t, { devices: [{ name: 'My console', macs: [MAC.consoleA] }] });
  assert.equal(first.api.registered.length, 5);
  first.platform.stop();

  first.router.down = true; // names must survive even before the router answers
  const single = await boot(t, { grouping: 'single', devices: [{ name: 'My console', macs: [MAC.consoleA] }] },
    { router: first.router, port: first.port, dir: first.dir, cached: first.api.registered, noWait: true });
  single.platform.client.timeout = 300;
  const group = single.acc(GROUP);
  assert.ok(group, 'the shared accessory exists straight away');
  assert.equal(group.getServiceById(Service.Switch, `${MAC.consoleBLan}|pause`).displayName, `${BASEMENT} Pause`);
  await assert.rejects(() => single.sw(GROUP, `${MAC.consoleA}|pause`).set(true), /HAP status/);
  first.router.down = false;
  await single.platform.poll();
  assert.deepEqual(single.api.registered.map((a) => a.displayName), [GROUP], 'the per-device tiles are gone');
  assert.equal(subs(group).length, 15);
  assert.equal(group.getServiceById(Service.Switch, `${MAC.consoleA}|pause`).displayName, 'My console Pause');
  single.platform.stop();

  // restart in the same layout with one device hidden: its switches are removed
  const again = await boot(t, { grouping: 'single', exclude: [MAC.plug], devices: [{ name: 'My console', macs: [MAC.consoleA] }] },
    { router: first.router, port: first.port, dir: first.dir, cached: single.api.registered });
  assert.equal(again.api.registered.length, 1);
  assert.equal(subs(again.acc(GROUP)).length, 12);
  assert.ok(!subs(again.acc(GROUP)).some((x) => x.startsWith(MAC.plug)));
  again.platform.stop();

  // and back to one tile per device
  const back = await boot(t, { devices: [{ name: 'My console', macs: [MAC.consoleA] }] },
    { router: first.router, port: first.port, dir: first.dir, cached: again.api.registered });
  assert.deepEqual(back.api.registered.map((a) => a.displayName).sort(), ['My console', BASEMENT, 'PS5 BB0001', 'PS5 CC0001', 'smart plug'].sort());
});

test('one tile: stops adding switches at the HomeKit limit instead of breaking the accessory', async (t) => {
  const devices = [];
  for (let i = 0; i < 40; i++) devices.push({ name: `Device ${i}`, macs: [`02:00:00:77:00:${i.toString(16).padStart(2, '0')}`] });
  const { acc, log } = await boot(t, { grouping: 'single', autoDiscover: false, devices });
  assert.ok(acc(GROUP).services.length <= 99);
  assert.match(log.text(), /Too many switches for a single tile/);
});

test('internet sensor: opens when the internet goes down, closes when it is back, and keeps a log', async (t) => {
  const net = require('net');
  let server = net.createServer((s) => s.destroy());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  t.after(() => server.close());
  const { acc, dir, log, router } = await boot(t, {
    internetSensor: true, internetInterval: 1, internetTargets: [`127.0.0.1:${port}`], internetRestartMinutes: 0.03,
  });
  const state = () => acc('Internet').getServiceById(Service.ContactSensor, 'internet').getCharacteristic(Characteristic.ContactSensorState).value;
  const outages = () => JSON.parse(fs.readFileSync(path.join(dir, 'linksys-velop.json'), 'utf8')).outages || [];
  await until(() => log.text().includes('the internet is up'), 5000);
  assert.equal(state(), 0, 'closed while the internet works');

  router.state.wanStatus = 'Disconnected';
  await new Promise((r) => server.close(r));
  await until(() => state() === 1, 8000);
  assert.equal(outages().length, 1);
  assert.equal(outages()[0].end, null);
  assert.equal(outages()[0].reason, 'wan');
  await until(() => router.rebooted === 1, 5000); // restarted once after the set time
  await sleep(2500);
  assert.equal(router.rebooted, 1, 'only once per outage');

  server = net.createServer((s) => s.destroy());
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  await until(() => state() === 0, 5000);
  await until(() => outages()[0].end, 2000);
  assert.ok(outages()[0].end >= outages()[0].start);
  assert.ok(log.text().includes('The internet is back after'));
});

test('internet sensor is removed when it is switched off', async (t) => {
  const { api } = await boot(t, { internetSensor: true, internetInterval: 600, internetTargets: ['127.0.0.1:1'] });
  const sensor = api.registered.find((a) => a.displayName === 'Internet');
  assert.ok(sensor);
  const again = await boot(t, {}, { cached: [sensor] });
  assert.equal(again.api.registered.some((a) => a.displayName === 'Internet'), false);
});

test('speed test: the switch runs the router speed test and the sensors show Mbit/s', async (t) => {
  const { acc, log, router, platform } = await boot(t, { speedTest: true, speedTestHours: 0 });
  platform.speedPollMs = 20;
  const accessory = acc('Speed Test');
  const run = accessory.getServiceById(Service.Switch, 'speedtest-run').getCharacteristic(Characteristic.On);
  const down = accessory.getServiceById(Service.LightSensor, 'download').getCharacteristic(Characteristic.CurrentAmbientLightLevel);
  const up = accessory.getServiceById(Service.LightSensor, 'upload').getCharacteristic(Characteristic.CurrentAmbientLightLevel);
  assert.equal(down.value, 0.0001, 'nothing measured yet');
  await run.set(true);
  assert.equal(run.value, true, 'on while the test runs');
  await until(() => log.text().includes('Speed test: 812.3 Mbps download, 95.4 Mbps upload, 9 ms latency'), 3000);
  assert.equal(down.value, 812.3);
  assert.equal(up.value, 95.4);
  assert.equal(run.value, false, 'off when done');
  assert.equal(router.speed.length, 1);
});

test('speed test: shows the last result at start, and copes with a router without a speed test', async (t) => {
  const r1 = new MockRouter('secret');
  r1.speed.push({ resultID: 7, timestamp: '2026-11-29T10:00:00Z', speedTestResult: { resultID: 7, exitCode: 'Success', downloadBandwidth: 500000, uploadBandwidth: 50000, latency: 12 } });
  t.after(() => r1.close());
  const first = await boot(t, { speedTest: true, speedTestHours: 0 }, { router: r1 });
  const level = () => first.acc('Speed Test').getServiceById(Service.LightSensor, 'download').getCharacteristic(Characteristic.CurrentAmbientLightLevel).value;
  await until(() => level() === 500, 2000);

  const r2 = new MockRouter('secret');
  r2.noSpeedTest = true;
  t.after(() => r2.close());
  const second = await boot(t, { speedTest: true, speedTestHours: 0 }, { router: r2 });
  await until(() => second.log.text().includes('this router has no speed test'), 2000);
  await second.acc('Speed Test').getServiceById(Service.Switch, 'speedtest-run').getCharacteristic(Characteristic.On).set(true);
  await sleep(700);
  assert.equal(second.acc('Speed Test').getServiceById(Service.Switch, 'speedtest-run').getCharacteristic(Characteristic.On).value, false);
});

test('connection history: every poll records which devices are connected, and it is saved on shutdown', async (t) => {
  const { platform, dir } = await boot(t, {});
  await until(() => platform.history && Object.keys(platform.history.data.devices).length > 0, 3000);
  const ids = Object.keys(platform.history.data.devices);
  assert.ok(ids.length >= 1);
  assert.equal(platform.history.data.devices[ids[0]].spans[0][1], null, 'still connected');
  platform.stop();
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'linksys-velop-history.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved.devices).sort(), ids.sort());
});

test('connection history can be switched off', async (t) => {
  const { platform } = await boot(t, { connectionHistory: false });
  assert.equal(platform.history, null);
});

test('keep names: a name the router loses is written back', async (t) => {
  const { platform, router } = await boot(t, { keepNames: true });
  const d = router.state.devices.find((x) => !x.nodeType && !x.isAuthority);
  d.properties = (d.properties || []).filter((p) => p.name !== 'userDeviceName').concat([{ name: 'userDeviceName', value: 'Living room TV' }]);
  await platform.poll();
  d.properties = d.properties.filter((p) => p.name !== 'userDeviceName');
  await platform.poll();
  await platform.poll();
  await until(() => (d.properties || []).some((p) => p.name === 'userDeviceName' && p.value === 'Living room TV'), 2000);
});

test('keep names is off by default', async (t) => {
  const { platform } = await boot(t, {});
  assert.equal(platform.names, null);
});
