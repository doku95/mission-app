export interface Activity {
  // zero-based index == row order in activities CSV and adjacency matrix //
  id: number;
  // inferred from the non-date column; if absent, becomes "Activity #id" //
  name: string;
  start: Date;
  end: Date;
  // derived values //
  durationDays: number;
}

export interface Graph {
  // adjacency list i -> successors[] //
  edges: number[][];
  // predecessors list for quick checks //
  preds: number[][];
  // degrees //
  inDegree: number[];
  outDegree: number[];
}

export interface Dataset {
  activities: Activity[];
  graph: Graph;
}

export interface Analysis {
  hasCycle: boolean;
  topoOrder: number[] | null;
  // nodes that show up during cycle detection (not guaranteed mnimal cycle) //
  cycleHint: number[]; 
  // for each node, the latest end date among all predecessors (or null if none) //
  latestPredEnd: (Date | null)[];
  // schedule violation if start < latestPredEnd //
  violations: boolean[];
  // summary stats //
  stats: {
    n: number;
    minStart: Date | null;
    maxEnd: Date | null;
    avgDurationDays: number;
    nViolations: number;
  };
}