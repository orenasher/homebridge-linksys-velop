'use strict';

// Speed test run by the router itself (the same test as in the Linksys app), through its
// "health check" service. Speeds come back in kbit/s and are returned here in Mbit/s.

const BASE = 'http://linksys.com/jnap/healthcheck/';
const RUN = `${BASE}RunHealthCheck`;
const STATUS = `${BASE}GetHealthCheckStatus`;
const RESULTS = `${BASE}GetHealthCheckResults`;

const mbps = (kbps) => (Number.isFinite(Number(kbps)) && kbps !== null ? Math.round(Number(kbps) / 100) / 10 : null);

/** One result as { id, time, ok, exitCode, down, up, latency }. */
function toResult(entry) {
  const s = entry && entry.speedTestResult;
  if (!s) return null;
  const time = Date.parse(entry.timestamp);
  return {
    id: s.resultID != null ? Number(s.resultID) : (entry.resultID != null ? Number(entry.resultID) : null),
    time: Number.isFinite(time) ? time : null,
    ok: s.exitCode === 'Success',
    exitCode: String(s.exitCode || ''),
    down: mbps(s.downloadBandwidth),
    up: mbps(s.uploadBandwidth),
    latency: Number.isFinite(Number(s.latency)) && s.latency !== null ? Number(s.latency) : null,
  };
}

/** The latest speed-test results the router keeps (tests run from the Linksys app included), newest first. */
async function speedHistory(client, count = 10) {
  const out = await client.call(RESULTS, { includeModuleResults: true, healthCheckModule: 'SpeedTest', lastNumberOfResults: count });
  return (Array.isArray(out.healthCheckResults) ? out.healthCheckResults : [])
    .map(toResult).filter(Boolean)
    .sort((a, b) => (b.time || 0) - (a.time || 0) || (b.id || 0) - (a.id || 0));
}

/** Run a speed test on the router and wait for it to finish (about a minute). */
async function runSpeedTest(client, { pollMs = 2000, timeoutMs = 180000 } = {}) {
  const started = await client.call(RUN, { runHealthCheckModule: 'SpeedTest' });
  const id = started && started.resultID != null ? Number(started.resultID) : null;
  const end = Date.now() + timeoutMs;
  let finished = false;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, pollMs));
    const status = await client.call(STATUS, {});
    const s = status && status.speedTestResult;
    const same = id == null || !s || s.resultID == null || Number(s.resultID) === id;
    if (s && s.exitCode && s.exitCode !== 'Unavailable' && same) { finished = true; break; }
  }
  if (!finished) {
    const e = new Error('The speed test did not finish within 3 minutes');
    e.code = 'TIMEOUT';
    throw e;
  }
  const history = await speedHistory(client, 5);
  const result = history.find((r) => id != null && r.id === id) || history[0];
  if (!result) throw new Error('The router did not return a speed test result');
  return { result, history };
}

/** True when the router has no speed test (an older model or firmware). */
const unsupported = (e) => !!e && /^_?ErrorUnknownAction$|ErrorUnsupported/.test(String(e.code || ''));

module.exports = { runSpeedTest, speedHistory, unsupported, toResult };
