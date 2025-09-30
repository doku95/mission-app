import { parse } from 'csv-parse/sync';

// ----- CSV parsing -----
export function parseCsvText(text, header = true) {
  const records = parse(text, {
    columns: header,      // when true, returns objects; else arrays
    skip_empty_lines: true,
    trim: true
  });
  const fields = header ? Object.keys(records[0] || {}) : null;
  return { data: records, fields };
}

// ----- Helpers -----
function parseLooseDate(v) {
  if (v instanceof Date) return v;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  // Try ISO first
  const iso = Date.parse(s);
  if (!Number.isNaN(iso)) return new Date(iso);

  // Try DD/MM/YYYY or D/M/YYYY
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const d = Number(m[1]), mo = Number(m[2]) - 1, y = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo, d));
    return isNaN(dt.getTime()) ? null : dt;
  }
  return null;
}

function inferActivityColumns(rows, fields) {
  if (!fields) return { nameKey: 'name', startKey: 'start', endKey: 'end' };
  let nameKey = null, startKey = null, endKey = null;
  for (const f of fields) {
    const k = f.toLowerCase();
    if (!nameKey && /name|activity|task/.test(k)) nameKey = f;
    if (!startKey && /start|begin/.test(k)) startKey = f;
    if (!endKey && /end|finish/.test(k)) endKey = f;
  }
  if (!nameKey || !startKey || !endKey) {
    // fallback to first 3 columns
    [nameKey, startKey, endKey] = fields.slice(0, 3);
  }
  return { nameKey, startKey, endKey };
}

function topoHasCycle(n, edges) {
  // Kahn’s algorithm
  const indeg = Array(n).fill(0);
  for (let i = 0; i < n; i++) for (const j of edges[i]) indeg[j]++;
  const q = [];
  for (let i = 0; i < n; i++) if (indeg[i] === 0) q.push(i);
  let visited = 0;
  while (q.length) {
    const u = q.shift();
    visited++;
    for (const v of edges[u]) {
      if (--indeg[v] === 0) q.push(v);
    }
  }
  return visited !== n;
}

