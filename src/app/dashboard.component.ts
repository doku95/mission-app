import { ChangeDetectionStrategy, Component, ElementRef, ViewChild, computed, effect, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { parseCsv, inferActivityColumns, parseLooseDate } from './csv.util';
import { buildGraphFromAdjMatrix, computeAnalysis } from './graph.util';
import type { Activity, Dataset, Analysis } from './models';
import { ChartsComponent } from './charts.component';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, ChartsComponent],
  template: `
    <div class="container">
      <section class="toolbar">
        <div class="uploader">
          <label class="label">Activities CSV</label>
          <input class="file" type="file" accept=".csv,text/csv" (change)="onActivitiesFile($event)" />
          <span class="badge" [class.ok]="!!activitiesCsv()" [class.muted]="!activitiesCsv()">
            {{ activitiesCsv() ? 'Loaded' : 'Not loaded' }}
          </span>
        </div>

        <div class="uploader">
          <label class="label">Adjacency CSV</label>
          <input class="file" type="file" accept=".csv,text/csv" (change)="onAdjFile($event)" />
          <span class="badge" [class.ok]="!!adjCsv()" [class.muted]="!adjCsv()">
            {{ adjCsv() ? 'Loaded' : 'Not loaded' }}
          </span>
        </div>

        <div class="actions">
          <button class="btn primary" [disabled]="!canBuild()" (click)="build()">Build</button>
          <button class="btn" [disabled]="!dataset()" (click)="exportJson()">Export JSON</button>
          <button class="btn" [disabled]="!dataset()" (click)="exportCsv()">Export CSV</button>
          <button class="btn" [disabled]="!dataset()" (click)="downloadGanttPng()">Gantt PNG</button>
          <button class="btn" *ngIf="durationRange() || degreeRange() || monthEquals()" (click)="clearChartFilters()"> Clear chart filters </button>

          <label class="toggle">
            <input type="checkbox" [checked]="dark()" (change)="dark.set($event.target.checked)" />
            <span>{{ dark() ? 'Dark' : 'Light' }}</span>
          </label>
        </div>
      </section>

      <section *ngIf="error()" class="alert error">{{ error() }}</section>

      <section *ngIf="dataset() && analysis()" class="stats">
        <div class="chip">Activities: {{ analysis()!.stats.n }}</div>
        <div class="chip" *ngIf="analysis()!.stats.minStart && analysis()!.stats.maxEnd">
          Span: {{ analysis()!.stats.minStart | date }} → {{ analysis()!.stats.maxEnd | date }}
        </div>
        <div class="chip">Avg Duration: {{ analysis()!.stats.avgDurationDays }}d</div>
        <div class="chip" [class.warn]="analysis()!.hasCycle">
          {{ analysis()!.hasCycle ? 'Graph: CYCLE' : 'Graph: DAG' }}
        </div>
        <div class="chip" [class.warn]="analysis()!.stats.nViolations > 0">
          Violations: {{ analysis()!.stats.nViolations }}
        </div>
        <div class="chip ok">Built ✓</div>
      </section>

      <section *ngIf="dataset() && analysis()" class="controls">
        <input type="search" class="input" placeholder="Search by name…"
               [ngModel]="query()" (ngModelChange)="query.set($event)" />

        <label class="check">
          <input type="checkbox" [checked]="onlyViolations()" (change)="onlyViolations.set($event.target.checked)" />
          Only violations
        </label>

        <label class="range">
          <span>Zoom</span>
          <input type="range" min="0.2" max="3" step="0.1"
                 [ngModel]="zoom()" (ngModelChange)="zoom.set(+($event))"/>
        </label>

        <label class="select">
          <span>Page size</span>
          <select [ngModel]="pageSize()" (ngModelChange)="pageSize.set(+($event))">
            <option *ngFor="let s of [20,50,100,200,500]" [value]="s">{{ s }}</option>
          </select>
        </label>

        <label class="page">
          <span>Page</span>
          <input type="number" min="1" [max]="totalPages()" [ngModel]="page()" (ngModelChange)="page.set(+($event))" />
          <span>/ {{ totalPages() }}</span>
        </label>
      </section>

      <section *ngIf="dataset() && analysis()" class="legend">
        <span class="swatch ok"></span> OK
        <span class="swatch bad"></span> Violation
      </section>

      <app-charts
        *ngIf="dataset() && analysis()"
        [dataset]="dataset()"
        [analysis]="analysis()"
        [activeDuration]="durationRange()"
        [activeDegree]="degreeRange()"
        [activeMonth]="monthEquals()"
        (durationFilter)="onDurationFilter($event)"
        (degreeFilter)="onDegreeFilter($event)"
        (monthFilter)="onMonthFilter($event)">
      </app-charts>

      <section *ngIf="dataset() && analysis()" class="gantt">
        <svg #ganttSvg [attr.viewBox]="viewBox()" preserveAspectRatio="xMinYMin meet">
          <!-- grid / ticks -->
          <g *ngIf="minStart() && maxEnd()">
            <g *ngFor="let tick of ticks()">
              <line [attr.x1]="xOf(tick.ts)" y1="0" [attr.x2]="xOf(tick.ts)" [attr.y2]="svgHeight()" stroke="var(--border)" stroke-width="1" />
              <text [attr.x]="xOf(tick.ts) + 4" y="14" font-size="12" fill="var(--muted)">{{ tick.label }}</text>
            </g>
          </g>

          <!-- bars -->
          <g *ngFor="let a of pagedActivities(); let idx = index; trackBy: trackById">
            <rect [attr.x]="xOf(a.start)" [attr.y]="rowTop(idx) + 4"
                  [attr.width]="barWidth(a)" [attr.height]="rowH - 8"
                  [attr.fill]="viol(a.id) ? 'var(--bad-bar)' : 'var(--ok-bar)'" rx="4" ry="4"></rect>
            <text [attr.x]="xOf(a.start) + 6" [attr.y]="rowTop(idx) + rowH/2 + 4"
                  font-size="12" fill="var(--text)">
              #{{a.id}} · {{ a.name }} ({{ a.durationDays }}d)
            </text>
          </g>
        </svg>
      </section>

      <section *ngIf="dataset() && analysis()" class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>ID</th><th>Name</th><th>Start</th><th>End</th><th>Dur(d)</th><th>In</th><th>Out</th><th>Violation</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let a of pagedActivities(); trackBy: trackById">
              <td>{{ a.id }}</td>
              <td>{{ a.name }}</td>
              <td>{{ a.start | date }}</td>
              <td>{{ a.end | date }}</td>
              <td>{{ a.durationDays }}</td>
              <td>{{ inDeg(a.id) }}</td>
              <td>{{ outDeg(a.id) }}</td>
              <td><span class="flag" [class.bad]="viol(a.id)">{{ viol(a.id) ? 'Yes' : 'No' }}</span></td>
            </tr>
          </tbody>
        </table>
      </section>

      <section *ngIf="analysis() && analysis()!.hasCycle" class="alert warn">
        <strong>Cycle detected.</strong> Topological order unavailable. Nodes near cycle:
        <span class="chip" *ngFor="let c of analysis()!.cycleHint">#{{ c }}</span>
      </section>
    </div>
  `,
  styles: [`
    .container { max-width: 1200px; margin: 0 auto; padding: 16px; }

    .toolbar { display: grid; gap: 12px; grid-template-columns: 1fr 1fr auto; align-items: end; }
    .uploader { background: var(--card); border: 1px dashed var(--border); border-radius: 12px; padding: 12px; }
    .label { display:block; font-weight:600; margin-bottom:6px; color: var(--text); }
    .file { display:block; color: var(--text); }
    .badge { display:inline-block; margin-top:6px; padding:2px 8px; border:1px solid var(--border); border-radius:999px; font-size:12px; background: var(--badge-muted); color: var(--muted); }
    .badge.ok { background: var(--chip-ok); border-color: var(--chip-ok-border); color: var(--text); }

    .actions { display:flex; gap:8px; align-items:center; }
    .btn { padding:10px 12px; border:1px solid var(--border); border-radius:10px; background: var(--card); color: var(--text); cursor:pointer; }
    .btn[disabled] { opacity:.5; cursor:not-allowed; }
    .btn.primary { background:#111827; color:#ffffff; border-color:#111827; }
    html.dark .btn.primary { background:#334155; border-color:#334155; }

    .toggle { display:flex; align-items:center; gap:6px; color: var(--muted); }

    .alert { margin-top: 12px; padding: 10px 12px; border-radius: 10px; }
    .alert.error { background: var(--alert-err-bg); border:1px solid var(--alert-err-border); color: var(--alert-err-text); }
    .alert.warn { background: var(--alert-warn-bg); border:1px solid var(--alert-warn-border); color: var(--alert-warn-text); }

    .stats { display:flex; gap:8px; flex-wrap:wrap; margin: 16px 0 8px; }
    .chip { border: 1px solid var(--border); padding: 6px 10px; border-radius: 999px; background: var(--chip-bg); color: var(--text); }
    .chip.warn { background: var(--chip-warn); border-color: var(--chip-warn-border); }
    .chip.ok { background: var(--chip-ok); border-color: var(--chip-ok-border); }

    .controls { display:flex; flex-wrap:wrap; gap:12px; align-items:center; margin: 8px 0 12px; }
    .input, select, .page input { padding:8px 10px; border:1px solid var(--border); border-radius:8px; background: var(--card); color: var(--text); }
    .check { display:flex; align-items:center; gap:6px; color: var(--text); }
    .range { display:flex; align-items:center; gap:8px; color: var(--text); }
    .select, .page { display:flex; align-items:center; gap:8px; color: var(--text); }

    .legend { display:flex; align-items:center; gap:12px; font-size:12px; color: var(--muted); margin-bottom:8px; }
    .swatch { display:inline-block; width:18px; height:10px; border-radius:3px; border:1px solid var(--border); margin-right:4px; }
    .swatch.ok { background: var(--ok-bar); }
    .swatch.bad { background: var(--bad-bar); }

    .gantt { border: 1px solid var(--border); border-radius: 12px; background: var(--card); overflow:auto; }
    .table-wrap { margin-top: 12px; overflow:auto; }
    .table { width:100%; border-collapse: collapse; background: var(--card); color: var(--text); }
    th, td { border-bottom:1px solid var(--border); text-align:left; padding:8px; font-size:14px; }
    th { color: var(--muted); font-weight:600; }

    .flag { display:inline-block; padding:2px 8px; border:1px solid var(--border); border-radius:999px; background: var(--card); color: var(--text); }
    .flag.bad { background: var(--alert-err-bg); border-color: var(--alert-err-border); color: var(--alert-err-text); }

    @media (max-width: 900px) { .toolbar { grid-template-columns: 1fr; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardComponent {
  // ----- DOM refs ----- //
  @ViewChild('ganttSvg', { static: false }) ganttSvg?: ElementRef<SVGSVGElement>;

  // ----- raw CSV texts ----- //
  activitiesCsv = signal<string | null>(null);
  adjCsv = signal<string | null>(null);

  // ----- built dataset + analysis ----- //
  dataset = signal<Dataset | null>(null);
  analysis = signal<Analysis | null>(null);
  error = signal<string | null>(null);

  // ----- UI state ----- //
  query = signal<string>('');
  onlyViolations = signal<boolean>(false);
  zoom = signal<number>(1.0);
  pageSize = signal<number>(50);
  page = signal<number>(1);

  // Theme (persist)
  dark = signal<boolean>((() => localStorage.getItem('theme') === 'dark')());

  // Gantt constants
  rowH = 28;
  private svgPad = 80;
  private basePxPerDay = 18;

  // === API wiring === //
  private apiBase = 'http://localhost:3000';

  constructor() {
    effect(() => {
      const isDark = this.dark();
      document.documentElement.classList.toggle('dark', isDark);
      localStorage.setItem('theme', isDark ? 'dark' : 'light');
    });
  }

  // ---------- File handlers ---------- //
  onActivitiesFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    f.text().then(t => this.activitiesCsv.set(t));
  }
  onAdjFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    f.text().then(t => this.adjCsv.set(t));
  }

  canBuild = () => !!this.activitiesCsv() && !!this.adjCsv();

  // --- extra chart-driven filters --- //
  durationRange = signal<{from:number; to:number} | null>(null);
  degreeRange   = signal<{from:number; to:number} | null>(null);
  monthEquals   = signal<string | null>(null); // 'YYYY-MM'

  onDurationFilter(r: {from:number; to:number} | null) { this.durationRange.set(r); this.page.set(1); }
  onDegreeFilter(r: {from:number; to:number} | null)   { this.degreeRange.set(r); this.page.set(1); }
  onMonthFilter(m: {ym:string} | null)                 { this.monthEquals.set(m?.ym ?? null); this.page.set(1); }

  clearChartFilters() {
    this.durationRange.set(null);
    this.degreeRange.set(null);
    this.monthEquals.set(null);
    this.page.set(1);
  }

  // ---------- Build / Analysis ---------- //
  build() {
    try {
      this.error.set(null);

      const actRes = parseCsv(this.activitiesCsv()!, true);
      const rows = actRes.data as any[];
      if (!rows.length) throw new Error('Activities CSV is empty.');
      if ((actRes.fields?.length ?? 0) < 3) throw new Error('Activities CSV must have at least 3 columns.');

      const { nameKey, startKey, endKey } = inferActivityColumns(rows, actRes.fields);

      const activities: Activity[] = rows.map((r, idx) => {
        const d1 = parseLooseDate(r[startKey]);
        const d2 = parseLooseDate(r[endKey]);
        if (!d1 || !d2) {
          throw new Error(`Row ${idx + 1}: could not parse dates from "${startKey}" or "${endKey}". Got start="${r[startKey]}", end="${r[endKey]}".`);
        }
        const s = d1 <= d2 ? d1 : d2;
        const e = d1 <= d2 ? d2 : d1;
        const nameRaw = r[nameKey];
        const name = (nameRaw === undefined || nameRaw === null || String(nameRaw).trim() === '') ? `Activity ${idx}` : String(nameRaw);
        const durationDays = Math.max(1, Math.ceil((e.getTime() - s.getTime()) / (1000*60*60*24)));
        return { id: idx, name, start: s, end: e, durationDays };
      });

      const adjRaw = parseCsv(this.adjCsv()!, false).data as string[][];
      const adj: number[][] = adjRaw.map((row, ri) => row.map((x, ci) => {
        const v = Number(x);
        if (!(v === 0 || v === 1)) throw new Error(`Adjacency must be 0/1. Found "${x}" at [${ri},${ci}]`);
        return v;
      }));
      if (adj.length !== activities.length) {
        throw new Error(`Adjacency matrix size (${adj.length}) does not match activity count (${activities.length}).`);
      }

      const graph = buildGraphFromAdjMatrix(adj);
      const dataset: Dataset = { activities, graph };
      const analysis = computeAnalysis(dataset);

      this.dataset.set(dataset);
      this.analysis.set(analysis);
      this.page.set(1);

      // send to Node API (fire-and-forget) //
      this.pushToApi(dataset, analysis)
        .then(r => console.log('[API] upload ok', r))
        .catch(e => console.warn('[API] upload failed:', e?.message || e));

    } catch (err: any) {
      console.error(err);
      this.error.set(err?.message ?? 'Failed to build dataset.');
      this.dataset.set(null);
      this.analysis.set(null);
    }
  }

  // ---------- Derived ---------- //
  graph = computed(() => this.dataset()?.graph ?? null);

  filtered = computed(() => {
    const ds = this.dataset();
    const an = this.analysis();
    if (!ds || !an) return [];
    const q = this.query().toLowerCase().trim();
    const onlyBad = this.onlyViolations();
    const dr = this.durationRange();
    const gr = this.degreeRange();
    const ym = this.monthEquals();
    const inDeg = ds.graph.inDegree;
    const outDeg = ds.graph.outDegree;

    return ds.activities.filter(a => {
      if (q && !a.name.toLowerCase().includes(q)) return false;
      if (onlyBad && !an.violations[a.id]) return false;

      if (dr && !(a.durationDays >= dr.from && a.durationDays <= dr.to)) return false;

      if (gr) {
        const tot = inDeg[a.id] + outDeg[a.id];
        if (!(tot >= gr.from && tot <= gr.to)) return false;
      }

      if (ym) {
        const actYm = `${a.start.getUTCFullYear()}-${String(a.start.getUTCMonth()+1).padStart(2,'0')}`;
        if (actYm !== ym) return false;
      }

      return true;
    });
  });

  totalPages = computed(() => {
    const n = this.filtered().length;
    const ps = this.pageSize();
    return Math.max(1, Math.ceil(n / ps));
  });

  pagedActivities = computed(() => {
    const page = Math.min(this.page(), this.totalPages());
    const start = (page - 1) * this.pageSize();
    return this.filtered().slice(start, start + this.pageSize());
  });

  minStart = computed(() => this.analysis()?.stats.minStart ?? null);
  maxEnd = computed(() => this.analysis()?.stats.maxEnd ?? null);
  viol = (id: number) => !!this.analysis()?.violations[id];

  // ---------- Gantt helpers ---------- //
  private daysBetween(a: Date, b: Date) { return (b.getTime() - a.getTime()) / (1000*60*60*24); }
  svgHeight = () => this.pagedActivities().length * this.rowH + 40;

  xOf(d: Date) {
    const min = this.minStart();
    if (!min) return this.svgPad;
    const dx = this.daysBetween(min, d);
    const pxPerDay = this.basePxPerDay * (this.zoom() || 1);
    return this.svgPad + dx * pxPerDay;
  }
  barWidth(a: Activity) { return Math.max(1, this.xOf(a.end) - this.xOf(a.start)); }
  rowTop(i: number) { return i * this.rowH + 24; }
  viewBox() {
    const min = this.minStart(); const max = this.maxEnd();
    const width = (min && max) ? (this.xOf(max) - this.svgPad + 300) : 1200;
    return `0 0 ${Math.max(600, width)} ${this.svgHeight()}`;
  }

  ticks = computed(() => {
    const min = this.minStart(); const max = this.maxEnd();
    if (!min || !max) return [];
    const days = Math.max(1, Math.ceil(this.daysBetween(min, max)));
    const step = days > 60 ? 7 : 5;
    const out: { ts: Date; label: string }[] = [];
    const start = new Date(min);
    for (let i = 0; i <= days; i += step) {
      const ts = new Date(start.getTime() + i*24*60*60*1000);
      out.push({ ts, label: ts.toISOString().slice(0,10) });
    }
    return out;
  });

  trackById = (_: number, a: Activity) => a.id;
  inDeg(id: number) { const g = this.graph(); return g ? g.inDegree[id] : 0; }
  outDeg(id: number) { const g = this.graph(); return g ? g.outDegree[id] : 0; }

  // ---------- Export helpers ----------
  private download(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  exportJson() {
    const ds = this.dataset(); const an = this.analysis();
    if (!ds || !an) return;
    const payload = {
      stats: an.stats,
      hasCycle: an.hasCycle,
      violations: an.violations,
      activities: ds.activities.map(a => ({
        id: a.id,
        name: a.name,
        start: a.start.toISOString().slice(0,10),
        end: a.end.toISOString().slice(0,10),
        durationDays: a.durationDays,
        inDegree: ds.graph.inDegree[a.id],
        outDegree: ds.graph.outDegree[a.id],
        violation: an.violations[a.id]
      })),
      edges: ds.graph.edges.map((to, from) => to.map(t => [from, t])).flat()
    };
    this.download('dataset-processed.json', JSON.stringify(payload, null, 2), 'application/json');
  }

  exportCsv() {
    const ds = this.dataset(); const an = this.analysis();
    if (!ds || !an) return;
    const header = ['id','name','start','end','durationDays','inDegree','outDegree','violation'];
    const lines = [header.join(',')];
    for (const a of ds.activities) {
      const row = [
        a.id,
        csvEscape(a.name),
        a.start.toISOString().slice(0,10),
        a.end.toISOString().slice(0,10),
        a.durationDays,
        ds.graph.inDegree[a.id],
        ds.graph.outDegree[a.id],
        an.violations[a.id] ? '1' : '0'
      ];
      lines.push(row.join(','));
    }
    this.download('activities-processed.csv', lines.join('\n'), 'text/csv;charset=utf-8');
  }

  // ---------- Gantt PNG export ---------- //
  downloadGanttPng() {
    const svgEl = this.ganttSvg?.nativeElement;
    if (!svgEl) {
      alert('No Gantt SVG to export yet. Build the dataset first.');
      return;
    }

    const cssVar = (name: string, fallback = '#000') =>
      getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
    const COLORS = {
      bg: cssVar('--bg', '#ffffff'),
      ok: cssVar('--ok-bar', '#93C5FD'),
      bad: cssVar('--bad-bar', '#FCA5A5'),
      text: cssVar('--text', '#111827'),
      muted: cssVar('--muted', '#6b7280'),
      border: cssVar('--border', '#e5e7eb'),
    };

    const vbRaw = svgEl.getAttribute('viewBox') || '0 0 1200 600';
    const vb = vbRaw.split(/\s+/).map(Number);
    const width = Math.max(1, vb[2] || 1200);
    const height = Math.max(1, vb[3] || 600);

    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));

    const resolveAttrVars = (el: Element, attr: 'fill' | 'stroke') => {
      const v = (el as SVGElement).getAttribute(attr);
      if (!v) return;
      const m = v.match(/var\((--[a-zA-Z0-9\-]+)\)/);
      if (m) {
        const color = cssVar(m[1], v);
        (el as SVGElement).setAttribute(attr, color);
      }
    };

    const inlinePaintAndFonts = (el: Element) => {
      resolveAttrVars(el, 'fill');
      resolveAttrVars(el, 'stroke');

      const cs = getComputedStyle(el as Element);
      const hasFillAttr = (el as SVGElement).hasAttribute('fill');
      if (!hasFillAttr) {
        if (el.tagName.toLowerCase() === 'rect') (el as SVGElement).setAttribute('fill', COLORS.ok);
        if (el.tagName.toLowerCase() === 'text') (el as SVGElement).setAttribute('fill', COLORS.text);
        if (el.tagName.toLowerCase() === 'line') (el as SVGElement).setAttribute('stroke', COLORS.border);
      }
      const ff = cs.getPropertyValue('font-family'); if (ff) (el as SVGElement).setAttribute('font-family', ff.trim());
      const fs = cs.getPropertyValue('font-size');   if (fs) (el as SVGElement).setAttribute('font-size', fs.trim());
    };

    clone.querySelectorAll('rect, text, line, path, circle, polygon, polyline')
         .forEach(inlinePaintAndFonts);

    const svgStr = new XMLSerializer().serializeToString(clone);
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) { URL.revokeObjectURL(svgUrl); return; }

    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, width, height);

    const img = new Image();
    img.onload = async () => {
      try {
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(svgUrl);

        const dataURL = canvas.toDataURL('image/png');
        const res = await fetch(dataURL);
        const pngBlob = await res.blob();
        const dlUrl = URL.createObjectURL(pngBlob);

        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = 'gantt.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(dlUrl), 0);
      } catch (e) {
        console.error('[PNG] export failed', e);
      }
    };
    img.onerror = e => { console.error('[PNG] image load error', e); URL.revokeObjectURL(svgUrl); };
    img.crossOrigin = 'anonymous';
    img.src = svgUrl;
  }

  // Turn Dates into ISO strings so Node can store them //
  private serializeForApi(ds: Dataset, an: Analysis) {
    return {
      dataset: {
        activities: ds.activities.map(a => ({
          id: a.id,
          name: a.name,
          start: a.start.toISOString(),
          end: a.end.toISOString(),
          durationDays: a.durationDays
        })),
        graph: ds.graph
      },
      analysis: {
        ...an,
        stats: {
          ...an.stats,
          minStart: an.stats.minStart ? an.stats.minStart.toISOString() : null,
          maxEnd:   an.stats.maxEnd   ? an.stats.maxEnd.toISOString()   : null
        }
      }
    };
  }

  // POST the processed dataset to Node API //
  private async pushToApi(ds: Dataset, an: Analysis) {
    const payload = this.serializeForApi(ds, an);
    const res = await fetch(`${this.apiBase}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await res.json();
    if (!res.ok || !json?.ok) throw new Error(json?.error || `Upload failed (${res.status})`);
    return json;
  }
}

function csvEscape(s: string) {
  if (s.includes(',') || s.includes('"')) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}