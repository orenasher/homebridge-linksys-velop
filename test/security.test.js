'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const {
  DeviceGuard, compareRouter, parseAuthLine, LoginWatch, Traps, isPrivateIp, randomMac, sanitize, readRouterSecurity,
} = require('../lib/security');
const { LinksysVelopPlatform } = require('../lib/platform');
const { JnapClient } = require('../lib/jnap');
const { makeApi, makeLog, Service, Characteristic } = require('./fake-homebridge');
const { MockRouter } = require('./mock-router');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await sleep(10); }
}
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const knock = (port) => new Promise((resolve) => { const c = net.connect(port, '127.0.0.1'); c.on('error', resolve); c.on('close', resolve); });

const dev = (id, mac, { online = true, ip = '10.0.0.70', name = id, guest = false, node = false } = {}) => ({
  deviceID: id, friendlyName: name, knownInterfaces: [{ macAddress: mac }], properties: [],
  connections: online ? [{ macAddress: mac, ipAddress: ip, isGuest: guest }] : [], ...(node ? { isAuthority: true } : {}),
});

test('addresses: private ranges and random MACs', () => {
  for (const ip of ['10.1.2.3', '192.168.1.5', '172.20.0.1', '127.0.0.1', '::ffff:192.168.0.9', 'fe80::1', 'fd12::5']) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2a02:6680::1', '85.65.1.1']) assert.equal(isPrivateIp(ip), false, ip);
  assert.equal(randomMac('DA:11:22:33:44:55'), true);
  assert.equal(randomMac('00:11:22:33:44:55'), false);
});

test('unknown devices: learns the network first, then alerts once per new device', () => {
  const state = {};
  const guard = new DeviceGuard({ state });
  const list = { devices: [dev('a', 'AA:00:00:00:00:01'), dev('b', 'AA:00:00:00:00:02', { online: false }), dev('n', 'AA:00:00:00:00:09', { node: true })] };
  assert.equal(guard.check(list).learned, 2); // the node is not a client
  assert.deepEqual(guard.check(list).alerts, []);

  list.devices.push(dev('x', 'DA:00:00:00:00:03', { name: 'Galaxy', ip: '10.0.0.99' }));
  const first = guard.check(list, new Set(), 1000).alerts;
  assert.equal(first.length, 1);
  assert.equal(first[0].name, 'Galaxy');
  assert.equal(first[0].ip, '10.0.0.99');
  assert.equal(first[0].random, true);
  assert.equal(guard.check(list, new Set(), 2000).alerts.length, 0, 'no repeat right away');
  assert.equal(guard.check(list, new Set(), 1000 + 13 * 3600 * 1000).alerts.length, 1, 'repeats after 12 hours');

  guard.trust(['DA:00:00:00:00:03']);
  assert.deepEqual(state.unknown, {});
  assert.equal(guard.check(list, new Set(), 9e12).alerts.length, 0);

  // Devices in Apple Home count as trusted; guests can be left out.
  list.devices.push(dev('y', 'AA:00:00:00:00:04'), dev('g', 'AA:00:00:00:00:05', { guest: true }));
  const quiet = new DeviceGuard({ state, alertGuests: false });
  assert.deepEqual(quiet.check(list, new Set(['AA:00:00:00:00:04'])).alerts, []);
});

