'use strict';

// Server side of the settings screen. The Homebridge UI starts this file as a child
// process and talks to it over the Node IPC channel. The few lines of protocol below
// are the same ones @homebridge/plugin-ui-utils implements; they are written out here
// so the plugin keeps working without installing any dependency.

const { JnapClient, ACTIONS } = require('../lib/jnap');
const { runSpeedTest, speedHistory, unsupported } = require('../lib/speedtest');
const { rememberName } = require('../lib/names');
const { normMac, ruleMacs, deviceView } = require('../lib/parental');
const { describe, DAYS } = require('../lib/schedule');

async function readRouter(client) {
  const base = [{ action: ACTIONS.GET_PARENTAL }, { action: ACTIONS.GET_DEVICES }];
  try {
    // The LAN settings carry the fixed-IP (DHCP reservation) list.
    return await client.transaction([...base, { action: ACTIONS.GET_LAN }]);
  } catch (e) {
    if (e.code === 'UNAUTHORIZED' || e.code === 'UNREACHABLE' || e.code === 'TIMEOUT') throw e;
  }
  try {
    return await client.transaction(base);
  } catch (e) {
    if (e.code !== '_ErrorUnknownAction') throw e;
    return client.transaction([{ action: ACTIONS.GET_PARENTAL }, { action: ACTIONS.GET_DEVICES_LEGACY }]);
  }
}

function ipToNumber(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim());
  if (!m || m.slice(1).some((x) => Number(x) > 255)) return null;
  return m.slice(1).reduce((n, x) => n * 256 + Number(x), 0);
}

/** Can this address be handed to a device on the router's network? */
function usableAddress(ip, lan) {
  const addr = ipToNumber(ip);
  const routerAddr = ipToNumber(lan.ipAddress);
  const bits = Number(lan.networkPrefixLength);
  if (addr === null || routerAddr === null || !(bits >= 8 && bits <= 30)) return false;
  const size = 2 ** (32 - bits);
  const network = Math.floor(routerAddr / size) * size;
  return addr > network && addr < network + size - 1 && addr !== routerAddr;
}

