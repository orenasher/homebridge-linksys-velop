'use strict';

// Security alerts. Four independent checks, each with its own sensor in Apple Home:
//   unknown - a device the plugin has never seen joins the network
//   scan    - something on the network knocks on a decoy port (trap) on the Homebridge machine
//   login   - repeated failed SSH logins to the Homebridge machine, or a login from outside the home
//   router  - a security setting on the router changes (port forwarding, DMZ, UPnP, firewall, DNS, Wi-Fi...)

const fs = require('fs');
const net = require('net');
const os = require('os');
const { spawn } = require('child_process');
const { normMac } = require('./parental');

const KINDS = ['unknown', 'scan', 'login', 'router'];

const NAMES = {
  en: { title: 'Security', unknown: 'Unknown Device', scan: 'Network Scan', login: 'Login Attempt', router: 'Router Settings Changed' },
  he: { title: 'אבטחה', unknown: 'מכשיר לא מוכר', scan: 'סריקת רשת', login: 'ניסיון התחברות', router: 'שינוי בהגדרות הראוטר' },
};

const DEFAULT_TRAP_PORTS = [2323, 3389, 5900];

// ------------------------------------------------------------------ addresses

/** A MAC address the device made up itself (iPhone/Android "private address"): the second hex digit is 2, 6, A or E. */
function randomMac(mac) {
  return /^.[26AE]/i.test(String(mac || ''));
}

function plainIp(ip) {
  return String(ip || '').replace(/^::ffff:/i, '').replace(/%.*$/, '').trim();
}

/** Addresses that can only come from inside a home network (or the machine itself). */
function isPrivateIp(value) {
  const ip = plainIp(value);
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  const low = ip.toLowerCase();
  return low === '::1' || low.startsWith('fe80:') || /^f[cd][0-9a-f]{2}:/.test(low);
}

function ownAddresses() {
  const set = new Set(['127.0.0.1', '::1']);
  for (const list of Object.values(os.networkInterfaces() || {})) {
    for (const i of list || []) set.add(plainIp(i.address));
  }
  return set;
}

// ------------------------------------------------------------------ devices

function isNode(d) {
  return !!(d.nodeType || d.isAuthority || (d.model && d.model.deviceType === 'Infrastructure'));
}

/** The router's device list in a compact form. */
function deviceEntries(list) {
  const out = [];
  for (const d of Array.isArray(list && list.devices) ? list.devices : []) {
    const macs = new Set();
    for (const i of d.knownInterfaces || []) macs.add(normMac(i.macAddress));
    for (const m of d.knownMACAddresses || []) macs.add(normMac(m));
    for (const c of d.connections || []) macs.add(normMac(c.macAddress));
    macs.delete(null);
    if (!macs.size) continue;
    const user = (d.properties || []).find((p) => p.name === 'userDeviceName' && p.value);
    const connection = (d.connections || [])[0];
    out.push({
      id: d.deviceID || '',
      macs: [...macs],
      name: String((user && user.value) || d.friendlyName || '').trim(),
      ip: (connection && connection.ipAddress) || '',
      online: (d.connections || []).length > 0,
      guest: !!(connection && connection.isGuest),
      node: isNode(d),
      maker: String((d.model && d.model.manufacturer) || '').trim(),
    });
  }
  return out;
}

/**
 * Finds connected devices that are not trusted. The first time it runs it trusts everything the router
 * already knows (the starting point), so only devices that join afterwards raise an alert.
 * state: { trusted: [MAC], unknown: { MAC: { name, ip, first, last, alerted, guest } } }
 */
class DeviceGuard {
  constructor({ state, alertGuests = true, repeatMs = 12 * 3600 * 1000 }) {
    this.state = state;
    this.alertGuests = alertGuests;
    this.repeatMs = repeatMs;
  }

