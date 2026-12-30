'use strict';

// Security alerts. Four independent checks, each with its own sensor in Apple Home:
//   unknown - a device the plugin has never seen joins the network
//   scan    - something on the network knocks on a decoy port (trap) on the Homebridge machine
//   login   - repeated failed SSH logins to the Homebridge machine, or a login from outside the home
//   router  - a security setting on the router changes (port forwarding, DMZ, UPnP, firewall, DNS, Wi-Fi...)

const fs = require('fs');
const net = require('net');
const os = require('os');
const dgram = require('dgram');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const { normMac } = require('./parental');

const KINDS = ['unknown', 'scan', 'login', 'router', 'spoof', 'dhcp', 'firmware', 'uiLogin', 'malware'];

const NAMES = {
  en: {
    title: 'Security', unknown: 'Unknown Device', scan: 'Network Scan', login: 'Login Attempt', router: 'Router Settings Changed',
    spoof: 'Router Impersonation', dhcp: 'Rogue DHCP Server', firmware: 'Router Update Available', uiLogin: 'Homebridge UI Login', malware: 'Dangerous Site',
  },
  he: {
    title: 'אבטחה', unknown: 'מכשיר לא מוכר', scan: 'סריקת רשת', login: 'ניסיון התחברות', router: 'שינוי בהגדרות הראוטר',
    spoof: 'התחזות לראוטר', dhcp: 'שרת DHCP זר', firmware: 'עדכון לראוטר', uiLogin: 'כניסה ל Homebridge UI', malware: 'אתר מסוכן',
  },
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
  { key: 'updatePolicy', group: 'updates', actions: ['firmwareupdate/GetFirmwareUpdateSettings'] },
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
    } else if (group === 'updates') {
      const auto = (o) => /auto/i.test(String((o && (o.updatePolicy || o.autoUpdatePolicy)) || ''));
      kind = auto(a) && !auto(b) ? 'updatesOff' : 'updates';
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


// ------------------------------------------------------------------ following a log file

/** Calls onLine for every line added to a file after start(). Survives log rotation. */
class FileTail {
  constructor(file, onLine, intervalMs = 3000) {
    this.file = file;
    this.onLine = onLine;
    this.intervalMs = intervalMs;
    this.rest = '';
  }

  start() {
    try { fs.accessSync(this.file, fs.constants.R_OK); } catch (e) { return false; }
    try { this.offset = fs.statSync(this.file).size; } catch (e) { this.offset = 0; }
    this.timer = setInterval(() => this.read(), this.intervalMs);
    if (this.timer.unref) this.timer.unref();
    return true;
  }

  stop() { clearInterval(this.timer); }

  read() {
    let size;
    try { size = fs.statSync(this.file).size; } catch (e) { return; }
    if (size < this.offset) this.offset = 0;
    if (size === this.offset) return;
    let fd;
    try {
      fd = fs.openSync(this.file, 'r');
      const length = Math.min(size - this.offset, 1024 * 1024);
      const buf = Buffer.alloc(length);
      fs.readSync(fd, buf, 0, length, this.offset);
      this.offset += length;
      const lines = (this.rest + buf.toString('utf8')).split('\n');
      this.rest = lines.pop();
      lines.forEach((l) => this.onLine(l));
    } catch (e) { /* try again next time */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  }
}

// ------------------------------------------------------------------ Homebridge UI logins

/**
 * Follows the Homebridge log for the messages the Homebridge UI writes on a wrong password
 * ("Failed login attempt.") and when it locks a user out ("Too many failed login attempts for 'x'").
 * The UI does not log the address of whoever tried.
 */
class UiLoginWatch {
  constructor({ file, onAlert, threshold = 3, windowMs = 10 * 60 * 1000 }) {
    this.file = file;
    this.onAlert = onAlert;
    this.threshold = Math.max(1, threshold);
    this.windowMs = windowMs;
    this.fails = [];
    this.lastAlert = 0;
    this.status = 'starting';
  }

  start() {
    this.tail = new FileTail(this.file, (line) => this.line(line));
    this.status = this.tail.start() ? 'watching' : 'unavailable';
  }

  stop() { if (this.tail) this.tail.stop(); }

  line(text, now = Date.now()) {
    const lock = /Too many failed login attempts for '([^']*)'/.exec(text);
    if (lock) {
      this.lastAlert = now;
      this.onAlert({ reason: 'lockout', user: lock[1] });
      return;
    }
    if (!/Failed login attempt/.test(text)) return;
    this.fails = this.fails.filter((t) => now - t < this.windowMs);
    this.fails.push(now);
    if (this.fails.length < this.threshold) return;
    if (this.lastAlert && now - this.lastAlert < 30 * 60 * 1000) return;
    this.lastAlert = now;
    this.onAlert({ reason: 'failures', count: this.fails.length });
  }
}