test('router settings: what changed and how serious it is', () => {
  const base = {
    forwardSingle: { rules: [] }, dmz: { isDMZEnabled: false }, upnp: { isUPnPEnabled: false },
    firewall: { blockAnonymousRequests: true, isIPv4FirewallEnabled: true }, wifi: [{ radio: '5', enabled: true, ssid: 'Home', security: 'WPA2-Personal', broadcast: true }],
    wanDns: { 'wanConnection.dnsServer1': '1.1.1.1' },
  };
  assert.deepEqual(compareRouter(base, JSON.parse(JSON.stringify(base))), []);
  // A field that only the newer firmware has is not a change.
  assert.deepEqual(compareRouter(base, { ...base, upnp: { isUPnPEnabled: false, newField: 1 } }), []);
  const next = {
    forwardSingle: { rules: [{ isEnabled: true, externalPort: 8080, protocol: 'TCP', internalServerIPAddress: '10.0.0.20', internalPort: 80 }] },
    dmz: { isDMZEnabled: true, destinationIPAddress: '10.0.0.20' }, upnp: { isUPnPEnabled: true },
    firewall: { blockAnonymousRequests: false, isIPv4FirewallEnabled: true }, wifi: [{ radio: '5', enabled: true, ssid: 'Home', security: 'None', broadcast: true }],
    wanDns: { 'wanConnection.dnsServer1': '45.9.1.1' },
  };
  const kinds = Object.fromEntries(compareRouter(base, next).map((c) => [c.key, c]));
  assert.equal(kinds.forwardSingle.kind, 'portsAdded');
  assert.match(kinds.forwardSingle.detail, /TCP 8080 → 10\.0\.0\.20:80/);
  assert.equal(kinds.dmz.kind, 'dmzOn');
  assert.equal(kinds.upnp.kind, 'upnpOn');
  assert.equal(kinds.firewall.kind, 'firewallLowered');
  assert.equal(kinds.firewall.detail, 'blockAnonymousRequests');
  assert.equal(kinds.wifi.kind, 'wifiOpen');
  assert.equal(kinds.wanDns.detail, '1.1.1.1 → 45.9.1.1');
});

test('router settings: passwords are never kept, channels are ignored, unknown actions are skipped', async (t) => {
  assert.deepEqual(sanitize({ a: 1, adminPassword: 'x', wpaPersonalSettings: { passphrase: 'y' }, list: [{ psk: 'z', ok: true }] }), { a: 1, list: [{ ok: true }], wpaPersonalSettings: {} });
  const router = new MockRouter('secret');
  const port = await router.listen();
  t.after(() => router.close());
  const client = new JnapClient({ host: `127.0.0.1:${port}`, password: 'secret' });
  const known = {};
  const first = await readRouterSecurity(client, known);
  assert.equal(JSON.stringify(first).includes('hunter22'), false);
  assert.equal(known.dmz, 'firewall/GetDMZSettings');
  assert.equal(known.wps, false); // not on this router
  router.state.radios = [{ radioID: 'RADIO_5GHz', settings: { isEnabled: true, ssid: 'Home', security: 'WPA2/WPA3-Mixed-Personal', broadcastSSID: true, channel: 149, wpaPersonalSettings: { passphrase: 'changed!' } } }];
  const calls = router.calls.length;
  const second = await readRouterSecurity(client, known);
  assert.deepEqual(compareRouter(first, second), []);
  assert.ok(router.calls.length - calls < calls, 'asks only what the router understands');
});

test('SSH log lines', () => {
  assert.deepEqual(parseAuthLine('Dec  8 20:01:02 pi sshd[123]: Failed password for invalid user admin from 185.1.2.3 port 5555 ssh2'), { type: 'fail', user: 'admin', ip: '185.1.2.3' });
  assert.deepEqual(parseAuthLine('Failed password for pi from ::ffff:192.168.1.40 port 1 ssh2'), { type: 'fail', user: 'pi', ip: '192.168.1.40' });
  assert.deepEqual(parseAuthLine('Invalid user oracle from 45.6.7.8 port 22'), { type: 'fail', user: 'oracle', ip: '45.6.7.8' });
  assert.deepEqual(parseAuthLine('Accepted publickey for pi from 10.0.0.5 port 5 ssh2: ED25519'), { type: 'ok', user: 'pi', ip: '10.0.0.5' });
  assert.equal(parseAuthLine('Server listening on 0.0.0.0 port 22.'), null);
});

