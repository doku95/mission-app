// src/server.js
import express from 'express';
import cors from 'cors';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));

// ---------- simple file persistence ----------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');

async function ensureDataFiles() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try { await fs.access(HISTORY_FILE); }
  catch { await fs.writeFile(HISTORY_FILE, JSON.stringify({ runs: [] }, null, 2), 'utf8'); }
}

async function readHistory() {
  await ensureDataFiles();
  const raw = await fs.readFile(HISTORY_FILE, 'utf8');
  return JSON.parse(raw);
}

async function writeHistory(history) {
  await ensureDataFiles();
  await fs.writeFile(HISTORY_FILE, JSON.stringify(history, null, 2), 'utf8');
}

// ---------- in-memory "current" dataset ----------
let lastDataset = null;   // { activities[], graph }
let lastAnalysis = null;  // { stats, hasCycle, violations, ... }
let lastRunId = null;

// ---------- helpers ----------
const ok = (data) => ({ ok: true, data });
const fail = (res, code, msg) => res.status(code).json({ ok: false, error: msg });

// ---------- health ----------
app.get('/health', (_req, res) => res.json(ok({ status: 'up' })));

// ---------- upload ----------
app.post('/upload', async (req, res) => {
  const { dataset, analysis, meta } = req.body || {};
  if (!dataset || !analysis) return fail(res, 400, 'Missing dataset or analysis');

  // store in-memory for chart endpoints
  lastDataset = dataset;
  lastAnalysis = analysis;

  // create a run record for history
  const runId = `${Date.now()}`; // simple unique id
  lastRunId = runId;

  const summary = {
    runId,
    ts: new Date().toISOString(),
    meta: meta || null,
    stats: {
      n: analysis?.stats?.n ?? dataset.activities?.length ?? 0,
      nViolations: analysis?.stats?.nViolations ?? 0,
      violationRate: (analysis?.stats?.n ?? 0) ? (analysis.stats.nViolations / analysis.stats.n) : 0,
      minStart: analysis?.stats?.minStart ?? null,
      maxEnd: analysis?.stats?.maxEnd ?? null
    }
  };

  // persist full run (summary + payload)
  const history = await readHistory();
  history.runs.push({
    ...summary,
    dataset,
    analysis
  });
  await writeHistory(history);

  return res.json(ok({ message: 'Stored dataset', runId, summary }));
});

// ---------- chart endpoints (based on last uploaded) ----------

// 1) Duration histogram with nice ranges
app.get('/duration-hist', (req, res) => {
  if (!lastDataset) return fail(res, 404, 'No dataset uploaded');

  const parseNums = (s) => s.split(',').map(Number).filter(Number.isFinite);
  let edges = null;

  if (req.query.bins) {
    const arr = parseNums(req.query.bins);
    if (arr.length >= 2) edges = Array.from(new Set(arr)).sort((a, b) => a - b);
  }
  if (!edges) {
    const step = Number(req.query.step);
    if (Number.isFinite(step) && step > 0) {
      const maxDur = Math.max(...lastDataset.activities.map(a => a.durationDays));
      edges = [];
      for (let x = 0; x <= maxDur; x += step) edges.push(x);
      if (edges[edges.length - 1] < maxDur) edges.push(maxDur);
    }
  }
  if (!edges) edges = [0, 5, 15, 30, 60, 120, 180, 365, 730, 1460];

  const bins = [];
  for (let i = 0; i < edges.length - 1; i++) {
    bins.push({ from: edges[i], to: edges[i + 1], count: 0 });
  }
  for (const a of lastDataset.activities) {
    const d = a.durationDays;
    let idx = bins.findIndex(b => d >= b.from && d <= b.to);
    if (idx === -1) idx = bins.length - 1;
    bins[idx].count++;
  }
  const data = bins.map(b => ({ label: `${b.from}–${b.to}`, ...b }));
  res.json(ok(data));
});