/** The router only accepts host-name style labels for a reservation: letters, digits and dashes. */
function reservationLabel(name, mac, max) {
  const clean = String(name || '').normalize('NFKD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const label = clean || `device-${mac.replace(/:/g, '').slice(-6)}`;
  return label.slice(0, max > 0 ? max : 63).replace(/-+$/g, '');
}

function reservationList(lan) {
  const list = lan && lan.dhcpSettings && Array.isArray(lan.dhcpSettings.reservations) ? lan.dhcpSettings.reservations : [];
  return list.map((r) => ({ mac: normMac(r.macAddress), ip: r.ipAddress, label: r.description || '' })).filter((r) => r.mac && r.ip);
}

const clean = (text) => String(text || '').replace(/�/g, '').replace(/\s+/g, ' ').trim();

/** Everything the settings screen needs to know about the network, in a compact form. */
async function listDevices(body) {
  const host = String((body && body.host) || '').trim();
  const password = String((body && body.password) || '');
  if (!host || !password) throw new Error('Enter the router address and the admin password first.');
  const client = new JnapClient({ host, port: body.port, username: body.username, password, timeout: 15000 });
  const [settings, list, lan] = await readRouter(client);
  const reserved = new Map(reservationList(lan).map((r) => [r.mac, r.ip]));

  const all = Array.isArray(list.devices) ? list.devices : [];
  const isNode = (d) => !!(d.nodeType || d.isAuthority || (d.model && d.model.deviceType === 'Infrastructure'));
  const prop = (d, name) => { const p = (d.properties || []).find((x) => x.name === name && x.value); return p ? String(p.value) : ''; };
  // The mesh nodes, by ID, with the place name given to them in the Linksys app ("Living room").
  const nodes = new Map(all.filter(isNode).map((d) => [d.deviceID,
    clean(prop(d, 'userDeviceLocation') || prop(d, 'userDeviceName') || d.friendlyName || (d.isAuthority ? 'Main node' : ''))]));

  const devices = [];
  for (const d of all) {
    if (isNode(d)) continue; // the mesh nodes themselves
    const macs = new Set();
    for (const i of d.knownInterfaces || []) macs.add(normMac(i.macAddress));
    for (const m of d.knownMACAddresses || []) macs.add(normMac(m));
    for (const c of d.connections || []) macs.add(normMac(c.macAddress));
    macs.delete(null);
    if (!macs.size) continue;
    const user = (d.properties || []).find((p) => p.name === 'userDeviceName' && p.value);
    const connection = (d.connections || [])[0];
    // How it is connected right now: the interface that carries the connection, and the node it hangs off.
    const via = connection && (d.knownInterfaces || []).find((i) => normMac(i.macAddress) === normMac(connection.macAddress));
    const kind = String((via && via.interfaceType) || '').toLowerCase();
    const model = d.model || {};
    devices.push({
      id: d.deviceID || '',
      name: clean((user && user.value) || d.friendlyName),
      hostname: d.friendlyName || '',
      custom: !!user, // has a name someone typed, as opposed to the name the device reports
      macs: [...macs],
      online: (d.connections || []).length > 0,
      ip: (connection && connection.ipAddress) || '',
      ipMac: (connection && normMac(connection.macAddress)) || [...macs][0], // the address the IP belongs to
      fixedIp: [...macs].map((m) => reserved.get(m)).find(Boolean) || '',
      link: !connection ? '' : kind === 'wired' ? 'wired' : kind === 'wireless' ? 'wifi' : '',
      band: (via && kind === 'wireless' && via.band) || '',
      node: (connection && nodes.get(connection.parentDeviceID)) || '',
      guest: !!(connection && connection.isGuest),
      // What the device says about itself, used to pick a fitting icon on the settings screen.
      type: clean(prop(d, 'userDeviceType') || model.deviceType),
      maker: clean(model.manufacturer),
      model: clean(model.modelNumber || model.description),
      os: clean((d.unit && d.unit.operatingSystem) || ''),
    });
  }

  const rules = [];
  for (const rule of Array.isArray(settings.rules) ? settings.rules : []) {
    const macs = ruleMacs(rule);
    if (!macs.length) continue;
    const view = deviceView(settings, macs);
    rules.push({
      macs, state: view.state, text: view.scheduledWeek ? describe(view.scheduledWeek) : view.state,
      // the schedule on the router, Sunday first, 48 half hours a day ('0' = blocked), for the week chart
      week: view.scheduledWeek ? DAYS.map((day) => view.scheduledWeek[day]) : null,
    });
  }

  return {
    devices,
    rules,
    maxRules: Number(settings.maxRules) || 0,
    parentalEnabled: settings.isParentalControlEnabled !== false,
    // null when this router does not report its LAN settings: fixed addresses are then left alone
    dhcp: lan ? { enabled: lan.isDHCPEnabled !== false, reservations: reservationList(lan).length } : null,
    reservations: reservationList(lan), // every fixed address, including ones whose device is long gone
  };
}

/**
 * Give devices a fixed IP address (a DHCP reservation), or release it. The router keeps the list inside
 * its LAN settings and only accepts the whole block, so everything else is sent back exactly as it was read.
 * body.changes: [{ mac, reserve: true|false, ip, name }]
 */
async function setFixedAddresses(body) {
  const host = String((body && body.host) || '').trim();
  const password = String((body && body.password) || '');
  if (!host || !password) throw new Error('Enter the router address and the admin password first.');
  const changes = Array.isArray(body.changes) ? body.changes : [];
  if (!changes.length) throw new Error('Nothing to change.');
  const client = new JnapClient({ host, port: body.port, username: body.username, password, timeout: 20000 });

  const lan = await client.call(ACTIONS.GET_LAN);
  const dhcp = lan.dhcpSettings;
  if (!dhcp || !lan.ipAddress || !Array.isArray(dhcp.reservations)) throw new Error('The router did not report its address settings.');
  if (lan.isDHCPEnabled === false) throw new Error('The router is not handing out addresses (DHCP is off), so it cannot keep one fixed.');

  let list = dhcp.reservations.map((r) => ({ ...r }));
  for (const change of changes) {
    const mac = normMac(change && change.mac);
    if (!mac) throw new Error('A device address (MAC) is not valid.');
    list = list.filter((r) => normMac(r.macAddress) !== mac);
    if (!change.reserve) continue;
    const ip = String(change.ip || '').trim();
    if (!usableAddress(ip, lan)) throw new Error(`${ip || 'This address'} is not an address a device can have on this network.`);
    const clash = list.find((r) => r.ipAddress === ip);
    if (clash) throw new Error(`${ip} is already kept for ${clash.description || clash.macAddress}.`);
    list.push({ macAddress: mac, ipAddress: ip, description: reservationLabel(change.name, mac, Number(lan.maxDHCPReservationDescriptionLength)) });
  }

  let sideEffects = [];
  if (JSON.stringify(list) !== JSON.stringify(dhcp.reservations)) {
    const sent = await client.send(ACTIONS.SET_LAN, {
      ipAddress: lan.ipAddress,
      networkPrefixLength: lan.networkPrefixLength,
      hostName: lan.hostName,
      isDHCPEnabled: lan.isDHCPEnabled,
      dhcpSettings: { ...dhcp, reservations: list },
    });
    sideEffects = sent.sideEffects;
  }

  // Read the list back, so the screen shows what the router really stored.
  let reservations = list.map((r) => ({ mac: normMac(r.macAddress), ip: r.ipAddress, label: r.description }));
  let verified = false;
  try {
    reservations = reservationList(await client.call(ACTIONS.GET_LAN));
    verified = true;
  } catch (e) { /* the router may be busy applying the change */ }
  return { reservations, sideEffects, verified };
}

const MAX_NAME = 64;

/** Rename a device on the router: the same change the Linksys app makes when you edit a device name. */
async function renameDevice(body) {
  const host = String((body && body.host) || '').trim();
  const password = String((body && body.password) || '');
  const id = String((body && body.id) || '').trim();
  if (!host || !password) throw new Error('Enter the router address and the admin password first.');
  if (!id) throw new Error('This device cannot be renamed.');
  const name = String((body && body.name) || '').replace(/\s+/g, ' ').trim();
  if (name.length > MAX_NAME) throw new Error(`The name is too long (at most ${MAX_NAME} characters).`);
  const client = new JnapClient({ host, port: body.port, username: body.username, password, timeout: 15000 });
  // An empty name removes the custom name, so the device shows the name it reports itself.
  const change = name ? { propertiesToModify: [{ name: 'userDeviceName', value: name }] } : { propertiesToRemove: ['userDeviceName'] };
  await client.call(ACTIONS.SET_DEVICE_PROPERTIES, { deviceID: id, ...change });
  // Tell the plugin's name memory, so a name cleared here on purpose is not written back.
  if (Array.isArray(body.macs) && body.macs.length) {
    try {
      const dir = process.env.HOMEBRIDGE_STORAGE_PATH || require('path').join(require('os').homedir(), '.homebridge');
      rememberName(require('path').join(dir, 'linksys-velop-names.json'), body.macs, name);
    } catch (e) { /* the name is saved on the router either way */ }
  }
  return { id, name };
}

const MAX_DELETE = 30;

/**
 * Forget old devices: remove them from the router's device list. The router itself only lets go of
 * devices that are not connected. On top of that, nothing with a fixed IP or a Parental Controls rule
 * is removed, nor anything in body.keep (the devices that are in Apple Home).
 * Called in small batches so the settings screen can show progress.
 */
async function forgetDevices(body) {
  const host = String((body && body.host) || '').trim();
  const password = String((body && body.password) || '');
  if (!host || !password) throw new Error('Enter the router address and the admin password first.');
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!ids.length) throw new Error('Nothing to remove.');
  if (ids.length > MAX_DELETE) throw new Error(`At most ${MAX_DELETE} devices at a time.`);
  const keep = new Set((Array.isArray(body.keep) ? body.keep : []).map(normMac).filter(Boolean));
  const client = new JnapClient({ host, port: body.port, username: body.username, password, timeout: 20000 });

  // Look again right before removing: a device may have come back since the list was shown.
  const [settings, list, lan] = await readRouter(client);
  const inUse = new Set(keep);
  for (const rule of Array.isArray(settings.rules) ? settings.rules : []) ruleMacs(rule).forEach((m) => inUse.add(m));
  for (const r of reservationList(lan)) inUse.add(r.mac);
  const byId = new Map((Array.isArray(list.devices) ? list.devices : []).map((d) => [d.deviceID, d]));

  const removed = [];
  const failed = [];
  const targets = [];
  for (const id of ids) {
    const d = byId.get(id);
    if (!d) { removed.push(id); continue; } // already gone
    const macs = [...(d.knownInterfaces || []).map((i) => normMac(i.macAddress)), ...(d.knownMACAddresses || []).map(normMac)].filter(Boolean);
    if (d.nodeType || d.isAuthority) failed.push({ id, reason: 'part of the Wi-Fi system' });
    else if ((d.connections || []).length) failed.push({ id, reason: 'connected' });
    else if (macs.some((m) => inUse.has(m))) failed.push({ id, reason: 'in use' });
    else targets.push(id);
  }

  if (targets.length) {
    try {
      await client.transaction(targets.map((id) => ({ action: ACTIONS.DELETE_DEVICE, request: { deviceID: id } })));
      removed.push(...targets);
    } catch (first) {
      if (first.code === 'UNAUTHORIZED' || first.code === 'UNREACHABLE' || first.code === 'TIMEOUT') throw first;
      // One refusal fails the whole batch: go one by one to find out which.
      for (const id of targets) {
        try {
          await client.call(ACTIONS.DELETE_DEVICE, { deviceID: id });
          removed.push(id);
        } catch (e) {
          if (e.code === 'ErrorUnknownDevice') removed.push(id);
          else failed.push({ id, reason: e.code || e.message });
        }
      }
    }
  }
  return { removed, failed };
}