  /** Returns { learned } on the first run, otherwise { alerts: [device] } for devices that need an alert now. */
  check(list, extraTrusted = new Set(), now = Date.now()) {
    const entries = deviceEntries(list).filter((e) => !e.node);
    const s = this.state;
    if (!Array.isArray(s.trusted)) {
      s.trusted = [...new Set(entries.flatMap((e) => e.macs))];
      s.unknown = {};
      return { learned: entries.length, alerts: [] };
    }
    const trusted = new Set([...s.trusted, ...extraTrusted]);
    s.unknown = s.unknown && typeof s.unknown === 'object' ? s.unknown : {};
    const alerts = [];
    for (const e of entries) {
      if (e.macs.some((m) => trusted.has(m))) continue;
      const key = e.macs[0];
      const seen = s.unknown[key] || (s.unknown[key] = { first: now, alerted: 0 });
      seen.name = e.name || seen.name || '';
      seen.macs = e.macs;
      seen.maker = e.maker || seen.maker || '';
      if (!e.online) continue;
      seen.last = now;
      seen.ip = e.ip || seen.ip || '';
      seen.guest = e.guest;
      if (e.guest && !this.alertGuests) continue;
      if (seen.alerted && now - seen.alerted < this.repeatMs) continue;
      seen.alerted = now;
      alerts.push({ ...e, random: e.macs.some(randomMac) });
    }
    // Forget unknown devices that have since been trusted.
    for (const key of Object.keys(s.unknown)) {
      const macs = s.unknown[key].macs || [key];
      if (macs.some((m) => trusted.has(m))) delete s.unknown[key];
    }
    return { alerts };
  }

  trust(macs) {
    const s = this.state;
    if (!Array.isArray(s.trusted)) s.trusted = [];
    const set = new Set(s.trusted);
    for (const m of macs.map(normMac).filter(Boolean)) set.add(m);
    s.trusted = [...set];
    for (const key of Object.keys(s.unknown || {})) {
      const known = s.unknown[key].macs || [key];
      if (known.some((m) => set.has(m))) delete s.unknown[key];
    }
  }
}

// ------------------------------------------------------------------ router settings

const B = 'http://linksys.com/jnap/';

const SECRET = /pass|psk|secret|key|pin|token|credential/i;

/** A copy without anything that looks like a password or key, so nothing secret is ever stored or logged. */
function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) if (!SECRET.test(k)) out[k] = sanitize(value[k]);
    return out;
  }
  return value;
}

/** Only the DNS-server fields, wherever they are in the answer. */
function dnsOnly(value, out = {}, prefix = '') {
  if (!value || typeof value !== 'object') return out;
  for (const [k, v] of Object.entries(value)) {
    if (SECRET.test(k)) continue;
    const name = prefix ? `${prefix}.${k}` : k;
    if (/dns/i.test(k) && (typeof v === 'string' || Array.isArray(v) || (v && typeof v === 'object'))) out[name] = sanitize(v);
    else if (v && typeof v === 'object' && !Array.isArray(v)) dnsOnly(v, out, name);
  }
  return out;
}

/** The parts of the Wi-Fi settings that matter for security. Channels are left out: they change by themselves. */
function wifiOnly(info) {
  return (Array.isArray(info && info.radios) ? info.radios : []).map((r) => {
    const s = r.settings || {};
    return { radio: r.radioID || r.band || '', enabled: s.isEnabled, ssid: s.ssid, security: s.security, broadcast: s.broadcastSSID };
  });
}

/**
 * What the plugin watches on the router. Each entry: the actions to try (the first one the router knows wins)
 * and how to boil the answer down. A router that does not know an action simply skips that check.
 */
const ROUTER_CHECKS = [
  { key: 'forwardSingle', group: 'ports', actions: ['firewall/GetSinglePortForwardingRules'] },
  { key: 'forwardRange', group: 'ports', actions: ['firewall/GetPortRangeForwardingRules'] },
  { key: 'triggering', group: 'ports', actions: ['firewall/GetPortRangeTriggeringRules'] },
  { key: 'ipv6Rules', group: 'ports', actions: ['firewall/GetIPv6FirewallRules'] },
  { key: 'dmz', group: 'dmz', actions: ['firewall/GetDMZSettings'] },
  { key: 'firewall', group: 'firewall', actions: ['firewall/GetFirewallSettings'] },
  { key: 'upnp', group: 'upnp', actions: ['upnp/GetUPnPSettings'] },
  { key: 'management', group: 'management', actions: ['routermanagement/GetManagementSettings2', 'routermanagement/GetManagementSettings'] },
  { key: 'wanDns', group: 'dns', actions: ['router/GetWANSettings5', 'router/GetWANSettings4', 'router/GetWANSettings3', 'router/GetWANSettings'], pick: dnsOnly },
  { key: 'lanDns', group: 'dns', actions: ['router/GetLANSettings'], pick: (lan) => dnsOnly({ dhcp: (lan && lan.dhcpSettings) || {} }) },
  { key: 'wifi', group: 'wifi', actions: ['wirelessap/GetRadioInfo3', 'wirelessap/GetRadioInfo'], pick: wifiOnly },
  { key: 'guestWifi', group: 'guest', actions: ['guestnetwork/GetGuestRadioSettings2', 'guestnetwork/GetGuestRadioSettings'] },
  { key: 'wps', group: 'wps', actions: ['wirelessap/GetWPSServerSettings'] },
];

