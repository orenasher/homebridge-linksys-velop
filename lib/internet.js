'use strict';

const net = require('net');

// Well-known, always-on public servers. The internet counts as up when any one of them answers.
const DEFAULT_TARGETS = ['1.1.1.1:443', '8.8.8.8:443', '9.9.9.9:443', '208.67.222.222:443'];

function parseTarget(text) {
  const m = /^\s*([^\s:]+|\[[^\]]+\]):(\d{1,5})\s*$/.exec(String(text || ''));
  if (!m) return null;
  const port = Number(m[2]);
  return port > 0 && port < 65536 ? { host: m[1].replace(/^\[|\]$/g, ''), port } : null;
}

/** True when a TCP connection to host:port opens within the timeout. */
function reach({ host, port }, timeout) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeout, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** True as soon as any target answers; false when none does. */
function probe(targets, timeout = 4000) {
  return new Promise((resolve) => {
    let left = targets.length;
    let settled = false;
    if (!left) { resolve(false); return; }
    for (const target of targets) {
      reach(target, timeout).then((ok) => {
        if (settled) return;
        if (ok) { settled = true; resolve(true); } else if (--left === 0) { settled = true; resolve(false); }
      });
    }
  });
}

/**
 * Watches the internet connection and reports when it goes down and comes back.
 *   check:   async () => boolean, is the internet reachable now
 *   onChange(online, outage): called on every change after the first check
 * A failure is confirmed by two more checks a few seconds apart before it counts,
 * so a single lost packet does not set off an alert.
 */
class InternetWatch {
  constructor({ check, onChange, intervalMs = 30000, confirmMs = 5000, confirmations = 2 }) {
    this.check = check;
    this.onChange = onChange;
    this.intervalMs = intervalMs;
    this.confirmMs = confirmMs;
    this.confirmations = confirmations;
    this.online = null; // unknown until the first check
    this.stopped = false;
  }

  start() { this.tick(); }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  later(fn, ms) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(fn, ms);
    if (this.timer.unref) this.timer.unref();
  }

  async tick() {
    if (this.stopped) return;
    const firstFailure = Date.now();
    let ok = await this.safeCheck();
    // Going down: make sure before reporting it.
    for (let i = 0; !ok && this.online !== false && i < this.confirmations && !this.stopped; i++) {
      await new Promise((r) => { this.later(r, this.confirmMs); });
      ok = await this.safeCheck();
    }
    if (this.stopped) return;
    if (ok !== this.online) {
      const was = this.online;
      this.online = ok;
      try { await this.onChange(ok, { since: ok ? Date.now() : firstFailure, first: was === null }); } catch (e) { /* reported by the caller */ }
    }
    this.later(() => this.tick(), this.intervalMs);
  }

  async safeCheck() {
    try { return !!(await this.check()); } catch (e) { return false; }
  }
}

module.exports = { DEFAULT_TARGETS, parseTarget, probe, InternetWatch };