test('login watch: alert after repeated failures, and for a login from outside', () => {
  const alerts = [];
  const watch = new LoginWatch({ onAlert: (a) => alerts.push(a), threshold: 3 });
  watch.event({ type: 'fail', user: 'root', ip: '45.6.7.8' }, 1000);
  watch.event({ type: 'fail', user: 'root', ip: '45.6.7.8' }, 1500); // the same failure reported twice
  watch.event({ type: 'fail', user: 'admin', ip: '45.6.7.8' }, 5000);
  assert.equal(alerts.length, 0);
  watch.event({ type: 'fail', user: 'pi', ip: '45.6.7.8' }, 9000);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].outside, true);
  watch.event({ type: 'fail', user: 'pi', ip: '45.6.7.8' }, 12000);
  assert.equal(alerts.length, 1, 'one alert per address per half hour');
  watch.event({ type: 'ok', user: 'pi', ip: '192.168.1.10' });
  assert.equal(alerts.length, 1, 'a login from home is fine');
  watch.event({ type: 'ok', user: 'pi', ip: '93.1.2.3' });
  assert.equal(alerts[1].reason, 'outside');
});

test('login watch follows a log file', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'auth-')), 'auth.log');
  fs.writeFileSync(file, 'old line sshd: Failed password for root from 1.2.3.4 port 1 ssh2\n'.repeat(5));
  const alerts = [];
  const watch = new LoginWatch({ onAlert: (a) => alerts.push(a), threshold: 2, file, journal: false });
  watch.start();
  assert.equal(watch.status, 'auth.log');
  fs.appendFileSync(file, 'pi sshd[1]: Failed password for root from 9.9.9.9 port 1 ssh2\npi sshd[2]: Failed password for admin from 9.9.9.9 port 2 ssh2\n');
  watch.readFile();
  watch.stop();
  assert.equal(alerts.length, 1, 'old lines are not counted');
  assert.equal(alerts[0].ip, '9.9.9.9');
});

test('decoy ports report who knocked', async () => {
  const port = await freePort();
  const hits = [];
  const traps = new Traps({ ports: [port], host: '127.0.0.1', onHit: (h) => hits.push(h) });
  const { listening } = await traps.start();
  assert.deepEqual(listening, [port]);
  await knock(port);
  await until(() => hits.length === 1);
  assert.deepEqual(hits[0], { ip: '127.0.0.1', port });
  const busy = new Traps({ ports: [port], host: '127.0.0.1', onHit: () => {} });
  const result = await busy.start();
  assert.deepEqual(result.failed, [{ port, code: 'EADDRINUSE' }]);
  traps.stop();
});

async function boot(t, config) {
  const router = new MockRouter('secret');
  const port = await router.listen();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'velop-sec-'));
  const api = makeApi(dir);
  const log = makeLog();
  const platform = new LinksysVelopPlatform(log, {
    platform: 'LinksysVelop', host: `127.0.0.1:${port}`, password: 'secret', pollInterval: 5,
    securityAlerts: true, securityJournal: false, securityAuthLog: path.join(dir, 'none.log'), securityTrapHost: '127.0.0.1',
    securityArpFile: path.join(dir, 'arp'), securityHomebridgeLog: path.join(dir, 'homebridge.log'), securityDhcp: false, ...config,
  }, api);
  platform.pollMs = 50;
  api.emit('didFinishLaunching');
  t.after(async () => { platform.stop(); await router.close(); });
  await until(() => platform.firstPollDone);
  const accessory = () => api.registered.find((a) => a.context && a.displayName && a.getService(Service.AccessoryInformation).getCharacteristic(Characteristic.SerialNumber).value === 'security');
  return { router, dir, api, log, platform, accessory };
}