// 2) Degree histogram by total degree
app.get('/degree-hist', (req, res) => {
  if (!lastDataset) return fail(res, 404, 'No dataset uploaded');

  const degs = lastDataset.activities.map(a => {
    const inDeg = lastDataset.graph.inDegree[a.id] || 0;
    const outDeg = lastDataset.graph.outDegree[a.id] || 0;
    return { inDeg, outDeg, total: inDeg + outDeg };
  });

  const parseNums = (s) => s.split(',').map(Number).filter(Number.isFinite);
  let edges = null;

  if (req.query.bins) {
    const arr = parseNums(req.query.bins);
    if (arr.length >= 2) edges = Array.from(new Set(arr)).sort((a, b) => a - b);
  }
  if (!edges) {
    const step = Number(req.query.step);
    if (Number.isFinite(step) && step > 0) {
      const maxTot = Math.max(...degs.map(d => d.total));
      edges = [];
      for (let x = 0; x <= maxTot; x += step) edges.push(x);
      if (edges[edges.length - 1] < maxTot) edges.push(maxTot);
    }
  }
  if (!edges) edges = [0, 1, 2, 3, 5, 10, 20, 50];

  const bins = [];
  for (let i = 0; i < edges.length - 1; i++) {
    bins.push({ from: edges[i], to: edges[i + 1], inSum: 0, outSum: 0, count: 0 });
  }
  for (const d of degs) {
    let idx = bins.findIndex(b => d.total >= b.from && d.total <= b.to);
    if (idx === -1) idx = bins.length - 1;
    bins[idx].inSum += d.inDeg;
    bins[idx].outSum += d.outDeg;
    bins[idx].count++;
  }
  const data = bins.map(b => ({ bucket: `${b.from}–${b.to}`, ...b }));
  res.json(ok(data));
});

// 3) Violations by month (for last run)
app.get('/violations-by-month', (req, res) => {
  if (!lastDataset || !lastAnalysis) return fail(res, 404, 'No dataset uploaded');

  const counts = {};
  lastDataset.activities.forEach(a => {
    if (lastAnalysis.violations[a.id]) {
      const ym = a.start.slice(0, 7);
      counts[ym] = (counts[ym] || 0) + 1;
    }
  });

  const data = Object.entries(counts)
    .map(([ym, count]) => ({ ym, count }))
    .sort((a, b) => a.ym.localeCompare(b.ym));

  res.json(ok(data));
});

// 4) Violation rate per month (violations / activities started)
app.get('/violation-rate', (req, res) => {
  if (!lastDataset || !lastAnalysis) return fail(res, 404, 'No dataset uploaded');

  const buckets = {};
  lastDataset.activities.forEach(a => {
    const ym = a.start.slice(0, 7);
    if (!buckets[ym]) buckets[ym] = { total: 0, bad: 0 };
    buckets[ym].total++;
    if (lastAnalysis.violations[a.id]) buckets[ym].bad++;
  });

  const data = Object.entries(buckets)
    .map(([ym, s]) => ({ ym, rate: s.total ? s.bad / s.total : 0 }))
    .sort((a, b) => a.ym.localeCompare(b.ym));

  res.json(ok(data));
});

// ---------- HISTORY: list, get, clear ----------

// List summaries for all runs (latest first)
app.get('/history', async (_req, res) => {
  const history = await readHistory();
  const list = history.runs
    .map(r => ({
      runId: r.runId,
      ts: r.ts,
      meta: r.meta || null,
      ...r.stats
    }))
    .sort((a, b) => b.runId.localeCompare(a.runId));
  res.json(ok(list));
});

// Get full run (dataset + analysis) by id
app.get('/history/:runId', async (req, res) => {
  const { runId } = req.params;
  const history = await readHistory();
  const run = history.runs.find(r => r.runId === runId);
  if (!run) return fail(res, 404, 'Run not found');
  res.json(ok(run));
});