function daysBetween(a, b) {
  return Math.ceil((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

// ----- Core build -----
export function buildDatasetAndAnalysis(activitiesParsed, adjParsed) {
  const rows = activitiesParsed.data;
  if (!rows.length) throw new Error('Activities CSV is empty.');
  if ((activitiesParsed.fields?.length ?? 0) < 3) throw new Error('Activities CSV must have at least 3 columns.');

  const { nameKey, startKey, endKey } = inferActivityColumns(rows, activitiesParsed.fields);

  const activities = rows.map((r, idx) => {
    const d1 = parseLooseDate(r[startKey]);
    const d2 = parseLooseDate(r[endKey]);
    if (!d1 || !d2) throw new Error(`Row ${idx + 1}: could not parse dates from "${startKey}" or "${endKey}".`);
    const s = d1 <= d2 ? d1 : d2;
    const e = d1 <= d2 ? d2 : d1;
    const nameRaw = r[nameKey];
    const name = (nameRaw === undefined || nameRaw === null || String(nameRaw).trim() === '') ? `Activity ${idx}` : String(nameRaw);
    const durationDays = Math.max(1, daysBetween(s, e));
    return { id: idx, name, start: s, end: e, durationDays };
  });

  const adjRaw = adjParsed.data;
  // ensure matrix
  const adj = adjRaw.map((row, ri) => row.map((x, ci) => {
    const v = Number(x);
    if (!(v === 0 || v === 1)) throw new Error(`Adjacency must be 0/1. Found "${x}" at [${ri},${ci}]`);
    return v;
  }));
  if (adj.length !== activities.length) throw new Error(`Adjacency matrix size (${adj.length}) does not match activity count (${activities.length}).`);
  const n = activities.length;

  const edges = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (adj[i][j] === 1) edges[i].push(j);

  const inDegree = Array(n).fill(0);
  const outDegree = Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    outDegree[i] = edges[i].length;
    for (const j of edges[i]) inDegree[j]++;
  }

  // violations: i must start >= max(end of all predecessors)
  const violations = {};
  for (let i = 0; i < n; i++) {
    let maxPredEnd = null;
    for (let p = 0; p < n; p++) {
      if (adj[p][i] === 1) {
        const pe = activities[p].end;
        if (!maxPredEnd || pe > maxPredEnd) maxPredEnd = pe;
      }
    }
    violations[i] = !!(maxPredEnd && activities[i].start < maxPredEnd);
  }

  // stats
  const minStart = activities.reduce((m, a) => (m && m < a.start ? m : a.start), null);
  const maxEnd = activities.reduce((m, a) => (m && m > a.end ? m : a.end), null);
  const avgDurationDays = Math.round((activities.reduce((s, a) => s + a.durationDays, 0) / n) * 10) / 10;
  const nViolations = Object.values(violations).filter(Boolean).length;

  const hasCycle = topoHasCycle(n, edges);

  const dataset = { activities, graph: { edges, inDegree, outDegree } };
  const analysis = { hasCycle, violations, stats: { n, nViolations, minStart, maxEnd, avgDurationDays } };
  return { dataset, analysis };
}

// ----- Chart payloads -----
export function buildChartPayloads(dataset, analysis) {
  const acts = dataset.activities;

  // 1) Duration bins (nice-ish)
  const durations = acts.map(a => a.durationDays);
  const maxDur = Math.max(...durations, 0);
  const binSize = pickBinSize(maxDur);
  const bins = [];
  for (let from = 0; from <= maxDur; from += binSize) {
    const to = Math.min(maxDur, from + binSize - 1);
    bins.push({ label: `${from}-${to}`, from, to, count: 0 });
  }
  for (const d of durations) {
    const idx = Math.min(bins.length - 1, Math.floor(d / binSize));
    bins[idx].count++;
  }

  // 2) Degree (stacked sums)
  const inD = dataset.graph.inDegree, outD = dataset.graph.outDegree;
  const totals = acts.map(a => inD[a.id] + outD[a.id]);
  const maxDeg = Math.max(...totals, 0);
  const degBinSize = pickBinSize(Math.max(4, maxDeg));
  const degBins = [];
  for (let from = 0; from <= maxDeg; from += degBinSize) {
    const to = Math.min(maxDeg, from + degBinSize - 1);
    degBins.push({ label: `${from}-${to}`, from, to, inCount: 0, outCount: 0, total: 0 });
  }
  acts.forEach(a => {
    const t = inD[a.id] + outD[a.id];
    const idx = Math.min(degBins.length - 1, Math.floor(t / degBinSize));
    degBins[idx].inCount += inD[a.id];
    degBins[idx].outCount += outD[a.id];
    degBins[idx].total++;
  });

  // 3) Violations per month (count)
  const vioMap = new Map();
  for (const a of acts) {
    if (!analysis.violations[a.id]) continue;
    const ym = ymOf(a.start);
    vioMap.set(ym, (vioMap.get(ym) || 0) + 1);
  }
  const violationsCount = Array.from(vioMap.entries())
    .sort(([a],[b]) => a.localeCompare(b))
    .map(([ym, count]) => ({ ym, label: ym, count }));

  // 4) Violation rate (violations / started)
  const startMap = new Map();
  for (const a of acts) {
    const ym = ymOf(a.start);
    startMap.set(ym, (startMap.get(ym) || 0) + 1);
  }
  const monthsAll = Array.from(startMap.keys()).sort();
  const violationRate = monthsAll.map(ym => {
    const started = startMap.get(ym) || 0;
    const v = vioMap.get(ym) || 0;
    const ratePct = started > 0 ? +((v / started) * 100).toFixed(1) : 0;
    return { ym, label: ym, ratePct, started, violations: v };
  });

  return {
    duration: { binSize, bins },
    degree: { binSize: degBinSize, bins: degBins },
    violationsCount,
    violationRate
  };
}

function pickBinSize(maxVal) {
  if (maxVal <= 10) return 1;
  if (maxVal <= 30) return 2;
  if (maxVal <= 90) return 5;
  if (maxVal <= 180) return 10;
  if (maxVal <= 365) return 20;
  if (maxVal <= 2*365) return 30;
  if (maxVal <= 4*365) return 60;
  return 90;
}
function ymOf(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`;
}