/** The router's speed-test results, newest first; with run: true, runs a new test first (about a minute). */
async function speedTest(body) {
  const host = String((body && body.host) || '').trim();
  const password = String((body && body.password) || '');
  if (!host || !password) throw new Error('Enter the router address and the admin password first.');
  const client = new JnapClient({ host, port: body.port, username: body.username, password, timeout: 15000 });
  try {
    if (body.run) {
      const { result } = await runSpeedTest(client, { pollMs: body.pollMs || 2000 });
      return { supported: true, result, history: await speedHistory(client, 10) };
    }
    return { supported: true, history: await speedHistory(client, 10) };
  } catch (e) {
    if (unsupported(e)) return { supported: false, history: [] };
    throw e;
  }
}

/**
 * Connection history from linksys-velop-history.json. Without an id: when each device was
 * last connected. With an id: that device's connected times over the last month.
 */
function connectionHistory(body) {
  const fs = require('fs');
  const path = require('path');
  const os = require('os');
  const dir = process.env.HOMEBRIDGE_STORAGE_PATH || path.join(os.homedir(), '.homebridge');
  const now = Date.now();
  let data;
  try {
    data = JSON.parse(fs.readFileSync(path.join(dir, 'linksys-velop-history.json'), 'utf8'));
  } catch (e) {
    return { now, available: false, cover: [], summary: {} };
  }
  const devices = (data && typeof data.devices === 'object' && data.devices) || {};
  // The plugin writes every few minutes: anything still open counts up to its last reading.
  const seen = Number(data.lastSeen) || now;
  const live = now - seen < 15 * 60 * 1000;
  const fix = (spans) => (Array.isArray(spans) ? spans : [])
    .filter((x) => Array.isArray(x) && Number.isFinite(x[0]))
    .map(([a, b]) => [a, Number.isFinite(b) ? b : (live ? null : seen)]);
  const summary = {};
  for (const [id, rec] of Object.entries(devices)) {
    const spans = fix(rec.spans);
    const last = spans[spans.length - 1];
    if (last) summary[id] = { on: last[1] === null, lastOn: last[1] === null ? now : last[1], since: last[0] };
  }
  const out = { now, available: true, cover: fix(data.cover), summary };
  if (body && body.id) out.spans = devices[body.id] ? fix(devices[body.id].spans) : [];
  return out;
}