// Danger: wipe history (dev convenience)
app.delete('/history', async (_req, res) => {
  await writeHistory({ runs: [] });
  res.json(ok({ cleared: true }));
});

// ---------- METRICS across runs ----------

// Overall violation rate per run (time series)
app.get('/metrics/violation-rate', async (_req, res) => {
  const history = await readHistory();
  const data = history.runs
    .map(r => ({
      runId: r.runId,
      ts: r.ts,
      rate: r.stats?.violationRate ?? 0
    }))
    .sort((a, b) => a.ts.localeCompare(b.ts));
  res.json(ok(data));
});

// Quick summary of the *current in-memory* dataset (last upload)
app.get('/summary', (_req, res) => {
  if (!lastDataset || !lastAnalysis) return fail(res, 404, 'No dataset uploaded');

  const s = lastAnalysis.stats || {};
  const summary = {
    runId: lastRunId || null,
    ts: new Date().toISOString(),
    n: s.n ?? (lastDataset.activities?.length ?? 0),
    nViolations: s.nViolations ?? 0,
    violationRate: (s.n ?? 0) ? (s.nViolations / s.n) : 0,
    minStart: s.minStart ?? null,
    maxEnd: s.maxEnd ?? null,
    hasCycle: !!lastAnalysis.hasCycle
  };
  return res.json(ok(summary));
});

// Convenience: fetch the latest persisted run from history
app.get('/history/latest', async (_req, res) => {
  const history = await readHistory();
  if (!history.runs.length) return fail(res, 404, 'No history');
  // newest is the last we pushed
  const run = history.runs[history.runs.length - 1];
  return res.json(ok(run));
});

// ---------- catch-all ----------
app.use((req, res) => fail(res, 404, 'Not Found'));

// ---------- start ----------
const port = 3000;
app.listen(port, () => {
  console.log(`[api] listening on http://localhost:${port}`);
});
// import express from 'express';
// import cors from 'cors';

// const app = express();
// app.use(cors());
// app.use(express.json());

// // in-memory store (since we only push after "Build")
// let lastDataset = null;
// let lastAnalysis = null;

// app.get('/health', (req, res) => {
//   res.json({ ok: true, data: { status: 'up' } });
// });

// app.post('/upload', (req, res) => {
//   const { dataset, analysis } = req.body;
//   if (!dataset || !analysis) {
//     return res.status(400).json({ ok: false, error: 'Missing dataset or analysis' });
//   }
//   lastDataset = dataset;
//   lastAnalysis = analysis;
//   res.json({ ok: true, message: 'Stored dataset' });
// });

// // === CHART ENDPOINTS ===

// // Duration histogram
// app.get('/duration-hist', (req, res) => {
//   if (!lastDataset) return res.status(404).json({ ok: false, error: 'No dataset uploaded' });

//   // You can pass custom bins: ?bins=0,5,15,30,60,120,180,365,730
//   // Or a step: ?step=30 (auto build 0..max step)
//   const parseNums = (s) => s.split(',').map(x => Number(x)).filter(n => Number.isFinite(n));
//   let edges = null;

//   if (req.query.bins) {
//     const arr = parseNums(req.query.bins);
//     if (arr.length >= 2) edges = Array.from(new Set(arr)).sort((a, b) => a - b);
//   }

//   if (!edges) {
//     const step = Number(req.query.step);
//     if (Number.isFinite(step) && step > 0) {
//       const maxDur = Math.max(...lastDataset.activities.map(a => a.durationDays));
//       edges = [];
//       for (let x = 0; x <= maxDur; x += step) edges.push(x);
//       if (edges[edges.length - 1] < maxDur) edges.push(maxDur);
//     }
//   }

//   // Default edges if nothing provided
//   if (!edges) edges = [0, 5, 15, 30, 60, 120, 180, 365, 730, 1460]; // up to 4y

