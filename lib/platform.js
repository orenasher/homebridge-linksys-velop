'use strict';

const fs = require('fs');
const path = require('path');
const { JnapClient, ACTIONS } = require('./jnap');
const { Store } = require('./store');
const { ConnectionHistory } = require('./history');
const { NameMemory } = require('./names');
const { DEFAULT_TARGETS, parseTarget, probe, InternetWatch } = require('./internet');
const { runSpeedTest, speedHistory, unsupported } = require('./speedtest');
const { normMac, ruleMacs, deviceView, applyWeek } = require('./parental');
const {
  KINDS, NAMES, DEFAULT_TRAP_PORTS, DeviceGuard, readRouterSecurity, compareRouter, Traps, LoginWatch, isPrivateIp, ownAddresses,
  UiLoginWatch, readArp, probeDhcp, lanInterface, sameSubnet, firmwareUpdates, deviceEntries, DnsWatch,
} = require('./security');
const {
  openWeek, pausedWeek, nightlyWeek, windowWeek, combineWeeks, classify, equalWeeks, describe,
} = require('./schedule');

const PLUGIN_NAME = 'homebridge-linksys-velop';
const PLATFORM_NAME = 'LinksysVelop';
const REBOOT_ID = 'router-restart';
const INTERNET_ID = 'internet';
const SPEED_ID = 'speedtest';
const SECURITY_ID = 'security';

const DEFAULT_LABELS = { pause: 'Pause', schedule: 'Schedule', connected: 'Connected', restart: 'Restart Router', internet: 'Internet', speedtest: 'Speed Test', download: 'Download', upload: 'Upload',
};