// ------------------------------------------------------------------ router impersonation (ARP)

/** The neighbour table of this machine: IPv4 address -> MAC, complete entries only. */
function readArp(file = '/proc/net/arp') {
  const table = new Map();
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return null; }
  for (const line of text.split('\n').slice(1)) {
    const [ip, , flags, mac] = line.trim().split(/\s+/);
    if (!ip || !mac || flags === '0x0' || /^0{2}(:0{2}){5}$/.test(mac)) continue;
    const m = normMac(mac);
    if (m) table.set(ip, m);
  }
  return table;
}

// ------------------------------------------------------------------ rogue DHCP

function ipv4(n) {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function ipNumber(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim());
  if (!m || m.slice(1).some((x) => Number(x) > 255)) return null;
  return m.slice(1).reduce((n, x) => n * 256 + Number(x), 0);
}

function sameSubnet(ip, routerIp, bits) {
  const a = ipNumber(ip);
  const b = ipNumber(routerIp);
  if (a === null || b === null || !(bits >= 1 && bits <= 32)) return true;
  const size = 2 ** (32 - bits);
  return Math.floor(a / size) === Math.floor(b / size);
}

/** A DHCPDISCOVER asking for an offer. Nothing is leased: no request ever follows. */
function dhcpDiscover(mac, xid) {
  const buf = Buffer.alloc(244 + 8);
  buf[0] = 1; buf[1] = 1; buf[2] = 6; buf[3] = 0; // request, Ethernet, 6-byte address
  buf.writeUInt32BE(xid >>> 0, 4);
  buf.writeUInt16BE(0x8000, 10); // answer by broadcast
  Buffer.from(String(mac).replace(/[^0-9a-f]/gi, ''), 'hex').copy(buf, 28, 0, 6);
  buf.writeUInt32BE(0x63825363, 236); // magic cookie
  Buffer.from([53, 1, 1, 55, 3, 1, 3, 54, 255]).copy(buf, 240);
  return buf.subarray(0, 249);
}

function parseDhcp(buf) {
  if (!buf || buf.length < 240 || buf.readUInt32BE(236) !== 0x63825363) return null;
  const out = { op: buf[0], xid: buf.readUInt32BE(4), yiaddr: ipv4(buf.readUInt32BE(16)), type: 0, server: '' };
  let i = 240;
  while (i < buf.length) {
    const code = buf[i];
    if (code === 255) break;
    if (code === 0) { i++; continue; }
    const len = buf[i + 1];
    const val = buf.subarray(i + 2, i + 2 + len);
    if (code === 53 && len >= 1) out.type = val[0];
    if (code === 54 && len === 4) out.server = ipv4(val.readUInt32BE(0));
    i += 2 + len;
  }
  return out;
}

/**
 * Broadcasts a DHCP discover and collects the offers for a few seconds.
 * Needs permission to use port 68; returns { error: code } without it.
 */