const MISSING = new Set(['_ErrorUnknownAction', '_ErrorNotReady', 'ErrorUnknownAction', '_ErrorUnauthorizedAction', 'ErrorNotSupported']);

/**
 * Reads the watched settings. `known` remembers which action worked for each check (or false when none did),
 * so later rounds ask only what the router understands. Returns { key: value }.
 */
async function readRouterSecurity(client, known = {}) {
  const out = {};
  for (const check of ROUTER_CHECKS) {
    if (known[check.key] === false) continue;
    const list = known[check.key] ? [known[check.key]] : check.actions;
    for (const action of list) {
      try {
        const answer = await client.call(`${B}${action}`);
        known[check.key] = action;
        out[check.key] = (check.pick || sanitize)(answer);
        break;
      } catch (e) {
        if (e.code === 'UNAUTHORIZED' || e.code === 'UNREACHABLE' || e.code === 'TIMEOUT') throw e;
        if (!MISSING.has(e.code) && !String(e.code || '').startsWith('_Error')) break; // try again next round
        if (action === list[list.length - 1] && !known[check.key]) known[check.key] = false;
      }
    }
  }
  return out;
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}

/** Compare two objects on the fields both have, so a firmware update that adds a field is not an alarm. */
function sameOnCommon(a, b) {
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = Object.keys(a).filter((k) => k in b);
    return keys.every((k) => sameOnCommon(a[k], b[k]));
  }
  return stable(a) === stable(b);
}

function rulesOf(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') for (const v of Object.values(value)) if (Array.isArray(v)) return v;
  return [];
}

function ruleText(r) {
  const proto = String(r.protocol || r.protocols || '').toUpperCase();
  const ext = r.externalPort || (r.firstExternalPort ? `${r.firstExternalPort}-${r.lastExternalPort}` : r.firstTriggerPort ? `${r.firstTriggerPort}-${r.lastTriggerPort}` : r.portRanges ? stable(r.portRanges) : '');
  const to = r.internalServerIPAddress || r.ipAddress || r.ipv6Address || '';
  const port = r.internalPort ? `:${r.internalPort}` : '';
  return [proto, ext, to ? `→ ${to}${port}` : '', r.description ? `(${r.description})` : ''].filter(Boolean).join(' ').trim() || stable(r);
}

function truthy(obj, re) {
  return Object.entries(obj || {}).some(([k, v]) => re.test(k) && v === true);
}

/**
 * What changed between two readings. Each change: { key, group, kind, detail }.
 * kind tells the settings screen which message to show (for example "dmzOn" rather than just "dmz").
 */
function compareRouter(prev, next) {
  const changes = [];
  for (const check of ROUTER_CHECKS) {
    const { key, group } = check;
    if (!(key in (prev || {})) || !(key in (next || {}))) continue;
    const a = prev[key];
    const b = next[key];
    if (sameOnCommon(a, b)) continue;
    let kind = group;
    let detail = '';
    if (group === 'ports') {
      const before = new Set(rulesOf(a).map(stable));
      const added = rulesOf(b).filter((r) => !before.has(stable(r)));
      const after = new Set(rulesOf(b).map(stable));
      const removed = rulesOf(a).filter((r) => !after.has(stable(r)));
      kind = added.length ? 'portsAdded' : 'ports';
      detail = [...added.map((r) => `+ ${ruleText(r)}`), ...removed.map((r) => `- ${ruleText(r)}`)].join('; ');
    } else if (group === 'dmz') {
      kind = truthy(b, /enabled/i) && !truthy(a, /enabled/i) ? 'dmzOn' : 'dmz';
    } else if (group === 'upnp') {
      kind = truthy(b, /upnpenabled/i) && !truthy(a, /upnpenabled/i) ? 'upnpOn' : 'upnp';
    } else if (group === 'management') {
      const remote = /remote|wan|wirelessly/i;
      kind = truthy(b, remote) && !truthy(a, remote) ? 'managementOn' : 'management';
    } else if (group === 'wifi') {
      const open = (list) => (Array.isArray(list) ? list : []).some((r) => r.enabled !== false && /^none$|^open$/i.test(String(r.security || '')));
      kind = open(b) && !open(a) ? 'wifiOpen' : 'wifi';
    } else if (group === 'wps') {
      kind = truthy(b, /enabled/i) && !truthy(a, /enabled/i) ? 'wpsOn' : 'wps';
    } else if (group === 'firewall') {
      // A protection that was on and is now off.
      const lowered = Object.keys(a || {}).filter((k) => a[k] === true && b && b[k] === false && /block|enabled|filter|protect/i.test(k));
      kind = lowered.length ? 'firewallLowered' : 'firewall';
      detail = lowered.join(', ');
    } else if (group === 'dns') {
      const values = (o) => [...new Set(JSON.stringify(o || {}).match(/\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}/gi) || [])].join(', ');
      detail = `${values(a) || '-'} → ${values(b) || '-'}`;
    }
    changes.push({ key, group, kind, detail });
  }
  return changes;
}