/** HomeKit names may only contain letters, digits, spaces and apostrophes. */
function cleanName(text, fallback) {
  const out = String(text || '')
    .replace(/[^\p{L}\p{N} ']/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[ ']+|[ ']+$/g, '');
  return out || fallback;
}

function boolOr(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

class LinksysVelopPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.hap = api.hap;

    this.cached = new Map(); // UUID -> accessory restored from the Homebridge cache
    this.devices = new Map(); // id -> runtime device
    this.byMac = new Map(); // MAC -> entry of the router's device list
    this.settings = null; // last parental-control settings read from the router
    this.pending = []; // changes waiting to be written
    this.flushChain = Promise.resolve();
    this.writeSeq = 0;
    this.firstPollDone = false;
    this.reachable = null;
    this.stopped = false;

    if (!this.config.host || !this.config.password) {
      this.log.warn('Not configured yet: set the router address and admin password in the plugin settings.');
      this.disabled = true;
      return;
    }

    const c = this.config;
    this.pollMs = Math.min(3600, Math.max(5, Number(c.pollInterval) || 15)) * 1000;
    this.offlineDelayMs = Math.max(0, Number(c.offlineDelay) || 0) * 1000;
    this.batchMs = 250;
    this.setWaitMs = 5000;
    this.pauseMode = c.pauseSwitchMode === 'internet' ? 'internet' : 'pause';
    this.sensorType = ['occupancy', 'motion', 'contact'].includes(c.presenceSensorType) ? c.presenceSensorType : 'occupancy';
    this.labels = { ...DEFAULT_LABELS };
    for (const [key, value] of Object.entries(c.labels && typeof c.labels === 'object' ? c.labels : {})) {
      if (key in DEFAULT_LABELS && typeof value === 'string' && value.trim()) this.labels[key] = value.trim();
    }
    this.syncAppFlags = boolOr(c.syncAppFlags, true);
    this.single = c.grouping === 'single'; // everything inside one accessory (one tile in the Home app)
    this.knownNames = new Map(); // device id -> name it already has in HomeKit
    this.excluded = new Set((Array.isArray(c.exclude) ? c.exclude : []).map(normMac).filter(Boolean));

    try {
      this.defaultWeek = nightlyWeek(c.defaultPauseStart || '22:00', c.defaultPauseEnd || '06:00');
    } catch (e) {
      this.log.warn(`Default schedule ignored: ${e.message}. Using 22:00-06:00.`);
      this.defaultWeek = nightlyWeek('22:00', '06:00');
    }

    // Internet sensor: closed while the internet works, open while it is down.
    this.internetOn = boolOr(c.internetSensor, false);
    this.internetMs = Math.min(600, Math.max(1, Number(c.internetInterval) || 30)) * 1000;
    this.internetRestartMs = Math.max(0, Number(c.internetRestartMinutes) || 0) * 60 * 1000;
    this.internetTargets = (Array.isArray(c.internetTargets) && c.internetTargets.length ? c.internetTargets : DEFAULT_TARGETS)
      .map(parseTarget).filter(Boolean);

    // Speed test, run by the router: a switch to start it and two light sensors showing Mbit/s.
    this.speedOn = boolOr(c.speedTest, false);
    const hours = c.speedTestHours === undefined ? 12 : Number(c.speedTestHours);
    this.speedEveryMs = Number.isFinite(hours) && hours > 0 ? Math.max(1, hours) * 3600 * 1000 : 0;
    this.speedPollMs = 2000;

    // Security alerts: one sensor per kind of alert (see lib/security.js).
    this.secOn = boolOr(c.securityAlerts, false);
    const num = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) && value !== '' && value != null ? Number(value) : fallback));
    this.sec = {
      unknown: boolOr(c.securityUnknownDevices, true),
      guests: boolOr(c.securityGuests, true),
      scan: boolOr(c.securityTraps, true),
      ports: (Array.isArray(c.securityTrapPorts) && c.securityTrapPorts.length ? c.securityTrapPorts : DEFAULT_TRAP_PORTS)
        .map(Number).filter((p) => Number.isInteger(p) && p > 0 && p < 65536),
      login: boolOr(c.securityLogins, true),
      threshold: num(c.securityLoginThreshold, 3, 1, 50),
      router: boolOr(c.securityRouter, true),
      routerMs: num(c.securityRouterMinutes, 5, 1, 1440) * 60 * 1000,
      holdMs: num(c.securityHoldSeconds, 60, 5, 3600) * 1000,
      sensor: ['motion', 'contact', 'occupancy'].includes(c.securitySensorType) ? c.securitySensorType : 'motion',
      lang: c.securityLanguage === 'he' ? 'he' : 'en',
      authLog: c.securityAuthLog || '/var/log/auth.log',
      journal: c.securityJournal !== false,
      trapHost: c.securityTrapHost, // for the tests: listen on this address only, and count this machine's own connections
      spoof: boolOr(c.securitySpoof, true),
      arpFile: c.securityArpFile || '/proc/net/arp',
      dhcp: boolOr(c.securityDhcp, true),
      dhcpMs: num(c.securityDhcpMinutes, 15, 5, 1440) * 60 * 1000,
      dhcpTest: c.securityDhcpTest, // for the tests: { port, target, targetPort, bind, mac }
      firmware: boolOr(c.securityFirmware, true),
      uiLogin: boolOr(c.securityUiLogins, true),
      uiLog: c.securityHomebridgeLog || path.join(api.user.storagePath(), 'homebridge.log'),
      dns: ['adguard', 'pihole'].includes(c.securityDnsType) && c.securityDnsUrl
        ? { type: c.securityDnsType, url: c.securityDnsUrl, username: c.securityDnsUser, password: c.securityDnsPassword } : null,
      dnsMs: num(c.securityDnsSeconds, 60, 10, 3600) * 1000,
    };

    this.client = new JnapClient({
      host: c.host, port: c.port, username: c.username, password: c.password,
      timeout: (Number(c.timeout) || 10) * 1000,
    });
    this.store = new Store(path.join(api.user.storagePath(), 'linksys-velop.json'), log).load();
    // When each device was connected, for the charts on the settings screen.
    this.history = boolOr(c.connectionHistory, true)
      ? new ConnectionHistory(path.join(api.user.storagePath(), 'linksys-velop-history.json'), log).load() : null;
    // Names given on the router, remembered by MAC address and written back if the router loses one.
    this.names = boolOr(c.keepNames, false) ? new NameMemory(path.join(api.user.storagePath(), 'linksys-velop-names.json'), log) : null;

    api.on('didFinishLaunching', () => this.start());
    api.on('shutdown', () => this.stop());
  }

  // Called by Homebridge for every accessory it restored from its cache.
  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  start() {
    this.log.info(`Connecting to the Linksys router at ${this.client.host}`);
    this.setupReboot();
    this.setupInternet();
    this.setupSpeed();
    this.setupSecurity();
    // Wire up everything we already know about before the router answers, so a
    // switch flipped right after a restart is never silently ignored.
    for (const accessory of this.cached.values()) {
      const ctx = accessory.context || {};
      if (ctx.id) this.knownNames.set(ctx.id, accessory.displayName);
    }
    for (const accessory of this.cached.values()) {
      for (const [id, d] of Object.entries((accessory.context && accessory.context.devices) || {})) {
        if (d && d.name && (this.single || !this.knownNames.has(id))) this.knownNames.set(id, d.name);
      }
    }
    for (const w of this.wanted(null)) {
      if (this.knownNames.has(w.id) || w.cfg.name) this.addDevice(w); // the rest wait until the router tells us their names
    }
    this.loop();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.pollTimer);
    clearTimeout(this.flushTimer);
    clearTimeout(this.rebootTimer);
    if (this.internetWatch) this.internetWatch.stop();
    clearTimeout(this.internetRestartTimer);
    clearTimeout(this.speedTimer);
    this.stopSecurity();
    if (this.history) this.history.save(true);
  }

  // ---------------------------------------------------------------- polling

  async loop() {
    if (this.stopped) return;
    try {
      await this.poll();
      if (this.reachable === false) this.log.info('The router is reachable again.');
      this.reachable = true;
    } catch (e) {
      if (this.reachable !== false) this.log.warn(`${e.message} - will keep retrying.`);
      else this.log.debug(e.message);
      this.reachable = false;
      if (e.code === 'UNAUTHORIZED') { this.schedulePoll(Math.max(this.pollMs, 5 * 60 * 1000)); return; }
    }
    this.schedulePoll(this.pollMs);
  }

  schedulePoll(ms) {
    if (this.stopped) return;
    clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => this.loop(), ms);
    if (this.pollTimer.unref) this.pollTimer.unref();
  }

  async fetchAll() {
    const action = this.legacyDevices ? ACTIONS.GET_DEVICES_LEGACY : ACTIONS.GET_DEVICES;
    try {
      const [settings, list] = await this.client.transaction([{ action: ACTIONS.GET_PARENTAL }, { action }]);
      return { settings, list };
    } catch (e) {
      if (e.code === '_ErrorUnknownAction' && !this.legacyDevices) {
        this.legacyDevices = true; // older firmware without GetDevices3
        return this.fetchAll();
      }
      throw e;
    }
  }

  async poll() {
    const seq = this.writeSeq;
    const readAt = Date.now();
    const { settings, list } = await this.fetchAll();
    if (this.writing || seq !== this.writeSeq) return; // a change was written while we were reading
    if (this.history) {
      try {
        this.history.update(list && list.devices, Date.now(), Math.max(120000, 4 * this.pollMs));
        this.history.save();
      } catch (e) { this.log.debug(`Connection history: ${e.message}`); }
    }
    if (this.names) this.restoreNames(list && list.devices, readAt);
    this.indexDevices(list);
    this.settings = settings;
    this.reconcile();
    if (this.secOn) this.securityDevices(list);
    for (const dev of this.devices.values()) {
      this.observe(dev, settings, true);
      this.refresh(dev);
    }
    this.store.save();
  }

  indexDevices(list) {
    const byMac = new Map();
    for (const d of Array.isArray(list && list.devices) ? list.devices : []) {
      const online = Array.isArray(d.connections) && d.connections.length > 0;
      const macs = new Set();
      for (const i of d.knownInterfaces || []) macs.add(normMac(i.macAddress));
      for (const cn of d.connections || []) macs.add(normMac(cn.macAddress));
      for (const mac of macs) {
        if (!mac) continue;
        const prev = byMac.get(mac);
        if (!prev || (online && !prev.online)) byMac.set(mac, { device: d, online });
      }
    }
    this.byMac = byMac;
  }

  // ------------------------------------------------------ device discovery

  /**
   * The devices that should exist: the ones listed in the settings, plus every device
   * that has a parental-control rule on the router. Before the router has answered
   * (settings === null) the auto-discovered ones come from the accessory cache.
   */
  wanted(settings) {
    const list = [];
    const claimed = new Set();

    for (const cfg of Array.isArray(this.config.devices) ? this.config.devices : []) {
      const raw = Array.isArray(cfg && cfg.macs) ? cfg.macs : [cfg && cfg.mac];
      const macs = [...new Set(raw.map(normMac).filter(Boolean))].filter((m) => !claimed.has(m));
      if (!macs.length) {
        const blank = !cfg || (!cfg.name && !raw.some(Boolean));
        if (!settings && !blank) this.log.warn(`Device "${cfg.name || '?'}" in the settings has no valid MAC address - skipped.`);
        continue;
      }
      macs.forEach((m) => claimed.add(m));
      list.push({ id: macs[0], macs, cfg, auto: false });
    }
    if (!boolOr(this.config.autoDiscover, true)) return list;

    const groups = settings
      ? (Array.isArray(settings.rules) ? settings.rules : []).map(ruleMacs)
      : this.cachedAutoGroups();
    for (const group of groups) {
      const macs = group.filter((m) => !claimed.has(m) && !this.excluded.has(m));
      if (!macs.length) continue;
      macs.forEach((m) => claimed.add(m));
      list.push({ id: macs[0], macs, cfg: {}, auto: true });
    }
    return list;
  }

  /** The automatically added devices as remembered in the accessory cache (either tile layout). */
  cachedAutoGroups() {
    const groups = [];
    const add = (d) => { if (d && d.auto && Array.isArray(d.macs)) groups.push(d.macs.map(normMac).filter(Boolean)); };
    for (const accessory of this.cached.values()) {
      const ctx = accessory.context || {};
      const inGroup = Object.values(ctx.devices || {});
      if (this.single ? inGroup.length : !ctx.devices) (this.single ? inGroup : [ctx]).forEach(add);
    }
    if (!groups.length) {
      // First start after the layout was changed in the settings: use whatever the other layout remembered.
      for (const accessory of this.cached.values()) {
        const ctx = accessory.context || {};
        add(ctx);
        Object.values(ctx.devices || {}).forEach(add);
      }
    }
    return groups;
  }

  addDevice(w) {
    const dev = { ...w, paused: null, online: null, lastSeen: 0 };
    this.devices.set(dev.id, dev);
    this.setupDevice(dev);
    return dev;
  }

  /** Bring the accessories in line with the settings and the router. */
  reconcile() {
    const wanted = this.wanted(this.settings);
    for (const w of wanted) {
      const dev = this.devices.get(w.id);
      if (!dev) {
        this.addDevice(w);
      } else if (dev.macs.join() !== w.macs.join()) {
        dev.macs = w.macs;
        this.remember(dev);
      }
    }
    if (this.firstPollDone) return;
    this.firstPollDone = true;

    // Drop what is left over from an earlier configuration, or was removed in the Linksys app.
    const ids = new Set(wanted.map((w) => w.id));
    for (const id of [...this.devices.keys()]) if (!ids.has(id)) this.devices.delete(id);
    if (this.group) {
      // Inside the shared accessory, drop the switches of devices that are no longer wanted.
      for (const svc of [...this.group.services]) {
        const id = typeof svc.subtype === 'string' && svc.subtype.includes('|') ? svc.subtype.split('|')[0] : null;
        if (id && !this.devices.has(id)) {
          this.group.removeService(svc);
          delete this.group.context.names[svc.subtype];
        }
      }
      for (const id of Object.keys(this.group.context.devices)) if (!this.devices.has(id)) delete this.group.context.devices[id];
      this.api.updatePlatformAccessories([this.group]);
    }
    const keep = new Set([...this.devices.values()].map((d) => d.accessory.UUID));
    if (this.rebootAccessory) keep.add(this.rebootAccessory.UUID);
    if (this.internetAccessory) keep.add(this.internetAccessory.UUID);
    if (this.speedAccessory) keep.add(this.speedAccessory.UUID);
    if (this.securityAccessory) keep.add(this.securityAccessory.UUID);
    const stale = [...this.cached.values()].filter((a) => !keep.has(a.UUID));
    if (stale.length) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      stale.forEach((a) => { this.cached.delete(a.UUID); this.log.info(`Removed "${a.displayName}"`); });
    }
    this.log.info(`Router connected. Managing ${this.devices.size} device(s).`);
  }

  routerName(dev) {
    const entries = dev.macs.map((m) => this.byMac.get(m)).filter(Boolean).map((e) => e.device);
    for (const d of entries) {
      const p = (d.properties || []).find((x) => x.name === 'userDeviceName' && x.value);
      if (p) return p.value;
    }
    for (const d of entries) if (d.friendlyName) return d.friendlyName;
    return null;
  }

  feature(dev, key, globalKey) {
    return boolOr(dev.cfg[key], boolOr(this.config[globalKey], true));
  }

  /** Write down what is needed to bring the device back before the router answers after a restart. */
  remember(dev) {
    const ctx = dev.accessory.context;
    if (this.single) {
      ctx.devices[dev.id] = { macs: dev.macs, auto: dev.auto, name: dev.name };
    } else {
      ctx.id = dev.id;
      ctx.macs = dev.macs;
      ctx.auto = dev.auto;
    }
  }

  /** The one accessory that holds every switch and sensor when "one tile for everything" is chosen. */
  groupAccessory() {
    if (this.group) return this.group;
    const { Service, Characteristic } = this.hap;
    const uuid = this.hap.uuid.generate(`${PLUGIN_NAME}:group`);
    const name = cleanName(this.config.groupName || this.config.name, 'Linksys Velop');
    let accessory = this.cached.get(uuid);
    if (!accessory) {
      accessory = new this.api.platformAccessory(name, uuid);
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.cached.set(uuid, accessory);
    }
    accessory.context.devices = accessory.context.devices || {};
    accessory.context.names = accessory.context.names || {};
    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Linksys')
      .setCharacteristic(Characteristic.Model, 'Velop')
      .setCharacteristic(Characteristic.SerialNumber, 'devices');
    this.group = accessory;
    return accessory;
  }

  setupDevice(dev) {
    const { Service, Characteristic } = this.hap;
    const fallback = `Device ${dev.id.slice(-8).replace(/:/g, '')}`;
    const name = cleanName(dev.cfg.name || this.knownNames.get(dev.id) || this.routerName(dev), fallback);
    const sub = this.single ? `${dev.id}|` : ''; // keeps the devices apart inside the shared accessory
    let accessory;
    let isNew = false;
    if (this.single) {
      accessory = this.groupAccessory();
    } else {
      const uuid = this.hap.uuid.generate(`${PLUGIN_NAME}:device:${dev.id}`);
      accessory = this.cached.get(uuid);
      isNew = !accessory;
      if (isNew) accessory = new this.api.platformAccessory(name, uuid);
      const info = accessory.getService(Service.AccessoryInformation)
        .setCharacteristic(Characteristic.Manufacturer, 'Linksys')
        .setCharacteristic(Characteristic.Model, 'Velop client')
        .setCharacteristic(Characteristic.SerialNumber, dev.id);
      if (!isNew && accessory.displayName !== name) {
        // Renamed in the plugin settings.
        if (typeof accessory.updateDisplayName === 'function') accessory.updateDisplayName(name);
        else accessory.displayName = name;
        info.setCharacteristic(Characteristic.Name, name);
      }
    }
    dev.accessory = accessory;
    dev.name = name;
    dev.sub = sub;
    this.knownNames.set(dev.id, name);
    this.remember(dev);

    const pause = this.ensureService(accessory, Service.Switch, `${sub}pause`, `${name} ${this.labels.pause}`,
      this.feature(dev, 'pauseSwitch', 'pauseSwitches'));
    if (pause) {
      pause.getCharacteristic(Characteristic.On)
        .onGet(() => this.pauseValue(dev))
        .onSet((v) => this.change(dev, 'pause', this.pauseMode === 'internet' ? !v : !!v));
    }

    // Either the single Schedule switch (the schedule comes from the router), or one
    // switch for every schedule defined for this device in the settings.
    const named = this.namedSchedules(dev);
    const wantSwitches = this.feature(dev, 'scheduleSwitch', 'scheduleSwitches');
    dev.scheduleSwitches = wantSwitches;
    const schedule = this.ensureService(accessory, Service.Switch, `${sub}schedule`, `${name} ${this.labels.schedule}`,
      wantSwitches && !named.length);
    if (schedule) {
      schedule.getCharacteristic(Characteristic.On)
        .onGet(() => !!this.store.entry(dev.id).scheduleEnabled)
        .onSet((v) => this.change(dev, 'schedule', !!v));
    }
    const namedServices = new Map();
    for (const item of named) {
      const svc = this.ensureService(accessory, Service.Switch, `${sub}schedule:${item.id}`, `${name} ${item.label}`, wantSwitches);
      if (!svc) continue;
      namedServices.set(item.id, svc);
      svc.getCharacteristic(Characteristic.On)
        .onGet(() => this.scheduleOn(dev, item.id))
        .onSet((v) => this.change(dev, 'named', { id: item.id, on: !!v }));
    }
    const scheduleSub = `${sub}schedule:`;
    for (const svc of [...accessory.services]) {
      const type = svc.subtype;
      if (typeof type === 'string' && type.startsWith(scheduleSub) && !namedServices.has(type.slice(scheduleSub.length))) {
        accessory.removeService(svc);
        if (accessory.context.names) delete accessory.context.names[type];
      }
    }
    if (named.length) {
      const entry = this.store.entry(dev.id);
      const flags = {};
      for (const item of named) flags[item.id] = !entry.schedules || entry.schedules[item.id] !== false;
      entry.schedules = flags;
    }

    const types = { occupancy: Service.OccupancySensor, motion: Service.MotionSensor, contact: Service.ContactSensor };
    for (const [type, Type] of Object.entries(types)) {
      const wantedHere = type === this.sensorType && this.feature(dev, 'presenceSensor', 'presenceSensors');
      const svc = this.ensureService(accessory, Type, `${sub}presence`, `${name} ${this.labels.connected}`, wantedHere);
      if (svc) svc.getCharacteristic(this.presenceCharacteristic()).onGet(() => this.presenceValue(dev));
    }
    dev.services = { pause, schedule, named: namedServices };

    if (isNew) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.cached.set(accessory.UUID, accessory);
      this.log.info(`Added "${name}" (${dev.macs.join(', ')})`);
    } else {
      this.api.updatePlatformAccessories([accessory]);
    }
  }

  ensureService(accessory, Type, subtype, displayName, enabled) {
    const { Characteristic } = this.hap;
    const names = accessory.context.names || (accessory.context.names = {});
    let svc = accessory.getServiceById(Type, subtype);
    if (!enabled) {
      if (svc) accessory.removeService(svc);
      // Sensor types share one subtype, so only forget the name when no service uses it any more.
      if (!accessory.services.some((x) => x.subtype === subtype)) delete names[subtype];
      return null;
    }
    const setNames = () => {
      if (!Characteristic.ConfiguredName) return;
      // Gives each tile its own name in the Home app.
      svc.addOptionalCharacteristic(Characteristic.ConfiguredName);
      svc.setCharacteristic(Characteristic.ConfiguredName, displayName);
    };
    if (!svc) {
      if (accessory.services.length >= 99) { // HomeKit allows 100 services in one accessory
        if (!this.warnedFull) this.log.warn('Too many switches for a single tile. Choose "one tile per device" in the settings, or give some devices fewer tiles.');
        this.warnedFull = true;
        return null;
      }
      svc = accessory.addService(Type, displayName, subtype);
      setNames();
    } else if (names[subtype] && names[subtype] !== displayName) {
      // The name was changed in the plugin settings. A name changed in the Home app is left alone otherwise.
      svc.displayName = displayName;
      svc.setCharacteristic(Characteristic.Name, displayName);
      setNames();
    }
    names[subtype] = displayName;
    return svc;
  }

  /** The schedules defined for this device in the settings (empty = use the schedule found on the router). */
  namedSchedules(dev) {
    if (dev.named) return dev.named;
    const list = [];
    const used = new Set();
    const rows = Array.isArray(dev.cfg.schedules) ? dev.cfg.schedules : [];
    rows.forEach((row, i) => {
      if (!row || typeof row !== 'object' || (!row.start && !row.end)) return;
      const label = cleanName(row.name, `${this.labels.schedule} ${i + 1}`);
      try {
        const week = windowWeek(row.start, row.end, row.days);
        let id = String(row.id || row.name || i + 1).trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || String(i + 1);
        while (used.has(id)) id += '-2';
        used.add(id);
        list.push({ id, label, week });
      } catch (e) {
        this.log.warn(`${dev.name || dev.id}: schedule "${label}" ignored - ${e.message}`);
      }
    });
    dev.named = list;
    return list;
  }

  scheduleOn(dev, id) {
    if (!dev.scheduleSwitches) return true; // no switches: the schedules always apply
    const flags = this.store.entry(dev.id).schedules;
    return !flags || flags[id] !== false;
  }

  /** What the router should enforce for a device with its own schedules: every schedule that is switched on. */
  namedWeek(dev) {
    return combineWeeks(this.namedSchedules(dev).filter((item) => this.scheduleOn(dev, item.id)).map((item) => item.week));
  }

  // ------------------------------------------------------------ HomeKit state

  pauseValue(dev) {
    const paused = dev.paused === true;
    return this.pauseMode === 'internet' ? !paused : paused;
  }

  presenceCharacteristic() {
    const { Characteristic } = this.hap;
    if (this.sensorType === 'motion') return Characteristic.MotionDetected;
    if (this.sensorType === 'contact') return Characteristic.ContactSensorState;
    return Characteristic.OccupancyDetected;
  }

  presenceValue(dev) {
    const on = dev.online === true;
    if (this.sensorType === 'motion') return on;
    if (this.sensorType === 'contact') return on ? 0 : 1; // connected = contact detected (closed)
    return on ? 1 : 0;
  }

  /** Push the current state of a device to HomeKit. */
  refresh(dev) {
    const { Characteristic } = this.hap;
    const now = Date.now();
    const connected = dev.macs.some((m) => { const e = this.byMac.get(m); return e && e.online; });
    if (connected) dev.lastSeen = now;
    const online = connected || (this.offlineDelayMs > 0 && now - dev.lastSeen < this.offlineDelayMs);
    if (dev.online !== null && dev.online !== online) this.log.debug(`${dev.name}: ${online ? 'connected' : 'disconnected'}`);
    dev.online = online;

    const { pause, schedule, named } = dev.services;
    if (pause) pause.updateCharacteristic(Characteristic.On, this.pauseValue(dev));
    if (schedule) schedule.updateCharacteristic(Characteristic.On, !!this.store.entry(dev.id).scheduleEnabled);
    for (const [id, svc] of named) svc.updateCharacteristic(Characteristic.On, this.scheduleOn(dev, id));
    const presence = dev.accessory.services.find((s) => s.subtype === `${dev.sub}presence`);
    if (presence) presence.updateCharacteristic(this.presenceCharacteristic(), this.presenceValue(dev));
  }

  // ------------------------------------------------------- parental control

  overrideWeek(dev) {
    const { pauseStart, pauseEnd } = dev.cfg;
    if (!pauseStart && !pauseEnd) return null;
    if (dev.override === undefined) {
      try {
        dev.override = nightlyWeek(pauseStart, pauseEnd);
      } catch (e) {
        this.log.warn(`${dev.name}: schedule in the settings ignored - ${e.message}`);
        dev.override = null;
      }
    }
    return dev.override;
  }

  /** The schedule this device follows whenever its Schedule switch is on. */
  scheduleFor(dev) {
    const entry = this.store.entry(dev.id);
    const fixed = this.overrideWeek(dev);
    if (fixed) return fixed;
    if (classify(entry.schedule) !== 'scheduled') entry.schedule = this.defaultWeek;
    return entry.schedule;
  }

  /**
   * Learn the device's state from what the router reports (it may have been changed in the Linksys app).
   * `enforce`: for a device with its own schedules, put them back if the router has something else.
   */
  observe(dev, settings, enforce = false) {
    const entry = this.store.entry(dev.id);
    const view = deviceView(settings, dev.macs);
    const before = dev.paused;
    const named = this.namedSchedules(dev).length > 0;

    dev.paused = view.state === 'paused';
    if (before !== null && before !== dev.paused) this.log.info(`${dev.name}: ${dev.paused ? 'paused' : 'resumed'} (changed on the router)`);
    if (dev.paused || view.state === 'disabled') return;

    if (named) {
      const expected = this.namedWeek(dev);
      const matches = view.perMac.every((m) => equalWeeks(m.week || openWeek(), expected));
      if (matches) {
        dev.syncTries = 0;
      } else if (enforce) {
        dev.syncTries = (dev.syncTries || 0) + 1;
        if (dev.syncTries <= 2) {
          this.change(dev, 'sync').catch(() => {});
        } else if (dev.syncTries === 3) {
          this.log.warn(`${dev.name}: the router keeps a different schedule than the one set in the plugin settings.`);
        }
      }
      return;
    }

    if (view.scheduledWeek) {
      if (!this.overrideWeek(dev) && !equalWeeks(entry.schedule, view.scheduledWeek)) {
        entry.schedule = view.scheduledWeek;
        this.log.info(`${dev.name}: schedule saved (${describe(entry.schedule)})`);
      }
      entry.scheduleEnabled = true;
    } else if (view.state === 'open') {
      entry.scheduleEnabled = false;
    }
  }

  /** What a device goes back to when its pause ends. */
  resumeWeek(dev) {
    if (this.namedSchedules(dev).length) return this.namedWeek(dev);
    return this.store.entry(dev.id).scheduleEnabled ? this.scheduleFor(dev) : openWeek();
  }

  /** A switch was flipped in HomeKit. Changes arriving together (a scene) are written in one go. */
  change(dev, op, value) {
    const written = new Promise((resolve, reject) => {
      this.pending.push({ dev, op, value, resolve, reject });
      if (this.flushTimer) return;
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flushChain = this.flushChain.then(() => this.flush());
      }, this.batchMs);
    });
    // HomeKit gives up on a slow accessory. If the router takes long to apply the change,
    // answer HomeKit and let the next refresh show the real outcome.
    let timer;
    const patience = new Promise((resolve) => { timer = setTimeout(resolve, this.setWaitMs); });
    written.catch(() => {});
    return Promise.race([written, patience]).finally(() => clearTimeout(timer));
  }

  async flush() {
    const batch = this.pending.splice(0);
    if (!batch.length) return;
    this.writeSeq++;
    this.writing = true;
    try {
      // Always start from what the router has right now, so nothing set in the Linksys app is lost.
      let settings = await this.client.call(ACTIONS.GET_PARENTAL);
      for (const dev of this.devices.values()) this.observe(dev, settings);
      const original = JSON.stringify({ e: settings.isParentalControlEnabled, r: settings.rules });
      const wasEnabled = settings.isParentalControlEnabled !== false;
      const touched = new Map();

      for (const { dev, op, value } of batch) {
        const entry = this.store.entry(dev.id);
        let target = null;
        if (op === 'pause') {
          dev.paused = value;
          target = value ? pausedWeek() : this.resumeWeek(dev);
        } else if (op === 'schedule') {
          entry.scheduleEnabled = value;
          if (!dev.paused) target = value ? this.scheduleFor(dev) : openWeek();
        } else if (op === 'named') {
          entry.schedules = { ...(entry.schedules || {}), [value.id]: value.on };
          dev.syncTries = 0;
          if (!dev.paused) target = this.namedWeek(dev);
        } else if (op === 'sync') {
          if (!dev.paused) target = this.namedWeek(dev);
        }
        if (!target) continue;
        const next = applyWeek(settings, dev.macs, target);
        settings = { ...settings, ...next };
        touched.set(dev.id, { dev, target });
      }

      if (JSON.stringify({ e: settings.isParentalControlEnabled, r: settings.rules }) !== original) {
        await this.client.call(ACTIONS.SET_PARENTAL, {
          isParentalControlEnabled: settings.isParentalControlEnabled,
          rules: settings.rules,
        });
        if (!wasEnabled && settings.isParentalControlEnabled) this.log.warn('Parental Controls were switched off on the router - switched them on.');
      }
      this.settings = settings;
      this.store.save();
      for (const { dev, target } of touched.values()) this.log.info(`${dev.name}: ${describe(target)}`);
      for (const dev of this.devices.values()) this.refresh(dev);
      batch.forEach((b) => b.resolve());
      if (this.syncAppFlags) await this.syncFlags([...touched.values()]);
    } catch (e) {
      this.log.error(`Change failed: ${e.message}`);
      const { HapStatusError, HAPStatus } = this.hap;
      batch.forEach((b) => b.reject(new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE)));
    } finally {
      this.writing = false;
      this.writeSeq++;
      this.schedulePoll(2000); // confirm against the router shortly after
    }
  }

  /**
   * The Linksys app labels devices using two properties on the device record
   * ("showInPCList" and "blockAllManually"). Keep them in step so the app shows
   * the same thing as Apple Home. Purely cosmetic: failures are ignored.
   */
  async syncFlags(items) {
    for (const { dev, target } of items) {
      const kind = classify(target);
      for (const mac of dev.macs) {
        const entry = this.byMac.get(mac);
        const deviceID = entry && entry.device && entry.device.deviceID;
        if (!deviceID) continue;
        const props = new Map((entry.device.properties || []).map((p) => [p.name, p.value]));
        const modify = [];
        const remove = [];
        if (kind !== 'open' && props.get('showInPCList') !== 'true') modify.push({ name: 'showInPCList', value: 'true' });
        if (kind === 'paused' && props.get('blockAllManually') !== 'true') modify.push({ name: 'blockAllManually', value: 'true' });
        if (kind !== 'paused' && props.has('blockAllManually')) remove.push('blockAllManually');
        try {
          if (modify.length) await this.client.call(ACTIONS.SET_DEVICE_PROPERTIES, { deviceID, propertiesToModify: modify });
          if (remove.length) await this.client.call(ACTIONS.SET_DEVICE_PROPERTIES, { deviceID, propertiesToRemove: remove });
          // Keep our copy current so the next change does not have to wait for a poll.
          const names = new Set([...modify.map((m) => m.name), ...remove]);
          entry.device.properties = (entry.device.properties || []).filter((x) => !names.has(x.name)).concat(modify);
        } catch (e) {
          this.log.debug(`${dev.name}: could not update the Linksys app labels (${e.message})`);
        }
      }
    }
  }

  // ------------------------------------------------------------------ reboot

  setupReboot() {
    const { Service, Characteristic } = this.hap;
    const uuid = this.hap.uuid.generate(`${PLUGIN_NAME}:${REBOOT_ID}`);
    let accessory = this.cached.get(uuid);
    if (!boolOr(this.config.rebootSwitch, false)) return; // a leftover accessory is removed after the first poll

    const name = cleanName(this.labels.restart, DEFAULT_LABELS.restart);
    const isNew = !accessory;
    if (isNew) accessory = new this.api.platformAccessory(name, uuid);
    this.rebootAccessory = accessory;
    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Linksys')
      .setCharacteristic(Characteristic.Model, 'Velop')
      .setCharacteristic(Characteristic.SerialNumber, REBOOT_ID);
    const svc = this.ensureService(accessory, Service.Switch, 'restart', name, true);
    svc.getCharacteristic(Characteristic.On)
      .onGet(() => false)
      .onSet(async (v) => {
        if (!v) return;
        clearTimeout(this.rebootTimer);
        this.rebootTimer = setTimeout(() => svc.updateCharacteristic(Characteristic.On, false), 2000);
        try {
          await this.client.call(ACTIONS.REBOOT, {});
          this.log.warn('Restart command sent. The network will be down for a few minutes.');
        } catch (e) {
          this.log.error(`Restart failed: ${e.message}`);
          throw new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
        }
      });
    if (isNew) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.cached.set(uuid, accessory);
    }
  }
}

