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
    return readNames(this.file, this.log);
  }

  write(names) {
    try {
      writeNames(this.file, names);
    } catch (e) {
      if (this.log) this.log.warn(`Could not save ${this.file}: ${e.message}`);
    }
  }

  /**
   * Look at one reading of the router's device list: remember new names, and
   * return the devices whose name is gone, as [{ deviceID, name, macs }].
   * `readAt` is when the reading was started: a name that was changed or cleared in the
   * settings screen after that is newer than the reading, and must not be overwritten.
   */
  check(list, now = Date.now(), readAt = now) {
    const names = this.read();
    if (!names) return []; // could not be read right now: try again at the next reading
    let changed = false;
    const restore = [];
    for (const d of Array.isArray(list) ? list : []) {
      if (!d || !d.deviceID || d.nodeType || d.isAuthority) continue;
      const macs = macsOf(d);
      if (!macs.length) continue;
      if (macs.some((m) => names[m] && names[m].at > readAt)) { this.missing.delete(d.deviceID); continue; }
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

/** The saved names, {} when there are none yet, or null when the file can't be read right now. */
function readNames(file, log) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return e.code === 'ENOENT' ? {} : null;
  }
  try {
    const data = JSON.parse(text);
    return data && typeof data.names === 'object' && data.names ? data.names : {};
  } catch (e) {
    // Damaged: keep a copy instead of writing over it, and start again.
    try { fs.renameSync(file, `${file}.damaged`); } catch (err) { return null; }
    if (log) log.warn(`${file} was damaged. It was kept as ${path.basename(file)}.damaged, and the names are collected again.`);
    return {};
  }
}

/** Written to a file of its own first, so the plugin and the settings screen never see half a file. */
function writeNames(file, names) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, names }, null, 1));
  fs.renameSync(tmp, file);
}

/** Called by the settings screen after a rename: remember the new name, or that it was cleared on purpose. */
function rememberName(file, macs, name) {
  const names = readNames(file);
  if (!names) throw new Error('the saved names could not be read');
  for (const mac of macs || []) names[String(mac).toUpperCase()] = { name: name || '', at: Date.now() };
  writeNames(file, names);
}

module.exports = { NameMemory, rememberName };