// ------------------------------------------------------------------ decoy ports

function listen(server, options) {
  return new Promise((resolve) => {
    const failed = (e) => resolve(e.code || 'ERROR');
    server.once('error', failed);
    server.listen(options, () => { server.removeListener('error', failed); resolve(true); });
  });
}

/**
 * Listens on a few ports nothing in the home should ever use. Any connection to them means something on the
 * network is scanning for a way in (or a port was forwarded to them from the internet).
 */
class Traps {
  constructor({ ports, onHit, log, host }) {
    this.ports = [...new Set((ports || []).map(Number).filter((p) => p > 0 && p < 65536))];
    this.onHit = onHit;
    this.log = log;
    this.host = host; // only for the tests
    this.servers = [];
    this.listening = [];
    this.failed = [];
  }

  async start() {
    for (const port of this.ports) {
      const server = net.createServer((socket) => {
        const ip = plainIp(socket.remoteAddress);
        socket.on('error', () => {});
        socket.setTimeout(2000, () => socket.destroy());
        socket.end();
        try { this.onHit({ ip, port }); } catch (e) { /* never let an alert break the trap */ }
      });
      server.on('error', () => {});
      let ok = await listen(server, { port, host: this.host || '::', ipv6Only: false });
      // No IPv6 on this machine: IPv4 only.
      if (ok !== true && !this.host && (ok === 'EAFNOSUPPORT' || ok === 'EADDRNOTAVAIL')) ok = await listen(server, { port, host: '0.0.0.0' });
      if (ok === true) {
        this.servers.push(server);
        this.listening.push(port);
      } else {
        this.failed.push({ port, code: ok });
      }
    }
    return { listening: this.listening, failed: this.failed };
  }

  stop() {
    for (const s of this.servers) s.close();
    this.servers = [];
  }
}

// ------------------------------------------------------------------ logins

/** One line of the SSH log, as { type: 'fail' | 'ok', user, ip } or null. */
function parseAuthLine(line) {
  const text = String(line || '');
  let m = /Failed (?:password|publickey|keyboard-interactive\/pam|none) for (?:invalid user )?(\S*) from (\S+)/.exec(text);
  if (m) return { type: 'fail', user: m[1], ip: plainIp(m[2]) };
  m = /Invalid user (\S*) from (\S+)/.exec(text);
  if (m) return { type: 'fail', user: m[1], ip: plainIp(m[2]) };
  m = /maximum authentication attempts exceeded for (?:invalid user )?(\S*) from (\S+)/.exec(text);
  if (m) return { type: 'fail', user: m[1], ip: plainIp(m[2]) };
  m = /authentication failure;.*rhost=(\S+)(?:\s+user=(\S+))?/.exec(text);
  if (m && /sshd/.test(text)) return { type: 'fail', user: m[2] || '', ip: plainIp(m[1]) };
  m = /Accepted (?:password|publickey|keyboard-interactive\/pam) for (\S+) from (\S+)/.exec(text);
  if (m) return { type: 'ok', user: m[1], ip: plainIp(m[2]) };
  return null;
}

/**
 * Follows the SSH log of the Homebridge machine: /var/log/auth.log when it can be read, otherwise the
 * system journal. Calls onAlert({ reason: 'failures' | 'outside', ip, user, count }).
 */