/** The internet outages the plugin logged (in the Homebridge storage folder), newest first. */
function internetLog() {
  const fs = require('fs');
  const path = require('path');
  const os = require('os');
  const dir = process.env.HOMEBRIDGE_STORAGE_PATH || path.join(os.homedir(), '.homebridge');
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'linksys-velop.json'), 'utf8'));
    const outages = (Array.isArray(data.outages) ? data.outages : [])
      .filter((o) => o && Number.isFinite(o.start))
      .map((o) => ({ start: o.start, end: Number.isFinite(o.end) ? o.end : null, reason: String(o.reason || ''), restarted: !!o.restarted }));
    return { outages: outages.reverse(), now: Date.now() };
  } catch (e) {
    return { outages: [], now: Date.now() };
  }
}

function storageDir() {
  const path = require('path');
  const os = require('os');
  return process.env.HOMEBRIDGE_STORAGE_PATH || path.join(os.homedir(), '.homebridge');
}

/** What the settings screen approved: devices to trust, addresses to ignore, alerts to clear. The plugin reads it. */
function readTrust() {
  const fs = require('fs');
  const path = require('path');
  try {
    const data = JSON.parse(fs.readFileSync(path.join(storageDir(), 'linksys-velop-trust.json'), 'utf8'));
    return { trust: Array.isArray(data.trust) ? data.trust : [], ignoreIps: Array.isArray(data.ignoreIps) ? data.ignoreIps : [], clearBefore: Number(data.clearBefore) || 0 };
  } catch (e) {
    return { trust: [], ignoreIps: [], clearBefore: 0 };
  }
}