// ---------------------------------------------------------------- internet

const REASONS = {
  router: 'the router does not answer',
  wan: "the router's connection to the internet provider is down",
  internet: 'the router is connected to the provider, but the internet does not answer',
};

Object.assign(LinksysVelopPlatform.prototype, {
  setupInternet() {
    if (!this.internetOn) return; // a leftover accessory is removed after the first poll
    const { Service, Characteristic } = this.hap;
    const uuid = this.hap.uuid.generate(`${PLUGIN_NAME}:${INTERNET_ID}`);
    const name = cleanName(this.labels.internet, DEFAULT_LABELS.internet);
    let accessory = this.cached.get(uuid);
    const isNew = !accessory;
    if (isNew) accessory = new this.api.platformAccessory(name, uuid);
    this.internetAccessory = accessory;
    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Linksys')
      .setCharacteristic(Characteristic.Model, 'Velop')
      .setCharacteristic(Characteristic.SerialNumber, INTERNET_ID);
    const svc = this.ensureService(accessory, Service.ContactSensor, INTERNET_ID, name, true);
    this.internetService = svc;
    const outages = this.store.outages();
    const open = outages.length && !outages[outages.length - 1].end;
    // Until the first check, show what was last known.
    svc.getCharacteristic(Characteristic.ContactSensorState).updateValue(open ? 1 : 0);
    if (isNew) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.cached.set(uuid, accessory);
    }

    this.internetWatch = new InternetWatch({
      check: () => probe(this.internetTargets, Math.min(4000, this.internetMs)),
      onChange: (online, info) => this.internetChanged(online, info),
      intervalMs: this.internetMs,
      confirmMs: Math.min(5000, this.internetMs),
    });
    this.internetWatch.start();
  },

  async internetChanged(online, { since, first }) {
    const { Characteristic } = this.hap;
    this.internetService.updateCharacteristic(Characteristic.ContactSensorState, online ? 0 : 1);
    const outages = this.store.outages();
    const last = outages[outages.length - 1];
    clearTimeout(this.internetRestartTimer);
    if (online) {
      if (last && !last.end) {
        last.end = since;
        this.store.save();
        this.log.warn(`The internet is back after ${duration(last.end - last.start)}.`);
      } else if (first) {
        this.log.info('Internet sensor: the internet is up.');
      }
      return;
    }
    if (last && !last.end) return; // already counted (Homebridge restarted during the outage)
    const outage = { start: since, end: null, reason: await this.outageReason() };
    outages.push(outage);
    while (outages.length > 200) outages.shift();
    this.store.save();
    this.log.warn(`The internet is down: ${REASONS[outage.reason]}.`);
    if (this.internetRestartMs) {
      this.internetRestartTimer = setTimeout(() => this.restartForOutage(outage), this.internetRestartMs);
      if (this.internetRestartTimer.unref) this.internetRestartTimer.unref();
    }
  },

  /** Why the internet is down, as far as the router can tell. */
  async outageReason() {
    try {
      let status;
      try {
        status = await this.client.call(ACTIONS.GET_WAN_STATUS3);
      } catch (e) {
        if (e.code !== '_ErrorUnknownAction') throw e;
        status = await this.client.call(ACTIONS.GET_WAN_STATUS);
      }
      return status && status.wanStatus && status.wanStatus !== 'Connected' ? 'wan' : 'internet';
    } catch (e) {
      return e.code === 'UNAUTHORIZED' ? 'internet' : 'router';
    }
  },

  /** Restart the router once if an outage lasts long enough, as set in the settings. */
  async restartForOutage(outage) {
    if (this.stopped || outage.end || outage.restarted) return;
    outage.restarted = true;
    this.store.save();
    try {
      await this.client.call(ACTIONS.REBOOT, {});
      this.log.warn(`The internet has been down for ${duration(Date.now() - outage.start)}: restarting the router.`);
    } catch (e) {
      this.log.error(`Could not restart the router: ${e.message}`);
    }
  },
});