class LoginWatch {
  constructor({ onAlert, log, threshold = 3, windowMs = 10 * 60 * 1000, file = '/var/log/auth.log', journal = true }) {
    this.onAlert = onAlert;
    this.log = log;
    this.threshold = Math.max(1, threshold);
    this.windowMs = windowMs;
    this.file = file;
    this.journal = journal;
    this.fails = new Map(); // ip -> [times]
    this.alerted = new Map(); // ip -> time of the last alert
    this.status = 'starting';
  }

  start() {
    let readable = false;
    try { fs.accessSync(this.file, fs.constants.R_OK); readable = true; } catch (e) { /* not there or no permission */ }
    if (readable) this.followFile();
    else if (this.journal) this.followJournal();
    else this.status = 'unavailable';
  }

  stop() {
    this.stopped = true;
    clearInterval(this.fileTimer);
    if (this.child) { this.child.removeAllListeners(); this.child.kill(); }
    clearTimeout(this.retryTimer);
  }

  followFile() {
    this.status = 'auth.log';
    try { this.offset = fs.statSync(this.file).size; } catch (e) { this.offset = 0; }
    this.rest = '';
    this.fileTimer = setInterval(() => this.readFile(), 3000);
    if (this.fileTimer.unref) this.fileTimer.unref();
  }

  readFile() {
    let size;
    try { size = fs.statSync(this.file).size; } catch (e) { return; }
    if (size < this.offset) this.offset = 0; // the log was rotated
    if (size === this.offset) return;
    const fd = fs.openSync(this.file, 'r');
    try {
      const length = Math.min(size - this.offset, 1024 * 1024);
      const buf = Buffer.alloc(length);
      fs.readSync(fd, buf, 0, length, this.offset);
      this.offset += length;
      this.feed(buf.toString('utf8'));
    } finally { fs.closeSync(fd); }
  }

  followJournal() {
    let child;
    try {
      child = spawn('journalctl', ['-f', '-n', '0', '-o', 'cat', '-t', 'sshd', '-t', 'sshd-session'], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      this.status = 'unavailable';
      return;
    }
    this.child = child;
    this.status = 'journal';
    this.rest = '';
    child.on('error', () => { this.status = 'unavailable'; });
    child.stdout.on('data', (chunk) => this.feed(chunk.toString('utf8')));
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      // Without permission journalctl keeps running but only shows this user's own messages.
      if (/not seeing messages|permission|No journal files/i.test(text)) this.status = 'no-permission';
    });
    child.on('exit', () => {
      if (this.stopped || this.status === 'no-permission' || this.status === 'unavailable') return;
      this.retryTimer = setTimeout(() => this.followJournal(), 30000);
      if (this.retryTimer.unref) this.retryTimer.unref();
    });
  }

  feed(text) {
    const lines = (this.rest + text).split('\n');
    this.rest = lines.pop();
    for (const line of lines) {
      if (!/sshd/.test(line) && this.status === 'auth.log') continue;
      const ev = parseAuthLine(line);
      if (ev) this.event(ev);
    }
  }

  event(ev, now = Date.now()) {
    if (!ev.ip) return;
    if (ev.type === 'ok') {
      // A successful login from outside the home network: someone has the password.
      if (!isPrivateIp(ev.ip)) this.onAlert({ reason: 'outside', ip: ev.ip, user: ev.user, count: 1 });
      return;
    }
    const list = (this.fails.get(ev.ip) || []).filter((t) => now - t < this.windowMs);
    // The same failure is often reported twice (Invalid user + Failed password).
    if (list.length && now - list[list.length - 1] < 1500 && ev.user === this.lastUser) return;
    this.lastUser = ev.user;
    list.push(now);
    this.fails.set(ev.ip, list);
    if (list.length < this.threshold) return;
    if (this.alerted.has(ev.ip) && now - this.alerted.get(ev.ip) < 30 * 60 * 1000) return;
    this.alerted.set(ev.ip, now);
    this.onAlert({ reason: 'failures', ip: ev.ip, user: ev.user, count: list.length, outside: !isPrivateIp(ev.ip) });
  }
}

module.exports = {
  KINDS, NAMES, DEFAULT_TRAP_PORTS, ROUTER_CHECKS,
  randomMac, isPrivateIp, plainIp, ownAddresses, deviceEntries, DeviceGuard,
  sanitize, readRouterSecurity, compareRouter, Traps, parseAuthLine, LoginWatch,
};