/** The security alerts the plugin logged, newest first, with the devices still waiting for a decision. */
function securityLog() {
  const fs = require('fs');
  const path = require('path');
  const trust = readTrust();
  const trusted = new Set(trust.trust.map(normMac).filter(Boolean));
  const ignored = new Set(trust.ignoreIps);
  let sec = {};
  try {
    const data = JSON.parse(fs.readFileSync(path.join(storageDir(), 'linksys-velop.json'), 'utf8'));
    sec = data.security && typeof data.security === 'object' ? data.security : {};
  } catch (e) { /* not started yet */ }
  const isTrusted = (macs) => (Array.isArray(macs) ? macs : []).some((m) => trusted.has(normMac(m)) || (Array.isArray(sec.trusted) && sec.trusted.includes(normMac(m))));
  const events = (Array.isArray(sec.events) ? sec.events : [])
    .filter((e) => e && Number.isFinite(e.time) && e.time > trust.clearBefore)
    .map((e) => ({ ...e, trusted: e.kind === 'unknown' ? isTrusted(e.macs) : undefined, ignored: e.kind === 'scan' ? ignored.has(e.ip) || (sec.ignoreIps || []).includes(e.ip) : undefined }))
    .reverse();
  const unknown = Object.entries(sec.unknown && typeof sec.unknown === 'object' ? sec.unknown : {})
    .map(([mac, u]) => ({ mac, macs: u.macs || [mac], name: u.name || '', ip: u.ip || '', first: u.first, last: u.last, guest: !!u.guest, maker: u.maker || '' }))
    .filter((u) => !isTrusted(u.macs));
  return {
    events, unknown, status: sec.status || null, trusted: Array.isArray(sec.trusted) ? sec.trusted.length : 0,
    ignoreIps: [...new Set([...(sec.ignoreIps || []), ...trust.ignoreIps])], now: Date.now(),
  };
}

/** body: { trust: [MAC], ignoreIps: [IP], clear: true } */
function securityTrust(body) {
  const fs = require('fs');
  const path = require('path');
  const current = readTrust();
  const trust = [...new Set([...current.trust, ...(Array.isArray(body.trust) ? body.trust : [])].map(normMac).filter(Boolean))];
  const ips = (Array.isArray(body.ignoreIps) ? body.ignoreIps : []).map((x) => String(x || '').trim()).filter((x) => /^[0-9a-fA-F:.]{3,45}$/.test(x));
  const next = { trust, ignoreIps: [...new Set([...current.ignoreIps, ...ips])], clearBefore: body.clear ? Date.now() : current.clearBefore };
  const file = path.join(storageDir(), 'linksys-velop-trust.json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  return securityLog();
}

/** The texts of the settings screen in one language (public/i18n/<code>.json). */
function translations(body) {
  const fs = require('fs');
  const path = require('path');
  const code = String((body && body.code) || '');
  if (!/^[a-z]{2}$/.test(code)) throw new Error('Unknown language');
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'i18n', `${code}.json`), 'utf8'));
  } catch (e) {
    throw new Error('Unknown language');
  }
}

const handlers = { '/i18n': translations, '/history': connectionHistory, '/speedtest': speedTest, '/internet': internetLog, '/devices': listDevices, '/rename': renameDevice, '/fixed-ip': setFixedAddresses, '/forget': forgetDevices, '/security': securityLog, '/security-trust': securityTrust };

function start() {
  if (!process.send) {
    console.error('This script can only run as a child process of the Homebridge UI.');
    process.exit(1);
  }
  process.on('message', async (request) => {
    if (!request || request.action !== 'request') return;
    const reply = (success, data) => process.send({ action: 'response', payload: { requestId: request.requestId, success, data } });
    const handler = handlers[request.path];
    if (!handler) { reply(false, { message: 'Not Found', path: request.path }); return; }
    try {
      reply(true, await handler(request.body || {}));
    } catch (e) {
      reply(false, { message: e.message, error: { code: e.code || 'ERROR', message: e.message } });
    }
  });
  process.on('disconnect', () => process.exit(0));
  process.send({ action: 'ready', payload: { server: true } });
}

if (require.main === module) start();

module.exports = { translations, connectionHistory, securityLog, securityTrust, speedTest, internetLog, listDevices, renameDevice, setFixedAddresses, forgetDevices, reservationLabel, usableAddress };