// ---------------------------------------------------------------- speed test

Object.assign(LinksysVelopPlatform.prototype, {
  setupSpeed() {
    if (!this.speedOn) return; // a leftover accessory is removed after the first poll
    const { Service, Characteristic } = this.hap;
    const uuid = this.hap.uuid.generate(`${PLUGIN_NAME}:${SPEED_ID}`);
    const name = cleanName(this.labels.speedtest, DEFAULT_LABELS.speedtest);
    let accessory = this.cached.get(uuid);
    const isNew = !accessory;
    if (isNew) accessory = new this.api.platformAccessory(name, uuid);
    this.speedAccessory = accessory;
    accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Linksys')
      .setCharacteristic(Characteristic.Model, 'Velop')
      .setCharacteristic(Characteristic.SerialNumber, SPEED_ID);

    const run = this.ensureService(accessory, Service.Switch, `${SPEED_ID}-run`, name, true);
    run.getCharacteristic(Characteristic.On)
      .onGet(() => !!this.speedRunning)
      .onSet((value) => {
        if (value) this.runSpeed('Apple Home');
        // A running test cannot be stopped: the switch goes off by itself when it is done.
        else if (this.speedRunning) setTimeout(() => run.updateCharacteristic(Characteristic.On, true), 100);
      });
    this.speedSwitch = run;
    this.speedDown = this.ensureService(accessory, Service.LightSensor, 'download', cleanName(this.labels.download, DEFAULT_LABELS.download), true);
    this.speedUp = this.ensureService(accessory, Service.LightSensor, 'upload', cleanName(this.labels.upload, DEFAULT_LABELS.upload), true);
    for (const svc of [this.speedDown, this.speedUp]) {
      const level = svc.getCharacteristic(Characteristic.CurrentAmbientLightLevel);
      if (!Number.isFinite(level.value) || level.value < 0.0001) level.updateValue(0.0001);
    }
    if (isNew) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.cached.set(uuid, accessory);
    }

    // Show the router's last result right away, then test on the schedule.
    speedHistory(this.client, 1).then((history) => {
      const last = history[0];
      if (last) this.showSpeed(last);
      if (!this.speedEveryMs) return;
      const due = last && last.time ? last.time + this.speedEveryMs - Date.now() : 0;
      this.scheduleSpeed(Math.max(2 * 60 * 1000, due));
    }).catch((e) => {
      if (unsupported(e)) {
        this.speedUnsupported = true;
        this.log.warn('Speed test: this router has no speed test (an older model or firmware).');
      } else if (this.speedEveryMs) {
        this.scheduleSpeed(10 * 60 * 1000);
      }
    });
  },

  scheduleSpeed(ms) {
    clearTimeout(this.speedTimer);
    if (this.stopped || !this.speedEveryMs) return;
    this.speedTimer = setTimeout(async () => {
      await this.runSpeed('schedule');
      this.scheduleSpeed(this.speedEveryMs);
    }, ms);
    if (this.speedTimer.unref) this.speedTimer.unref();
  },

  showSpeed(result) {
    if (!result || !result.ok) return;
    const { Characteristic } = this.hap;
    const lux = (v) => Math.min(100000, Math.max(0.0001, Number(v) || 0));
    this.speedDown.updateCharacteristic(Characteristic.CurrentAmbientLightLevel, lux(result.down));
    this.speedUp.updateCharacteristic(Characteristic.CurrentAmbientLightLevel, lux(result.up));
  },

  async runSpeed(by) {
    if (this.speedRunning || this.stopped) return;
    if (this.speedUnsupported) {
      this.log.warn('Speed test: this router has no speed test.');
      setTimeout(() => this.speedSwitch.updateCharacteristic(this.hap.Characteristic.On, false), 500);
      return;
    }
    const { Characteristic } = this.hap;
    this.speedRunning = true;
    this.speedSwitch.updateCharacteristic(Characteristic.On, true);
    this.log.info(`Speed test started (${by}). It takes about a minute.`);
    try {
      const { result } = await runSpeedTest(this.client, { pollMs: this.speedPollMs });
      if (result.ok) {
        this.showSpeed(result);
        this.log.info(`Speed test: ${result.down} Mbps download, ${result.up} Mbps upload${result.latency != null ? `, ${result.latency} ms latency` : ''}.`);
      } else {
        this.log.warn(`Speed test did not finish: ${result.exitCode || 'no result'}.`);
      }
    } catch (e) {
      if (unsupported(e)) {
        this.speedUnsupported = true;
        this.log.warn('Speed test: this router has no speed test (an older model or firmware).');
      } else {
        this.log.warn(`Speed test failed: ${e.message}`);
      }
    } finally {
      this.speedRunning = false;
      if (!this.stopped) this.speedSwitch.updateCharacteristic(Characteristic.On, false);
    }
  },
});