test('platform: one sensor per alert, in Hebrew, and a new device sets off its sensor', async (t) => {
  const trapPort = await freePort();
  const { router, platform, accessory, log, dir } = await boot(t, { securityLanguage: 'he', securityTrapPorts: [trapPort], securityHoldSeconds: 5 });
  const acc = accessory();
  assert.equal(acc.displayName, 'אבטחה');
  const sensors = acc.services.filter((s) => s.type === 'MotionSensor');
  assert.deepEqual(sensors.map((s) => s.displayName).sort(), ['ניסיון התחברות', 'מכשיר לא מוכר', 'סריקת רשת', 'שינוי בהגדרות הראוטר',
    'התחזות לראוטר', 'עדכון לראוטר', 'כניסה ל Homebridge UI'].sort());
  const sensor = (kind) => acc.getServiceById(Service.MotionSensor, `security-${kind}`).getCharacteristic(Characteristic.MotionDetected);
  assert.equal(await sensor('unknown').get(), false);

  router.state.devices.push(dev('id-new', '02:00:00:99:00:01', { name: 'Mystery', ip: '10.0.0.123' }));
  await until(() => platform.secState.events.length > 0);
  assert.equal(await sensor('unknown').get(), true);
  assert.equal(platform.secState.events[0].name, 'Mystery');
  assert.match(log.text(), /SECURITY ALERT: unknown device joined the network: Mystery 10\.0\.0\.123/);
  assert.equal(await sensor('scan').get(), false);

  // A knock on the decoy port, from a device the router knows.
  router.state.devices.find((d) => d.deviceID === 'id-e').connections[0].ipAddress = '127.0.0.1';
  await sleep(120);
  await knock(trapPort);
  await until(() => platform.secState.events.some((e) => e.kind === 'scan'));
  assert.equal(await sensor('scan').get(), true);
  assert.equal(platform.secState.events.find((e) => e.kind === 'scan').name, 'iPhone');

  // Trusting the device from the settings screen.
  fs.writeFileSync(path.join(dir, 'linksys-velop-trust.json'), JSON.stringify({ trust: ['02:00:00:99:00:01'] }));
  await until(() => platform.secState.trusted.includes('02:00:00:99:00:01'));
  assert.deepEqual(platform.secState.unknown, {});
});

test('platform: a router setting change sets off the router sensor', async (t) => {
  const { router, platform, accessory } = await boot(t, {
    securityTraps: false, securityLogins: false, securitySensorType: 'contact', securitySpoof: false, securityFirmware: false, securityUiLogins: false,
  });
  const acc = accessory();
  assert.equal(acc.displayName, 'Security');
  assert.deepEqual(acc.services.filter((s) => s.type === 'ContactSensor').map((s) => s.displayName).sort(), ['Router Settings Changed', 'Unknown Device']);
  await platform.routerCheck();
  assert.ok(platform.secState.router.dmz);
  router.state.dmz = { isDMZEnabled: true, destinationIPAddress: '10.0.0.20' };
  await platform.routerCheck();
  const ev = platform.secState.events.find((e) => e.kind === 'router');
  assert.equal(ev.change, 'dmzOn');
  assert.equal(await acc.getServiceById(Service.ContactSensor, 'security-router').getCharacteristic(Characteristic.ContactSensorState).get(), 1);
});

test('platform: switching security off removes the tile', async (t) => {
  const { api, accessory, platform } = await boot(t, { securityAlerts: false });
  assert.equal(platform.securityAccessory, undefined);
  assert.equal(api.registered.some((a) => a.displayName === 'Security'), false);
  assert.equal(typeof accessory, 'function');
});

