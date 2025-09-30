import type { Activity, Graph, Dataset, Analysis } from './models';

export function buildGraphFromAdjMatrix(adj: number[][]): Graph {
    const n = adj.length;
    const edges: number[][] = Array.from({ length: n }, () => []);
    const preds: number[][] = Array.from({ length: n }, () => []);
    const inDegree = new Array(n).fill(0);
    const outDegree = new Array(n).fill(0);

    for (let i = 0; i < n; i++) {
        if (adj[i].length !== n) {
            throw new Error(`Adjacency matrix must be square: row ${i} length=${adj[i].length}, expected ${n}`);
        }
        for (let j = 0; j < n; j++) {
            if (Number(adj[i][j]) === 1) {
                edges[i].push(j);
                preds[j].push(i);
                outDegree[i]++;
                inDegree[j]++;
            }
        }
    }

    return { edges, preds, inDegree, outDegree };
}

export function computeAnalysis(ds: Dataset): Analysis {
    const n = ds.activities.length;
    // Kahn's algorithm
    const inDeg = ds.graph.inDegree.slice();
    const q: number[] = [];
    for (let i = 0; i < n; i++) if (inDeg[i] === 0) q.push(i);

    const topo: number[] = [];
    while (q.length) {
        const u = q.shift()!;
        topo.push(u);
        for (const v of ds.graph.edges[u]) {
            inDeg[v]--;
            if (inDeg[v] === 0) q.push(v);
        }
    }
    const hasCycle = topo.length !== n;
    const cycleHint: number[] = [];
    if (hasCycle) {
        // Any nodes with inDeg > 0 are part of a cycle or downstream of cycles.
        for (let i = 0; i < n && cycleHint.length < 25; i++) {
            if (inDeg[i] > 0) cycleHint.push(i);
        }
    }

    // latest predecessor end per node
    const latestPredEnd: (Date | null)[] = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
        let maxEnd: Date | null = null;
        for (const p of ds.graph.preds[i]) {
            const e = ds.activities[p].end;
            if (!maxEnd || e > maxEnd) maxEnd = e;
        }
        latestPredEnd[i] = maxEnd;
    }

    // violations: start < latestPredEnd
    const violations: boolean[] = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
        const lp = latestPredEnd[i];
        if (lp && ds.activities[i].start < lp) violations[i] = true;
    }

    // stats
    let minStart: Date | null = null;
    let maxEnd: Date | null = null;
    let sumDur = 0;
    for (const a of ds.activities) {
        if (!minStart || a.start < minStart) minStart = a.start;
        if (!maxEnd || a.end > maxEnd) maxEnd = a.end;
        sumDur += a.durationDays;
    }
    const avgDurationDays = n ? Math.round((sumDur / n) * 10) / 10 : 0;
    const nViolations = violations.reduce((s, v) => s + (v ? 1 : 0), 0);

    return {
        hasCycle,
        topoOrder: hasCycle ? null : topo,
        cycleHint,
        latestPredEnd,
        violations,
        stats: { n, minStart, maxEnd, avgDurationDays, nViolations }
    };
}