//   // Build ranges [edge[i], edge[i+1]] inclusive on the right for last bin
//   const bins = [];
//   for (let i = 0; i < edges.length - 1; i++) {
//     const from = edges[i];
//     const to = edges[i + 1];
//     bins.push({ from, to, count: 0 });
//   }

//   // Count
//   for (const a of lastDataset.activities) {
//     const d = a.durationDays;
//     let idx = bins.findIndex(b => d >= b.from && d <= b.to);
//     if (idx === -1) {
//       // put in last bin if beyond
//       idx = bins.length - 1;
//     }
//     bins[idx].count++;
//   }

//   // Pretty labels “from–to”
//   const fmt = (n) => n.toString();
//   const out = bins.map(b => ({
//     label: `${fmt(b.from)}–${fmt(b.to)}`,
//     from: b.from,
//     to: b.to,
//     count: b.count
//   }));

//   res.json({ ok: true, data: out });
// });

// // Degree histogram
// app.get('/degree-hist', (req, res) => {
//   if (!lastDataset) return res.status(404).json({ ok: false, error: 'No dataset uploaded' });

//   const degs = lastDataset.activities.map(a => {
//     const inDeg = lastDataset.graph.inDegree[a.id] || 0;
//     const outDeg = lastDataset.graph.outDegree[a.id] || 0;
//     return { id: a.id, inDeg, outDeg, total: inDeg + outDeg };
//   });

//   // ?bins=0,5,10,20,50  OR ?step=5
//   const parseNums = (s) => s.split(',').map(x => Number(x)).filter(n => Number.isFinite(n));
//   let edges = null;

//   if (req.query.bins) {
//     const arr = parseNums(req.query.bins);
//     if (arr.length >= 2) edges = Array.from(new Set(arr)).sort((a, b) => a - b);
//   }

//   if (!edges) {
//     const step = Number(req.query.step);
//     if (Number.isFinite(step) && step > 0) {
//       const maxTot = Math.max(...degs.map(d => d.total));
//       edges = [];
//       for (let x = 0; x <= maxTot; x += step) edges.push(x);
//       if (edges[edges.length - 1] < maxTot) edges.push(maxTot);
//     }
//   }

//   if (!edges) edges = [0, 1, 2, 3, 5, 10, 20, 50];

//   const bins = [];
//   for (let i = 0; i < edges.length - 1; i++) {
//     const from = edges[i];
//     const to = edges[i + 1];
//     bins.push({ from, to, inSum: 0, outSum: 0, count: 0 });
//   }

//   for (const d of degs) {
//     let idx = bins.findIndex(b => d.total >= b.from && d.total <= b.to);
//     if (idx === -1) idx = bins.length - 1;
//     bins[idx].inSum += d.inDeg;
//     bins[idx].outSum += d.outDeg;
//     bins[idx].count++;
//   }

//   const fmt = (n) => n.toString();
//   const out = bins.map(b => ({
//     bucket: `${fmt(b.from)}–${fmt(b.to)}`,
//     from: b.from,
//     to: b.to,
//     inSum: b.inSum,
//     outSum: b.outSum,
//     count: b.count
//   }));

//   res.json({ ok: true, data: out });
// });

// // Violations by month
// app.get('/violations-by-month', (req, res) => {
//   if (!lastDataset || !lastAnalysis) return res.status(404).json({ ok: false, error: 'No dataset uploaded' });

//   const counts = {};
//   lastDataset.activities.forEach(a => {
//     if (lastAnalysis.violations[a.id]) {
//       const ym = a.start.slice(0, 7); // YYYY-MM
//       counts[ym] = (counts[ym] || 0) + 1;
//     }
//   });

//   const out = Object.entries(counts).map(([ym, count]) => ({ ym, count }));
//   out.sort((a, b) => a.ym.localeCompare(b.ym));

//   res.json({ ok: true, data: out });
// });