function probeDhcp({ mac, timeoutMs = 4000, port = 68, target = '255.255.255.255', targetPort = 67, bind = '0.0.0.0' }) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const xid = Math.floor(Math.random() * 0xffffffff);
    const offers = [];
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      try { socket.close(); } catch (e) { /* closed */ }
      resolve(result);
    };
    socket.on('error', (e) => finish({ error: e.code || 'ERROR', offers }));
    socket.on('message', (msg, rinfo) => {
      const p = parseDhcp(msg);
      if (p && p.op === 2 && p.xid === xid && p.type === 2) offers.push({ server: p.server || rinfo.address, from: rinfo.address, ip: p.yiaddr });
    });
    socket.bind({ port, address: bind }, () => {
      try { socket.setBroadcast(true); } catch (e) { /* not needed for the tests */ }
      socket.send(dhcpDiscover(mac, xid), targetPort, target, (e) => { if (e) finish({ error: e.code || 'ERROR', offers }); });
      setTimeout(() => finish({ offers }), timeoutMs);
    });
  });
}

/** This machine's network card on the router's network: { address, mac, bits }. */
function lanInterface(routerIp) {
  for (const list of Object.values(os.networkInterfaces() || {})) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' && i.family !== 4) continue;
      if (i.internal || !i.mac || /^0{2}(:0{2}){5}$/.test(i.mac)) continue;
      const bits = String(i.netmask || '').split('.').reduce((n, x) => n + (Number(x) >>> 0).toString(2).replace(/0/g, '').length, 0);
      if (sameSubnet(i.address, routerIp, bits || 24)) return { address: i.address, mac: normMac(i.mac), bits };
    }
  }
  return null;
}

// ------------------------------------------------------------------ firmware

/** Updates the router (or each mesh node) says are waiting: [{ node, version }]. */
function firmwareUpdates(output) {
  const list = Array.isArray(output && output.firmwareUpdateStatus) ? output.firmwareUpdateStatus : [output || {}];
  const out = [];
  for (const s of list) {
    const u = s && s.availableUpdate;
    if (u) out.push({ node: s.deviceUUID || '', version: String(u.firmwareVersion || u.version || '') });
  }
  return out;
}

// ------------------------------------------------------------------ dangerous sites (AdGuard Home / Pi-hole)

/** Block lists whose name says they are about security rather than ads. */
const SECURITY_LIST = /malware|malicious|phish|threat|security|ransom|scam|abuse|urlhaus|c2|command.?and.?control|botnet|crypto.?jack|fraud|stalkerware|spyware|exploit|dangerous|badware|hagezi.*tif|threat.?intel/i;

function httpJson(method, url, { headers = {}, body, timeout = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error('Not a valid address')); return; } // never the address itself: it can hold a password
    const lib = u.protocol === 'https:' ? https : http;
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = lib.request(u, {
      method, timeout,
      // A DNS filter at home usually has a self-made certificate.
      rejectUnauthorized: !isPrivateIp(u.hostname) && u.hostname !== 'localhost',
      headers: { Accept: 'application/json', ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode === 401 || res.statusCode === 403) { const e = new Error('The password was not accepted'); e.code = 'AUTH'; reject(e); return; }
        if (res.statusCode >= 400) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
        try { resolve(text ? JSON.parse(text) : {}); } catch (e) { reject(new Error('The answer is not JSON. Is this the right address?')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('No answer')));
    req.on('error', (e) => reject(e));
    req.end(data);
  });
}

/**
 * Reads the blocked queries of an AdGuard Home or Pi-hole (v6) and reports the ones blocked by a security
 * list (malware, phishing, scams...) or by AdGuard's own Browsing Security. A device that tries to reach such
 * a site may already be infected, or someone clicked a bad link.
 */