// ---------------------------------------------------------------- security

const ROUTER_TEXT = {
  ports: 'port forwarding changed', portsAdded: 'a port was opened to the internet (port forwarding)',
  dmz: 'DMZ settings changed', dmzOn: 'DMZ turned on: one device is fully open to the internet',
  firewall: 'firewall settings changed', firewallLowered: 'a firewall protection was turned off',
  upnp: 'UPnP settings changed', upnpOn: 'UPnP turned on: devices can open ports by themselves',
  management: 'router management settings changed', managementOn: 'remote management of the router turned on',
  dns: 'DNS servers changed', wifi: 'Wi-Fi settings changed', wifiOpen: 'a Wi-Fi network is now open, without a password',
  guest: 'guest network settings changed', wps: 'WPS settings changed', wpsOn: 'WPS turned on',
  updates: 'automatic update settings changed', updatesOff: 'automatic router updates turned off',
};

Object.assign(LinksysVelopPlatform.prototype, {
  setupSecurity() {
    if (!this.secOn) return; // a leftover accessory is removed after the first poll
    const { Service, Characteristic } = this.hap;
    const names = NAMES[this.sec.lang];
    const uuid = this.hap.uuid.generate(`${PLUGIN_NAME}:${SECURITY_ID}`);
    const name = cleanName(names.title, 'Security');
    let accessory = this.cached.get(uuid);
    const isNew = !accessory;
    if (isNew) accessory = new this.api.platformAccessory(name, uuid);
    const info = accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Linksys')
      .setCharacteristic(Characteristic.Model, 'Velop')
      .setCharacteristic(Characteristic.SerialNumber, SECURITY_ID);
    if (!isNew && accessory.displayName !== name) {
      if (typeof accessory.updateDisplayName === 'function') accessory.updateDisplayName(name);
      else accessory.displayName = name;
      info.setCharacteristic(Characteristic.Name, name);
    }
    this.securityAccessory = accessory;

    const wanted = {
      unknown: this.sec.unknown, scan: this.sec.scan, login: this.sec.login, router: this.sec.router,
      spoof: this.sec.spoof, dhcp: this.sec.dhcp, firmware: this.sec.firmware, uiLogin: this.sec.uiLogin, malware: !!this.sec.dns,
    };
    const types = { occupancy: Service.OccupancySensor, motion: Service.MotionSensor, contact: Service.ContactSensor };
    this.secSensors = {};
    this.secActive = {};
    this.secTimers = {};
    for (const kind of KINDS) {
      for (const [type, Type] of Object.entries(types)) {
        const svc = this.ensureService(accessory, Type, `${SECURITY_ID}-${kind}`, cleanName(names[kind], kind), wanted[kind] && type === this.sec.sensor);
        if (!svc) continue;
        this.secSensors[kind] = svc;
        const ch = svc.getCharacteristic(this.secCharacteristic());
        ch.onGet(() => this.secValue(kind));
        ch.updateValue(this.secValue(kind));
      }
    }
    if (isNew) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.cached.set(uuid, accessory);
    } else {
      this.api.updatePlatformAccessories([accessory]);
    }

    const state = this.store.security();
    this.secState = state;
    state.status = { started: Date.now(), watching: Object.keys(wanted).filter((k) => wanted[k]) };
    this.guard = new DeviceGuard({ state, alertGuests: this.sec.guests });
    this.trapSeen = new Map();
    this.own = ownAddresses();

    if (this.sec.scan) {
      this.traps = new Traps({ ports: this.sec.ports, host: this.sec.trapHost, log: this.log, onHit: (hit) => this.trapHit(hit) });
      this.traps.start().then(({ listening, failed }) => {
        state.status.traps = { listening, failed };
        this.store.save();
        if (listening.length) this.log.info(`Security: decoy ports ${listening.join(', ')} are listening for network scans.`);
        for (const f of failed) this.log.warn(`Security: decoy port ${f.port} could not be opened (${f.code}). Pick another port in the settings.`);
      });
    }
    if (this.sec.login) {
      this.loginWatch = new LoginWatch({
        log: this.log, threshold: this.sec.threshold, file: this.sec.authLog, journal: this.sec.journal,
        onAlert: (a) => this.secAlert('login', a),
      });
      this.loginWatch.start();
      this.secLoginTimer = setTimeout(() => this.loginStatus(), 5000);
      if (this.secLoginTimer.unref) this.secLoginTimer.unref();
    }
    if (this.sec.router || this.sec.firmware || this.sec.dhcp) this.scheduleRouterCheck(15 * 1000);
    if (this.sec.uiLogin) {
      this.uiWatch = new UiLoginWatch({ file: this.sec.uiLog, threshold: this.sec.threshold, onAlert: (a) => this.secAlert('uiLogin', a) });
      this.uiWatch.start();
      state.status.uiLogins = this.uiWatch.status;
      if (this.uiWatch.status !== 'watching') this.log.warn(`Security: the Homebridge log (${this.sec.uiLog}) cannot be read, so Homebridge UI logins are not watched.`);
    }
    this.dhcpSeen = new Map();
    if (this.sec.dhcp) this.scheduleDhcp(30 * 1000);
    if (this.sec.dns) {
      this.dnsWatch = new DnsWatch(this.sec.dns);
      this.dnsSeen = new Map();
      this.scheduleDns(5 * 1000);
    }
    // Shown until the first check says otherwise.
    if (this.sec.firmware && state.firmware && Array.isArray(state.firmware.updates) && state.firmware.updates.length) this.secSetState('firmware', true);
    this.store.save();
  },

  secSetState(kind, on) {
    const svc = this.secSensors && this.secSensors[kind];
    this.secActive[kind] = !!on;
    if (svc) svc.updateCharacteristic(this.secCharacteristic(), this.secValue(kind));
  },

  // ----- router impersonation: this machine's own ARP table says who answers for the router's address

  checkSpoof(list) {
    const state = this.secState;
    const routerIp = this.client.host;
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(routerIp)) { state.status.spoof = { error: 'router address is not an IP' }; return; }
    const table = readArp(this.sec.arpFile);
    if (!table) { state.status.spoof = { error: 'unavailable' }; return; }
    const mac = table.get(routerIp);
    if (!mac) return;
    const nodes = new Set(deviceEntries(list).filter((e) => e.node).flatMap((e) => e.macs));
    if (!Array.isArray(state.gatewayMacs) || !state.gatewayMacs.length) state.gatewayMacs = [mac];
    if (nodes.has(mac) && !state.gatewayMacs.includes(mac)) state.gatewayMacs.push(mac); // a new router or node
    state.status.spoof = { ip: routerIp, mac: state.gatewayMacs[0] };
    if (state.gatewayMacs.includes(mac)) return;
    const now = Date.now();
    this.spoofSeen = this.spoofSeen || new Map();
    if (this.spoofSeen.has(mac) && now - this.spoofSeen.get(mac) < 30 * 60 * 1000) return;
    this.spoofSeen.set(mac, now);
    const e = this.byMac.get(mac);
    const d = e && e.device;
    const p = d && (d.properties || []).find((x) => x.name === 'userDeviceName' && x.value);
    const ip = [...table.entries()].find(([addr, m]) => m === mac && addr !== routerIp);
    this.secAlert('spoof', { ip: routerIp, mac, name: (p && p.value) || (d && d.friendlyName) || '', realIp: ip ? ip[0] : '', expected: state.gatewayMacs[0] });
  },

  // ----- rogue DHCP: devices with an address from outside the router's network, and offers from other servers

  checkAddresses(list) {
    const lan = this.lan;
    if (!lan || !lan.ipAddress || !lan.networkPrefixLength) return;
    const now = Date.now();
    for (const e of deviceEntries(list)) {
      if (!e.online || e.node || !/^\d+\.\d+\.\d+\.\d+$/.test(e.ip) || e.ip.startsWith('169.254.')) continue;
      if (e.guest || sameSubnet(e.ip, lan.ipAddress, Number(lan.networkPrefixLength))) continue;
      const key = `addr|${e.macs[0]}`;
      if (this.dhcpSeen.has(key) && now - this.dhcpSeen.get(key) < 12 * 3600 * 1000) continue;
      this.dhcpSeen.set(key, now);
      this.secAlert('dhcp', { mode: 'address', name: e.name, ip: e.ip, macs: e.macs });
    }
  },

  scheduleDhcp(ms) {
    clearTimeout(this.dhcpTimer);
    if (this.stopped) return;
    this.dhcpTimer = setTimeout(() => this.dhcpProbe(), ms);
    if (this.dhcpTimer.unref) this.dhcpTimer.unref();
  },

  async dhcpProbe() {
    const state = this.secState;
    const test = this.sec.dhcpTest || {};
    const routerIp = this.client.host;
    const nic = test.mac ? { mac: test.mac } : lanInterface(routerIp);
    if (!nic) {
      state.status.dhcp = { mode: 'passive', error: 'no network card on the router network' };
    } else {
      const result = await probeDhcp({ mac: nic.mac, ...test });
      if (result.error) {
        state.status.dhcp = { mode: 'passive', error: result.error, node: process.execPath };
        if (!this.dhcpWarned) this.log.info(`Security: active DHCP check not possible (${result.error}); devices are still checked for addresses from outside the router's network.`);
        this.dhcpWarned = true;
      } else {
        state.status.dhcp = { mode: 'active', last: Date.now(), offers: result.offers.length };
        const nodeIps = new Set([routerIp]);
        for (const { device } of this.byMac.values()) {
          if (device.isAuthority || device.nodeType) for (const c of device.connections || []) if (c.ipAddress) nodeIps.add(c.ipAddress);
        }
        const now = Date.now();
        for (const offer of result.offers) {
          if (nodeIps.has(offer.server) || nodeIps.has(offer.from)) continue;
          const key = `server|${offer.server}`;
          if (this.dhcpSeen.has(key) && now - this.dhcpSeen.get(key) < 6 * 3600 * 1000) continue;
          this.dhcpSeen.set(key, now);
          const who = this.nameForIp(offer.server);
          this.secAlert('dhcp', { mode: 'server', server: offer.server, offered: offer.ip, name: who.name, mac: who.mac });
        }
      }
    }
    this.store.save();
    this.scheduleDhcp(this.sec.dhcpMs);
  },

  // ----- router firmware

  async checkFirmware() {
    const state = this.secState;
    let output = null;
    for (const action of ['nodes/firmwareupdate/GetFirmwareUpdateStatus', 'firmwareupdate/GetFirmwareUpdateStatus']) {
      if (this.fwMissing && this.fwMissing.has(action)) continue;
      try {
        output = await this.client.call(`http://linksys.com/jnap/${action}`);
        break;
      } catch (e) {
        if (String(e.code || '').startsWith('_Error')) (this.fwMissing = this.fwMissing || new Set()).add(action);
        else return;
      }
    }
    let version = '';
    try { version = String((await this.client.call(ACTIONS.GET_DEVICE_INFO)).firmwareVersion || ''); } catch (e) { /* not important */ }
    if (!output) { state.status.firmware = { version, error: 'not available' }; return; }
    const updates = firmwareUpdates(output);
    const before = new Set(((state.firmware && state.firmware.updates) || []).map((u) => u.version));
    state.firmware = { updates, checked: Date.now() };
    state.status.firmware = { version, updates: updates.map((u) => u.version) };
    const fresh = updates.filter((u) => !before.has(u.version));
    if (fresh.length) this.secAlert('firmware', { version: [...new Set(fresh.map((u) => u.version))].join(', '), current: version }, { hold: false });
    this.secSetState('firmware', updates.length > 0);
  },

  // ----- dangerous sites, from AdGuard Home or Pi-hole

  scheduleDns(ms) {
    clearTimeout(this.dnsTimer);
    if (this.stopped) return;
    this.dnsTimer = setTimeout(() => this.dnsCheck(), ms);
    if (this.dnsTimer.unref) this.dnsTimer.unref();
  },

  async dnsCheck() {
    const state = this.secState;
    try {
      const hits = await this.dnsWatch.poll();
      state.status.dns = { type: this.sec.dns.type, ok: true, last: Date.now() };
      const now = Date.now();
      for (const h of hits) {
        const key = `${h.ip}|${h.domain}`;
        if (this.dnsSeen.has(key) && now - this.dnsSeen.get(key) < 6 * 3600 * 1000) continue;
        this.dnsSeen.set(key, now);
        const who = this.nameForIp(h.ip);
        this.secAlert('malware', { ip: h.ip, name: who.name || h.client, mac: who.mac, domain: h.domain, list: h.list });
      }
    } catch (e) {
      if (!state.status.dns || state.status.dns.ok !== false) this.log.warn(`Security: cannot read ${this.sec.dns.type === 'pihole' ? 'Pi-hole' : 'AdGuard Home'} (${e.message}).`);
      state.status.dns = { type: this.sec.dns.type, ok: false, error: e.message, last: Date.now() };
    }
    this.store.save();
    this.scheduleDns(this.sec.dnsMs);
  },

  stopSecurity() {
    if (this.traps) this.traps.stop();
    if (this.loginWatch) this.loginWatch.stop();
    if (this.uiWatch) this.uiWatch.stop();
    clearTimeout(this.dhcpTimer);
    clearTimeout(this.dnsTimer);
    clearTimeout(this.secRouterTimer);
    clearTimeout(this.secLoginTimer);
    for (const t of Object.values(this.secTimers || {})) clearTimeout(t);
  },

  loginStatus() {
    if (!this.loginWatch || !this.secState) return;
    const status = this.loginWatch.status;
    this.secState.status.logins = status;
    this.store.save();
    if (status === 'auth.log' || status === 'journal') this.log.info('Security: watching SSH logins to this machine.');
    else if (status === 'no-permission') this.log.warn('Security: no permission to read the SSH log. Run once: sudo usermod -aG systemd-journal,adm homebridge  and restart Homebridge.');
    else this.log.warn('Security: the SSH log of this machine cannot be read, so login attempts are not watched.');
  },

  secCharacteristic() {
    const { Characteristic } = this.hap;
    if (this.sec.sensor === 'contact') return Characteristic.ContactSensorState;
    if (this.sec.sensor === 'occupancy') return Characteristic.OccupancyDetected;
    return Characteristic.MotionDetected;
  },

  secValue(kind) {
    const on = !!(this.secActive && this.secActive[kind]);
    if (this.sec.sensor === 'motion') return on;
    return on ? 1 : 0; // contact: 1 = open; occupancy: 1 = detected
  },

  /** Set the alert's sensor off, and back to normal after the hold time. */
  secTrigger(kind) {
    const svc = this.secSensors && this.secSensors[kind];
    if (!svc) return;
    const ch = this.secCharacteristic();
    const fire = () => {
      this.secActive[kind] = true;
      svc.updateCharacteristic(ch, this.secValue(kind));
      clearTimeout(this.secTimers[kind]);
      this.secTimers[kind] = setTimeout(() => {
        this.secActive[kind] = false;
        svc.updateCharacteristic(ch, this.secValue(kind));
      }, this.sec.holdMs);
      if (this.secTimers[kind].unref) this.secTimers[kind].unref();
    };
    if (this.secActive[kind]) {
      // Already showing an alert: drop it for a moment so HomeKit notifies again.
      this.secActive[kind] = false;
      svc.updateCharacteristic(ch, this.secValue(kind));
      clearTimeout(this.secTimers[kind]);
      this.secTimers[kind] = setTimeout(fire, 1000);
    } else {
      fire();
    }
  },

  secAlert(kind, data, { hold = true } = {}) {
    if (this.stopped || !this.secState) return;
    const ev = { time: Date.now(), kind, ...data };
    const events = this.secState.events;
    events.push(ev);
    while (events.length > 300) events.shift();
    this.store.save();
    this.log.warn(`SECURITY ALERT: ${this.secText(ev)}`);
    if (hold) this.secTrigger(kind);
  },

  secText(ev) {
    const who = (name, ip) => [name, ip].filter(Boolean).join(' ') || 'unknown address';
    if (ev.kind === 'unknown') {
      return `unknown device joined the network: ${who(ev.name || 'no name', ev.ip)} (${(ev.macs || []).join(', ')})${ev.guest ? ' on the guest network' : ''}${ev.random ? ', private (random) address' : ''}.`;
    }
    if (ev.kind === 'scan') return `${who(ev.name, ev.ip)} tried to connect to decoy port ${ev.port}${ev.outside ? ' from the internet' : ''}.`;
    if (ev.kind === 'login') {
      if (ev.reason === 'outside') return `SSH login to this machine from outside the home: ${ev.ip} (user ${ev.user}).`;
      return `${ev.count} failed SSH logins from ${ev.ip}${ev.outside ? ' (from the internet)' : ''}, user "${ev.user}".`;
    }
    if (ev.kind === 'spoof') return `another device answers for the router's address ${ev.ip}: ${ev.mac}${ev.name ? ` (${ev.name})` : ''} instead of ${ev.expected}. Someone may be intercepting the network traffic.`;
    if (ev.kind === 'dhcp') {
      if (ev.mode === 'server') return `a second DHCP server is handing out addresses: ${who(ev.name, ev.server)}.`;
      return `${who(ev.name, ev.ip)} has an address from outside the router's network: another DHCP server may be active.`;
    }
    if (ev.kind === 'firmware') return `a router firmware update is available: ${ev.version}${ev.current ? ` (installed: ${ev.current})` : ''}.`;
    if (ev.kind === 'uiLogin') return ev.reason === 'lockout' ? `Homebridge UI locked out user "${ev.user}" after too many wrong passwords.` : `${ev.count} wrong passwords in Homebridge UI within 10 minutes.`;
    if (ev.kind === 'malware') return `${who(ev.name, ev.ip)} tried to reach a dangerous site: ${ev.domain} (${ev.list}).`;
    return `router: ${ROUTER_TEXT[ev.change] || 'a security setting changed'}${ev.detail ? ` (${ev.detail})` : ''}.`;
  },

  /** The device that has this address on the router's network, if any. */
  nameForIp(ip) {
    for (const { device } of this.byMac.values()) {
      if ((device.connections || []).some((c) => c.ipAddress === ip)) {
        const p = (device.properties || []).find((x) => x.name === 'userDeviceName' && x.value);
        const cn = (device.connections || []).find((c) => c.ipAddress === ip);
        return { name: (p && p.value) || device.friendlyName || '', mac: normMac(cn.macAddress) || '' };
      }
    }
    return { name: '', mac: '' };
  },

  trapHit({ ip, port }) {
    const state = this.secState;
    if (!state) return;
    if (this.own.has(ip) && !this.sec.trapHost) return; // this machine itself
    if ((state.ignoreIps || []).includes(ip)) return;
    const now = Date.now();
    if (now - (this.trapSeen.get(ip) || 0) < 10 * 60 * 1000) return; // a scan touches many ports: one alert
    this.trapSeen.set(ip, now);
    const { name, mac } = this.nameForIp(ip);
    this.secAlert('scan', { ip, port, name, mac, outside: !isPrivateIp(ip) });
  },

  /** Read what was approved on the settings screen (it cannot write to the plugin's own file while it runs). */
  readTrustFile() {
    const file = path.join(this.api.user.storagePath(), 'linksys-velop-trust.json');
    let stat;
    try { stat = fs.statSync(file); } catch (e) { return; }
    if (stat.mtimeMs === this.trustMtime) return;
    this.trustMtime = stat.mtimeMs;
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return; }
    const state = this.secState;
    if (Array.isArray(data.trust) && Array.isArray(state.trusted)) this.guard.trust(data.trust);
    if (Array.isArray(data.ignoreIps)) state.ignoreIps = [...new Set([...(state.ignoreIps || []), ...data.ignoreIps.map(String)])];
    if (Number.isFinite(data.clearBefore)) state.events = state.events.filter((e) => e.time > data.clearBefore);
  },

  securityDevices(list) {
    const state = this.secState;
    if (!state) return;
    this.readTrustFile();
    if (this.sec.unknown) {
      // Devices chosen for Apple Home are trusted by definition.
      const mine = new Set([...this.devices.values()].flatMap((d) => d.macs));
      const { learned, alerts } = this.guard.check(list, mine);
      if (learned !== undefined) this.log.info(`Security: ${learned} devices the router already knows are trusted. New devices from now on raise an alert.`);
      for (const a of alerts) {
        this.secAlert('unknown', { name: a.name, ip: a.ip, macs: a.macs, guest: a.guest, random: a.random, maker: a.maker });
      }
    }
    if (this.sec.spoof) this.checkSpoof(list);
    if (this.sec.dhcp) this.checkAddresses(list);
    state.status.trusted = Array.isArray(state.trusted) ? state.trusted.length : 0;
  },

  scheduleRouterCheck(ms) {
    clearTimeout(this.secRouterTimer);
    if (this.stopped) return;
    this.secRouterTimer = setTimeout(() => this.routerCheck(), ms);
    if (this.secRouterTimer.unref) this.secRouterTimer.unref();
  },

  async routerCheck() {
    const state = this.secState;
    this.secKnown = this.secKnown || {};
    if (this.sec.dhcp) {
      try { this.lan = await this.client.call(ACTIONS.GET_LAN); } catch (e) { /* next time */ }
    }
    if (this.sec.firmware) {
      try { await this.checkFirmware(); } catch (e) { this.log.debug(`Security: firmware check failed (${e.message})`); }
    }
    if (!this.sec.router) { this.store.save(); this.scheduleRouterCheck(this.sec.routerMs); return; }
    try {
      const reading = await readRouterSecurity(this.client, this.secKnown);
      const prev = state.router && typeof state.router === 'object' ? state.router : null;
      if (prev) {
        for (const ch of compareRouter(prev, reading)) this.secAlert('router', { change: ch.kind, setting: ch.key, detail: ch.detail });
      } else {
        this.log.info(`Security: watching ${Object.keys(reading).length} groups of router settings.`);
      }
      state.router = { ...(prev || {}), ...reading };
      state.status.router = {
        watching: Object.keys(this.secKnown).filter((k) => this.secKnown[k]),
        missing: Object.keys(this.secKnown).filter((k) => this.secKnown[k] === false),
        last: Date.now(),
      };
      this.store.save();
    } catch (e) {
      this.log.debug(`Security: could not read the router settings (${e.message})`);
    }
    this.scheduleRouterCheck(this.sec.routerMs);
  },
});

// ---------------------------------------------------------------- remembered names

Object.assign(LinksysVelopPlatform.prototype, {
  async restoreNames(devices, readAt) {
    let lost;
    try { lost = this.names.check(devices, Date.now(), readAt); } catch (e) { this.log.debug(`Device names: ${e.message}`); return; }
    for (const { deviceID, name, macs } of lost) {
      try {
        await this.client.call(ACTIONS.SET_DEVICE_PROPERTIES, { deviceID, propertiesToModify: [{ name: 'userDeviceName', value: name }] });
        this.log.info(`The router lost the name of ${macs[0]}: set it back to "${name}".`);
      } catch (e) {
        this.log.warn(`Could not set the name "${name}" back on ${macs[0]}: ${e.message}`);
      }
    }
  },
});

function duration(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} seconds`;
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} minute${m === 1 ? '' : 's'}` : ''}`;
}

module.exports = { LinksysVelopPlatform, PLUGIN_NAME, PLATFORM_NAME, cleanName };