// // Violation rate per month
// app.get('/violation-rate', (req, res) => {
//   if (!lastDataset || !lastAnalysis) return res.status(404).json({ ok: false, error: 'No dataset uploaded' });

//   const stats = {};
//   lastDataset.activities.forEach(a => {
//     const ym = a.start.slice(0, 7); // YYYY-MM
//     if (!stats[ym]) stats[ym] = { total: 0, bad: 0 };
//     stats[ym].total++;
//     if (lastAnalysis.violations[a.id]) stats[ym].bad++;
//   });

//   const out = Object.entries(stats).map(([ym, s]) => ({
//     ym,
//     rate: s.total > 0 ? s.bad / s.total : 0
//   }));
//   out.sort((a, b) => a.ym.localeCompare(b.ym));

//   res.json({ ok: true, data: out });
// });

// // catch-all
// app.use((req, res) => {
//   res.status(404).json({ ok: false, error: 'Not Found' });
// });

// const port = 3000;
// app.listen(port, () => console.log(`[api] listening on http://localhost:${port}`));
// // import express from 'express';
// // import cors from 'cors';

// // const app = express();
// // app.use(cors());
// // app.use(express.json());

// // const ok  = (res, data) => res.json({ ok: true, data });
// // const err = (res, code, error) => res.status(code).json({ ok: false, error });

// // // Health route (no prefix)
// // app.get('/health', (_req, res) => ok(res, { status: 'up' }));

// // let CLIENT_DATASET = null;

// // app.post('/upload', (req, res) => {
// //   try {
// //     if (!req.body || !req.body.dataset || !req.body.analysis) {
// //       return res.status(400).json({ ok: false, error: 'Body must include { dataset, analysis }' });
// //     }
// //     CLIENT_DATASET = req.body;
// //     return res.json({ ok: true, storedAt: new Date().toISOString() });
// //   } catch (e) {
// //     console.error('upload error', e);
// //     return res.status(500).json({ ok: false, error: 'Upload failed' });
// //   }
// // });

// // // Catch-all 404
// // app.use((_req, res) => err(res, 404, 'Not Found'));

// // // Start
// // const PORT = process.env.PORT || 3000;
// // app.listen(PORT, () => console.log(`[api] listening on http://localhost:${PORT}`));
// // // import cors from 'cors';
// // // import multer from 'multer';
// // // import { parseCsvText, buildDatasetAndAnalysis, buildChartPayloads } from './util.js';

// // // const app = express();
// // // const upload = multer({ storage: multer.memoryStorage() });

// // // app.use(cors({
// // //   origin: ['http://localhost:4200', 'http://127.0.0.1:4200'],
// // //   credentials: false
// // // }));
// // // app.use(express.json({ limit: '10mb' })); // for JSON mode

// // // // in-memory store (simple demo)
// // // let STORE = {
// // //   dataset: null,
// // //   analysis: null,
// // //   charts: null,
// // //   builtAt: null
// // // };

// // // const ok = (res, data) => res.json({ ok: true, data });
// // // const err = (res, code, error, details = undefined) => res.status(code).json({ ok: false, error, details });

// // // // Health
// // // app.get('/health', (_req, res) => ok(res, { status: 'up', builtAt: STORE.builtAt }));

// // // /**
// // //  * POST /api/build
// // //  * Accepts either:
// // //  *  - multipart/form-data with fields: activitiesCsv (file), adjCsv (file)
// // //  *  - JSON: { activitiesCsv: string, adjCsv: string }
// // //  */
// // // app.post('/api/build', upload.fields([{ name: 'activitiesCsv' }, { name: 'adjCsv' }]), async (req, res) => {
// // //   try {
// // //     let activitiesCsvText, adjCsvText;