class DnsWatch {
  constructor({ type, url, username, password, now = Date.now() }) {
    this.type = type;
    this.base = String(url || '').trim().replace(/\/+$/, '').replace(/\/admin$/, '');
    if (this.base && !/^https?:\/\//i.test(this.base)) this.base = `http://${this.base}`;
    this.username = username || '';
    this.password = password || '';
    this.since = now;
    this.names = null;
    this.namesAt = 0;
  }

  async poll(now = Date.now()) {
    const hits = this.type === 'pihole' ? await this.pihole(now) : await this.adguard(now);
    return hits;
  }

  async adguard(now) {
    const headers = this.username || this.password
      ? { Authorization: `Basic ${Buffer.from(`${this.username}:${this.password}`).toString('base64')}` } : {};
    if (!this.names || now - this.namesAt > 3600 * 1000) {
      const st = await httpJson('GET', `${this.base}/control/filtering/status`, { headers });
      this.names = new Map([...(st.filters || []), ...(st.whitelist_filters || [])].map((f) => [f.id, `${f.name || ''} ${f.url || ''}`]));
      this.namesAt = now;
    }
    const q = await httpJson('GET', `${this.base}/control/querylog?limit=500&response_status=blocked`, { headers });
    const hits = [];
    let newest = this.since;
    for (const e of Array.isArray(q.data) ? q.data : []) {
      const time = Date.parse(e.time);
      if (!Number.isFinite(time) || time <= this.since) continue;
      newest = Math.max(newest, time);
      const lists = (e.rules || []).map((r) => this.names.get(r.filter_list_id) || '').filter(Boolean);
      let list = '';
      if (/SafeBrowsing/i.test(e.reason || '')) list = 'AdGuard Browsing Security';
      else list = lists.find((n) => SECURITY_LIST.test(n)) || '';
      if (!list) continue;
      hits.push({
        time, ip: plainIp(e.client), client: (e.client_info && e.client_info.name) || '',
        domain: (e.question && e.question.name) || '', list: list.trim().split(/\s+https?:/)[0],
      });
    }
    this.since = newest;
    return hits;
  }

  async pihole(now) {
    const call = async (path) => {
      if (this.sid === undefined) await this.piholeLogin();
      try {
        return await httpJson('GET', `${this.base}${path}`, { headers: this.sid ? { 'X-FTL-SID': this.sid } : {} });
      } catch (e) {
        if (e.code !== 'AUTH') throw e;
        await this.piholeLogin(); // the session ran out
        return httpJson('GET', `${this.base}${path}`, { headers: this.sid ? { 'X-FTL-SID': this.sid } : {} });
      }
    };
    if (!this.names || now - this.namesAt > 3600 * 1000) {
      const l = await call('/api/lists');
      this.names = new Map((l.lists || []).map((x) => [x.id, `${x.comment || ''} ${x.address || ''}`]));
      this.namesAt = now;
    }
    const q = await call(`/api/queries?from=${Math.floor(this.since / 1000)}&length=1000`);
    const hits = [];
    let newest = this.since;
    for (const e of Array.isArray(q.queries) ? q.queries : []) {
      const time = Math.round(Number(e.time) * 1000);
      if (!Number.isFinite(time) || time <= this.since) continue;
      newest = Math.max(newest, time);
      if (e.list_id == null) continue;
      const list = this.names.get(e.list_id) || '';
      if (!SECURITY_LIST.test(list)) continue;
      const client = e.client || {};
      hits.push({ time, ip: plainIp(client.ip || ''), client: client.name || '', domain: e.domain || '', list: list.trim().split(/\s+https?:/)[0] || list.trim() });
    }
    this.since = newest;
    return hits;
  }

  async piholeLogin() {
    if (!this.password) { this.sid = null; return; }
    const r = await httpJson('POST', `${this.base}/api/auth`, { body: { password: this.password } });
    const session = r.session || {};
    if (!session.valid) { const e = new Error('The Pi-hole password was not accepted'); e.code = 'AUTH'; throw e; }
    this.sid = session.sid || null;
  }
}

module.exports = {
  KINDS, NAMES, DEFAULT_TRAP_PORTS, ROUTER_CHECKS,
  randomMac, isPrivateIp, plainIp, ownAddresses, deviceEntries, DeviceGuard,
  sanitize, readRouterSecurity, compareRouter, Traps, parseAuthLine, LoginWatch,
  FileTail, UiLoginWatch, readArp, dhcpDiscover, parseDhcp, probeDhcp, lanInterface, sameSubnet, firmwareUpdates,
  SECURITY_LIST, DnsWatch, httpJson,
};
