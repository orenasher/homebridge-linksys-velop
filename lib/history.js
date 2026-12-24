'use strict';

const fs = require('fs');
const path = require('path');

const DAY = 24 * 3600 * 1000;
const KEEP = 31 * DAY; // a month of history
const MERGE = 60 * 1000; // a drop shorter than this is not counted as a disconnect
const MAX_SPANS = 3000; // per device, as a safety net

/**
 * When each device on the network was connected, in its own file in the Homebridge
 * storage folder (linksys-velop-history.json), so the settings screen can draw it.
 *
 *   cover:   [[start, end], ...]  times the plugin was watching (end null = now)
 *   devices: { <router device ID>: { macs: [...], spans: [[start, end], ...] } }
 *            spans are the connected times; end null = still connected
 *
 * Time when Homebridge was not running is in neither, and shows as "no data".
 */
class ConnectionHistory {
  constructor(file, log) {
    this.file = file;
    this.log = log;
    this.data = { version: 1, cover: [], devices: {} };
    this.last = 0; // time of the last reading
    this.dirty = false;
    this.savedAt = 0;
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (parsed && Array.isArray(parsed.cover) && parsed.devices && typeof parsed.devices === 'object') {
        this.data = { version: 1, cover: parsed.cover, devices: parsed.devices, lastSeen: Number(parsed.lastSeen) || 0 };
      }
    } catch (e) {
      if (e.code !== 'ENOENT' && this.log) this.log.warn(`Could not read ${this.file}: ${e.message}`);
    }
    // Whatever was open when Homebridge stopped ends at the last time it was seen.
    const lastSeen = this.data.lastSeen || 0;
    this.closeAll(lastSeen);
    return this;
  }

  closeAll(at) {
    const end = (spans) => {
      const s = spans[spans.length - 1];
      if (s && s[1] === null) s[1] = Math.max(s[0], at);
    };
    end(this.data.cover);
    for (const d of Object.values(this.data.devices)) end(d.spans);
  }

  /**
   * Record one reading of the router's device list.
   *   gapMs: a pause between readings longer than this counts as "not watching"
   */
  update(list, now = Date.now(), gapMs = 120000) {
    const { cover, devices } = this.data;
    if (this.last && now - this.last > gapMs) this.closeAll(this.last); // Homebridge or the router was away
    const open = cover[cover.length - 1];
    if (!open || open[1] !== null) cover.push([now, null]);
    const seen = new Set();
    for (const d of Array.isArray(list) ? list : []) {
      if (!d || !d.deviceID || d.nodeType || d.isAuthority) continue;
      seen.add(d.deviceID);
      const online = Array.isArray(d.connections) && d.connections.length > 0;
      let rec = devices[d.deviceID];
      if (!rec) {
        if (!online) continue; // nothing to tell about a device never seen connected
        rec = devices[d.deviceID] = { macs: [], spans: [] };
        this.dirty = true;
      }
      const macs = [...new Set([...(d.knownInterfaces || []), ...(d.connections || [])].map((i) => String(i.macAddress || '').toUpperCase()).filter(Boolean))];
      if (macs.join() !== rec.macs.join()) { rec.macs = macs; this.dirty = true; }
      const last = rec.spans[rec.spans.length - 1];
      if (online) {
        if (last && last[1] === null) continue;
        if (last && now - last[1] < MERGE) last[1] = null; // a short drop: carry on the same span
        else rec.spans.push([now, null]);
        this.dirty = true;
      } else if (last && last[1] === null) {
        last[1] = now;
        this.dirty = true;
      }
    }
    // A device that left the router's list is no longer connected.
    for (const [id, rec] of Object.entries(devices)) {
      const last = rec.spans[rec.spans.length - 1];
      if (!seen.has(id) && last && last[1] === null) { last[1] = now; this.dirty = true; }
    }
    this.last = now;
    this.data.lastSeen = now;
    this.prune(now);
  }

  prune(now) {
    const from = now - KEEP;
    const cut = (spans) => {
      while (spans.length && spans[0][1] !== null && spans[0][1] < from) spans.shift();
      while (spans.length > MAX_SPANS) spans.shift();
    };
    cut(this.data.cover);
    for (const [id, rec] of Object.entries(this.data.devices)) {
      cut(rec.spans);
      if (!rec.spans.length) delete this.data.devices[id];
    }
  }

  /** Write changes at most every few minutes (it is a small SD card on most Raspberry Pis), or right away with force. */
  save(force = false, now = Date.now(), everyMs = 5 * 60 * 1000) {
    if (!force && !(this.dirty && now - this.savedAt >= everyMs) && now - this.savedAt < 30 * 60 * 1000) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
      this.dirty = false;
      this.savedAt = now;
    } catch (e) {
      if (this.log) this.log.warn(`Could not save ${this.file}: ${e.message}`);
    }
  }
}

/** Connected time within [from, to), from a list of spans. */
function within(spans, from, to, now = Date.now()) {
  let total = 0;
  for (const [a, b] of spans || []) {
    const end = b === null ? now : b;
    total += Math.max(0, Math.min(end, to) - Math.max(a, from));
  }
  return total;
}

module.exports = { ConnectionHistory, within, DAY };