test('settings screen: reads the alerts and saves what was approved', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'velop-ui-'));
  const before = process.env.HOMEBRIDGE_STORAGE_PATH;
  process.env.HOMEBRIDGE_STORAGE_PATH = dir;
  try {
    const { securityLog, securityTrust } = require('../homebridge-ui/server');
    assert.deepEqual(securityLog().events, []);
    fs.writeFileSync(path.join(dir, 'linksys-velop.json'), JSON.stringify({
      devices: {}, security: {
        trusted: ['AA:00:00:00:00:01'], events: [
          { time: 1, kind: 'unknown', name: 'X', macs: ['BB:00:00:00:00:01'] },
          { time: 2, kind: 'scan', ip: '10.0.0.9', port: 2323 },
        ], unknown: { 'BB:00:00:00:00:01': { macs: ['BB:00:00:00:00:01'], name: 'X' } }, status: { logins: 'journal' },
      },
    }));
    let log = securityLog();
    assert.equal(log.events[0].kind, 'scan', 'newest first');
    assert.equal(log.events[1].trusted, false);
    assert.equal(log.unknown.length, 1);
    log = securityTrust({ trust: ['bb-00-00-00-00-01'], ignoreIps: ['10.0.0.9', 'not an ip!'] });
    assert.equal(log.events[1].trusted, true);
    assert.equal(log.events[0].ignored, true);
    assert.deepEqual(log.unknown, []);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'linksys-velop-trust.json'), 'utf8')).ignoreIps, ['10.0.0.9']);
    assert.deepEqual(securityTrust({ clear: true }).events, []);
  } finally {
    if (before === undefined) delete process.env.HOMEBRIDGE_STORAGE_PATH; else process.env.HOMEBRIDGE_STORAGE_PATH = before;
  }
});

// ------------------------------------------------------------------ 1.12.0 checks

const {
  UiLoginWatch, readArp, probeDhcp, parseDhcp, dhcpDiscover, firmwareUpdates, DnsWatch, sameSubnet,
} = require('../lib/security');
const http = require('http');
const dgram = require('dgram');

test('Homebridge UI logins: wrong passwords and a lockout', () => {
  const alerts = [];
  const w = new UiLoginWatch({ file: '/nope', onAlert: (a) => alerts.push(a), threshold: 3 });
  w.line('[12/8/2026, 9:00:00 PM] [Homebridge UI] Failed login attempt.', 1000);
  w.line('[Homebridge UI] Failed login attempt.', 2000);
  w.line('[Homebridge UI] something else', 2500);
  assert.equal(alerts.length, 0);
  w.line('[Homebridge UI] Failed login attempt.', 3000);
  assert.deepEqual(alerts, [{ reason: 'failures', count: 3 }]);
  w.line("[Homebridge UI] Too many failed login attempts for 'admin' - temporarily locked out.", 4000);
  assert.deepEqual(alerts[1], { reason: 'lockout', user: 'admin' });
});

test('ARP table and subnets', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'arp-')), 'arp');
  fs.writeFileSync(file, [
    'IP address       HW type     Flags       HW address            Mask     Device',
    '10.0.0.1         0x1         0x2         aa:bb:cc:00:00:01     *        eth0',
    '10.0.0.5         0x1         0x0         00:00:00:00:00:00     *        eth0',
    '10.0.0.7         0x1         0x2         de:ad:be:ef:00:07     *        eth0', ''].join('\n'));
  const t = readArp(file);
  assert.equal(t.get('10.0.0.1'), 'AA:BB:CC:00:00:01');
  assert.equal(t.has('10.0.0.5'), false);
  assert.equal(readArp('/no/such/file'), null);
  assert.equal(sameSubnet('10.0.0.200', '10.0.0.1', 24), true);
  assert.equal(sameSubnet('192.168.0.20', '10.0.0.1', 24), false);
});

test('DHCP: the discover packet and an offer from a second server', async () => {
  const p = parseDhcp(dhcpDiscover('02:11:22:33:44:55', 1234));
  assert.equal(p.op, 1); assert.equal(p.xid, 1234); assert.equal(p.type, 1);
  const serverPort = await new Promise((resolve) => { const x = dgram.createSocket('udp4'); x.bind(0, '127.0.0.1', () => { const { port } = x.address(); x.close(() => resolve(port)); }); });
  const clientPort = await new Promise((resolve) => { const x = dgram.createSocket('udp4'); x.bind(0, '127.0.0.1', () => { const { port } = x.address(); x.close(() => resolve(port)); }); });
  // A rogue server: answers every discover with an offer.
  const rogue = dgram.createSocket('udp4');
  rogue.on('message', (msg, rinfo) => {
    const d = parseDhcp(msg);
    const offer = Buffer.from(msg);
    offer[0] = 2;
    offer.writeUInt32BE(d.xid, 4);
    offer.writeUInt32BE(0xc0a80064, 16); // 192.168.0.100
    Buffer.from([53, 1, 2, 54, 4, 192, 168, 0, 1, 255]).copy(offer, 240);
    rogue.send(offer, rinfo.port, rinfo.address);
  });
  await new Promise((r) => rogue.bind(serverPort, '127.0.0.1', r));
  const result = await probeDhcp({ mac: '02:11:22:33:44:55', port: clientPort, bind: '127.0.0.1', target: '127.0.0.1', targetPort: serverPort, timeoutMs: 400 });
  rogue.close();
  assert.deepEqual(result.offers, [{ server: '192.168.0.1', from: '127.0.0.1', ip: '192.168.0.100' }]);
});

