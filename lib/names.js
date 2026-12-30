'use strict';

const fs = require('fs');
const path = require('path');

/**
 * The names given to devices on the router, remembered by MAC address in
 * linksys-velop-names.json (Homebridge storage folder), so a name the router
 * loses can be written back. The settings screen writes to the same file when a
 * device is renamed there, so clearing a name on purpose is remembered too.
 */
class NameMemory {
  constructor(file, log) {
    this.file = file;
    this.log = log;
    this.missing = new Map(); // device ID -> polls in a row without a name
    this.tried = new Map(); // device ID -> time of the last write-back
  }

  read() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return data && typeof data.names === 'object' && data.names ? data.names : {};
    } catch (e) {
      return {};
    }
  }

  write(names) {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, names }, null, 1));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      if (this.log) this.log.warn(`Could not save ${this.file}: ${e.message}`);
    }
  }

  /**
   * Look at one reading of the router's device list: remember new names, and
   * return the devices whose name is gone, as [{ deviceID, name, macs }].
   */
  check(list, now = Date.now()) {
    const names = this.read();
    let changed = false;
    const restore = [];
    for (const d of Array.isArray(list) ? list : []) {
      if (!d || !d.deviceID || d.nodeType || d.isAuthority) continue;
      const macs = macsOf(d);
      if (!macs.length) continue;
      const own = (d.properties || []).find((p) => p.name === 'userDeviceName' && String(p.value || '').trim());
      if (own) {
        this.missing.delete(d.deviceID);
        const name = String(own.value).trim();
        for (const mac of macs) {
          if (!names[mac] || names[mac].name !== name) { names[mac] = { name, at: now }; changed = true; }
        }
        continue;
      }
      const known = macs.map((m) => names[m]).find((n) => n && n.name);
      if (!known) continue;
      // Wait for a second reading without the name, so a half-filled record is not "fixed".
      const count = (this.missing.get(d.deviceID) || 0) + 1;
      this.missing.set(d.deviceID, count);
      if (count < 2) continue;
      if (this.tried.has(d.deviceID) && now - this.tried.get(d.deviceID) < 3600 * 1000) continue; // at most once an hour
      this.tried.set(d.deviceID, now);
      restore.push({ deviceID: d.deviceID, name: known.name, macs });
    }
    if (changed) this.write(names);
    return restore;
  }
}

function macsOf(d) {
  return [...new Set([...(d.knownInterfaces || []), ...(d.connections || [])]
    .map((i) => String(i.macAddress || '').toUpperCase()).filter((m) => /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(m)))];
}

/** Called by the settings screen after a rename: remember the new name, or forget it when cleared. */
function rememberName(file, macs, name) {
  let names = {};
  try { names = JSON.parse(fs.readFileSync(file, 'utf8')).names || {}; } catch (e) { /* new file */ }
  for (const mac of macs || []) {
    const key = String(mac).toUpperCase();
    if (name) names[key] = { name, at: Date.now() }; else delete names[key];
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, names }, null, 1));
}

module.exports = { NameMemory, rememberName };