// // //     if (req.is('multipart/form-data')) {
// // //       const f1 = req.files?.activitiesCsv?.[0];
// // //       const f2 = req.files?.adjCsv?.[0];
// // //       if (!f1 || !f2) return err(res, 400, 'Missing files. Expect activitiesCsv and adjCsv.');
// // //       activitiesCsvText = f1.buffer.toString('utf8');
// // //       adjCsvText = f2.buffer.toString('utf8');
// // //     } else if (req.is('application/json')) {
// // //       activitiesCsvText = req.body?.activitiesCsv;
// // //       adjCsvText = req.body?.adjCsv;
// // //       if (typeof activitiesCsvText !== 'string' || typeof adjCsvText !== 'string') {
// // //         return err(res, 400, 'Invalid JSON. Expect { activitiesCsv: string, adjCsv: string }');
// // //       }
// // //     } else {
// // //       return err(res, 415, 'Unsupported Content-Type. Use multipart/form-data or application/json.');
// // //     }

// // //     const activitiesParsed = parseCsvText(activitiesCsvText, true);
// // //     const adjParsed = parseCsvText(adjCsvText, false);

// // //     const { dataset, analysis } = buildDatasetAndAnalysis(activitiesParsed, adjParsed);
// // //     const charts = buildChartPayloads(dataset, analysis);

// // //     STORE = { dataset, analysis, charts, builtAt: new Date().toISOString() };
// // //     ok(res, { stats: analysis.stats, hasCycle: analysis.hasCycle, builtAt: STORE.builtAt });
// // //   } catch (e) {
// // //     console.error(e);
// // //     err(res, 400, e.message || 'Failed to build dataset.');
// // //   }
// // // });

// // // // Entire dataset
// // // app.get('/api/dataset', (_req, res) => {
// // //   if (!STORE.dataset) return err(res, 404, 'No dataset built yet.');
// // //   ok(res, STORE);
// // // });

// // // // Chart endpoints (pre-aggregated)
// // // app.get('/api/charts/duration', (req, res) => {
// // //   if (!STORE.charts) return err(res, 404, 'No dataset built yet.');
// // //   // optional override via query ?targetBins=20
// // //   const targetBins = Number(req.query.targetBins || 0);
// // //   const out = { ...STORE.charts.duration };
// // //   if (targetBins && targetBins > 0) {
// // //     // rebin quickly (approx by sampling indices)
// // //     const bins = out.bins;
// // //     const step = Math.max(1, Math.floor(bins.length / targetBins));
// // //     const nb = [];
// // //     for (let i = 0; i < bins.length; i += step) {
// // //       const slice = bins.slice(i, i + step);
// // //       const from = slice[0].from;
// // //       const to = slice[slice.length - 1].to;
// // //       const count = slice.reduce((s, b) => s + b.count, 0);
// // //       nb.push({ label: `${from}-${to}`, from, to, count });
// // //     }
// // //     out.bins = nb;
// // //   }
// // //   ok(res, out);
// // // });

// // // app.get('/api/charts/degree', (_req, res) => {
// // //   if (!STORE.charts) return err(res, 404, 'No dataset built yet.');
// // //   ok(res, STORE.charts.degree);
// // // });

// // // app.get('/api/charts/violations-count', (_req, res) => {
// // //   if (!STORE.charts) return err(res, 404, 'No dataset built yet.');
// // //   ok(res, STORE.charts.violationsCount);
// // // });

// // // app.get('/api/charts/violation-rate', (_req, res) => {
// // //   if (!STORE.charts) return err(res, 404, 'No dataset built yet.');
// // //   ok(res, STORE.charts.violationRate);
// // // });

// // // // Not found handler
// // // app.use((_req, res) => err(res, 404, 'Not Found'));

// // // // Error handler
// // // app.use((e, _req, res, _next) => {
// // //   console.error('Unhandled', e);
// // //   err(res, 500, 'Internal Server Error');
// // // });

// // // const PORT = process.env.PORT || 3000;
// // // app.listen(PORT, () => {
// // //   console.log(`[api] listening on http://localhost:${PORT}`);
// // // });