test('firmware: updates waiting on each node', () => {
  assert.deepEqual(firmwareUpdates({ firmwareUpdateStatus: [{ deviceUUID: 'a', availableUpdate: { firmwareVersion: '1.0.11' } }, { deviceUUID: 'b', availableUpdate: null }] }), [{ node: 'a', version: '1.0.11' }]);
  assert.deepEqual(firmwareUpdates({ availableUpdate: null }), []);
});

function jsonServer(t, routes) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const route = routes[`${req.method} ${req.url.split('?')[0]}`];
      const out = route ? route(req, Buffer.concat(chunks).toString()) : [404, {}];
      res.writeHead(out[0], { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out[1]));
    });
  });
  t.after(() => server.close());
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
}

test('dangerous sites: AdGuard Home', async (t) => {
  const start = Date.parse('2026-12-08T18:00:00Z');
  const url = await jsonServer(t, {
    'GET /control/filtering/status': (req) => (req.headers.authorization === `Basic ${Buffer.from('admin:pw').toString('base64')}`
      ? [200, { filters: [{ id: 1, name: 'AdGuard DNS filter' }, { id: 7, name: 'Phishing URL Blocklist' }] }] : [401, {}]),
    'GET /control/querylog': () => [200, { data: [
      { time: '2026-12-08T18:05:00Z', client: '10.0.0.50', question: { name: 'evil.example' }, reason: 'FilteredBlackList', rules: [{ filter_list_id: 7 }] },
      { time: '2026-12-08T18:04:00Z', client: '10.0.0.50', question: { name: 'ads.example' }, reason: 'FilteredBlackList', rules: [{ filter_list_id: 1 }] },
      { time: '2026-12-08T18:03:00Z', client: '10.0.0.51', question: { name: 'bad.example' }, reason: 'FilteredSafeBrowsing', rules: [] },
      { time: '2026-12-08T17:00:00Z', client: '10.0.0.51', question: { name: 'old.example' }, reason: 'FilteredSafeBrowsing', rules: [] },
    ] }],
  });
  const w = new DnsWatch({ type: 'adguard', url, username: 'admin', password: 'pw', now: start });
  const hits = await w.poll(start);
  assert.deepEqual(hits.map((h) => [h.domain, h.list]), [['evil.example', 'Phishing URL Blocklist'], ['bad.example', 'AdGuard Browsing Security']]);
  assert.deepEqual(await w.poll(start), [], 'nothing twice');
  const bad = new DnsWatch({ type: 'adguard', url, username: 'admin', password: 'wrong' });
  await assert.rejects(bad.poll(), /password/);
});

test('dangerous sites: an address with a mistake is never in the error (it can hold a password)', async () => {
  for (const type of ['adguard', 'pihole']) {
    for (const url of ['http://admin:s3cret@192.168.1.5:99999', 'admin:s3cret@192.168.1 .5', 'http://admin:s3cret@', 'ftp://admin:s3cret@nope.invalid']) {
      await assert.rejects(new DnsWatch({ type, url }).poll(), (e) => !/s3cret|admin/.test(`${e.message} ${e.stack.split('\n')[0]}`), url);
    }
  }
});

test('dangerous sites: Pi-hole', async (t) => {
  const start = 1765216800000;
  const url = await jsonServer(t, {
    'POST /api/auth': (req, body) => (JSON.parse(body).password === 'pw' ? [200, { session: { valid: true, sid: 'S1' } }] : [401, { session: { valid: false } }]),
    'GET /api/lists': (req) => (req.headers['x-ftl-sid'] === 'S1' ? [200, { lists: [{ id: 1, address: 'https://ads.example/list.txt', comment: 'Ads' }, { id: 2, address: 'https://urlhaus.abuse.ch/downloads/hostfile/', comment: '' }] }] : [401, {}]),
    'GET /api/queries': () => [200, { queries: [
      { time: start / 1000 + 10, domain: 'malware.example', client: { ip: '10.0.0.60', name: 'tv' }, status: 'GRAVITY', list_id: 2 },
      { time: start / 1000 + 11, domain: 'ads.example', client: { ip: '10.0.0.60', name: 'tv' }, status: 'GRAVITY', list_id: 1 },
      { time: start / 1000 + 12, domain: 'ok.example', client: { ip: '10.0.0.60' }, status: 'FORWARDED', list_id: null },
    ] }],
  });
  const w = new DnsWatch({ type: 'pihole', url: `${url}/admin`, password: 'pw', now: start });
  const hits = await w.poll(start);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].domain, 'malware.example');
  assert.equal(hits[0].client, 'tv');
});

test('platform: router impersonation, address from outside, firmware update, UI logins', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'velop-new-'));
  const arp = path.join(dir, 'arp');
  const hbLog = path.join(dir, 'homebridge.log');
  const header = 'IP address       HW type     Flags       HW address            Mask     Device\n';
  fs.writeFileSync(arp, `${header}127.0.0.1        0x1         0x2         aa:bb:cc:00:00:01     *        eth0\n`);
  fs.writeFileSync(hbLog, 'start\n');
  const { router, platform, accessory } = await boot(t, {
    securityTraps: false, securityLogins: false, securityArpFile: arp, securityHomebridgeLog: hbLog, securityLoginThreshold: 2,
  });
  const acc = accessory();
  const sensor = (kind) => acc.getServiceById(Service.MotionSensor, `security-${kind}`).getCharacteristic(Characteristic.MotionDetected);
  await sleep(150);
  assert.deepEqual(platform.secState.gatewayMacs, ['AA:BB:CC:00:00:01']);

  // Another machine starts answering for the router's address.
  fs.writeFileSync(arp, `${header}127.0.0.1        0x1         0x2         de:ad:be:ef:00:07     *        eth0\n`);
  await until(() => platform.secState.events.some((e) => e.kind === 'spoof'));
  assert.equal(await sensor('spoof').get(), true);

  // A device with an address the router did not give out.
  platform.sec.dhcp = true;
  platform.dhcpSeen = new Map();
  await platform.routerCheck();
  router.state.devices.find((d) => d.deviceID === 'id-e').connections[0].ipAddress = '192.168.50.7';
  await until(() => platform.secState.events.some((e) => e.kind === 'dhcp'));
  assert.equal(platform.secState.events.find((e) => e.kind === 'dhcp').ip, '192.168.50.7');

  // A firmware update shows up: the sensor stays on until it is installed.
  router.state.firmwareUpdate = { firmwareVersion: '1.0.11.300000' };
  await platform.routerCheck();
  assert.equal(platform.secState.events.find((e) => e.kind === 'firmware').version, '1.0.11.300000');
  assert.equal(await sensor('firmware').get(), true);
  router.state.firmwareUpdate = null;
  await platform.routerCheck();
  assert.equal(await sensor('firmware').get(), false);

  // Wrong passwords in Homebridge UI.
  fs.appendFileSync(hbLog, '[Homebridge UI] Failed login attempt.\n[Homebridge UI] Failed login attempt.\n');
  platform.uiWatch.tail.read();
  assert.equal(platform.secState.events.find((e) => e.kind === 'uiLogin').count, 2);
  assert.equal(await sensor('uiLogin').get(), true);
});
