import { CommonModule } from '@angular/common';
import { Component, Input, Output, EventEmitter, ChangeDetectionStrategy, effect, signal } from '@angular/core';
import { NgxEchartsModule } from 'ngx-echarts';
import type { EChartsOption } from 'echarts';
import { ApiService, DurationBin, DegreeBin, ViolationsByMonth, ViolationRateByMonth } from './api.service';

@Component({
  selector: 'app-charts',
  standalone: true,
  imports: [CommonModule, NgxEchartsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .grid { display:grid; grid-template-columns:repeat(2, minmax(260px,1fr)); gap:16px; }
    @media (min-width: 1200px){ .grid { grid-template-columns:repeat(4, minmax(260px,1fr)); } }
    .card { background: var(--card); border:1px solid var(--border); border-radius:12px; padding:12px; }
    .title { font-weight:700; margin-bottom:6px; color: var(--text); }
    .muted { font-size:12px; color: var(--muted); margin-bottom:6px; }
    .err { color: var(--alert-err-text); margin-top:6px; font-size:12px; }
    .chart { height:260px; }
    .loading { opacity:.6; }
  `],
  template: `
    <div class="grid" [class.loading]="loading()">
      <div class="card">
        <div class="title">Duration Histogram (days)</div>
        <div class="muted">count</div>
        <div echarts [options]="durationOpt()" class="chart"></div>
        <div *ngIf="durationErr()" class="err">{{ durationErr() }}</div>
      </div>

      <div class="card">
        <div class="title">Degree Histogram (in/out)</div>
        <div class="muted">sum of degrees</div>
        <div echarts [options]="degreeOpt()" class="chart"></div>
        <div *ngIf="degreeErr()" class="err">{{ degreeErr() }}</div>
      </div>

      <div class="card">
        <div class="title">Violations per Month (count)</div>
        <div class="muted">violations</div>
        <div echarts [options]="violationsOpt()" class="chart"></div>
        <div *ngIf="violationsErr()" class="err">{{ violationsErr() }}</div>
      </div>

      <div class="card">
        <div class="title">Violation Rate (%) per Month</div>
        <div class="muted">%</div>
        <div echarts [options]="rateOpt()" class="chart"></div>
        <div *ngIf="rateErr()" class="err">{{ rateErr() }}</div>
      </div>
    </div>
  `
})
export class ChartsComponent {
  // keep inputs/outputs for your existing plumbing
  @Input() dataset: unknown;
  @Input() analysis: unknown;
  @Input() activeDuration: {from:number; to:number} | null = null;
  @Input() activeDegree: {from:number; to:number} | null = null;
  @Input() activeMonth: string | null = null;

  @Output() durationFilter = new EventEmitter<{from:number; to:number} | null>();
  @Output() degreeFilter = new EventEmitter<{from:number; to:number} | null>();
  @Output() monthFilter = new EventEmitter<{ym:string} | null>();

  private api = new ApiService();

  // data
  private durations = signal<DurationBin[]>([]);
  private degrees = signal<DegreeBin[]>([]);
  private viols = signal<ViolationsByMonth[]>([]);
  private rates = signal<ViolationRateByMonth[]>([]);

  // per-chart errors + loading
  loading      = signal<boolean>(false);
  durationErr  = signal<string | null>(null);
  degreeErr    = signal<string | null>(null);
  violationsErr= signal<string | null>(null);
  rateErr      = signal<string | null>(null);

  constructor() {
    // refetch whenever dataset input changes (i.e., after Build)
    effect(() => {
      const _ = this.dataset; // read to create dependency
      this.fetchAll();
    });
  }

  private async fetchAll() {
    this.loading.set(true);
    this.durationErr.set(null);
    this.degreeErr.set(null);
    this.violationsErr.set(null);
    this.rateErr.set(null);

    const toP = <T>(p: any) => p as Promise<{ ok: boolean; data?: T; error?: string }>;

    const [d1, d2, d3, d4] = await Promise.allSettled([
      toP<DurationBin[]>(this.api.durationHist().toPromise()),
      toP<DegreeBin[]>(this.api.degreeHist().toPromise()),
      toP<ViolationsByMonth[]>(this.api.violationsByMonth().toPromise()),
      toP<ViolationRateByMonth[]>(this.api.violationRate().toPromise())
    ]);

    const handle = <T>(
      res: PromiseSettledResult<{ ok: boolean; data?: T; error?: string }>,
      setData: (v: T) => void,
      setErr: (e: string | null) => void,
      empty: T
    ) => {
      if (res.status === 'fulfilled') {
        const r = res.value;
        if (r?.ok && r.data) { setData(r.data); setErr(null); }
        else { setData(empty); setErr(r?.error || 'API error'); }
      } else {
        const msg = (res.reason?.message ?? String(res.reason) ?? 'Request failed');
        setData(empty); setErr(msg);
      }
    };

    handle(d1, v => this.durations.set(v), e => this.durationErr.set(e), []);
    handle(d2, v => this.degrees.set(v),   e => this.degreeErr.set(e),   []);
    handle(d3, v => this.viols.set(v),     e => this.violationsErr.set(e), []);
    handle(d4, v => this.rates.set(v),     e => this.rateErr.set(e),     []);

    this.loading.set(false);
  }

  // ----- ECharts options ----- //
  durationOpt(): EChartsOption {
    const bins = this.durations();
    return {
      grid: { left: 40, right: 12, top: 10, bottom: 60, containLabel: true },
      xAxis: { type: 'category', data: bins.map(b => b.label), axisLabel: { interval: 0, rotate: 40 } },
      yAxis: { type: 'value' },
      tooltip: { trigger: 'axis' },
      dataZoom: [{ type: 'inside' }, { type: 'slider', height: 16 }],
      series: [{ type: 'bar', data: bins.map(b => b.count), emphasis: { focus: 'series' } }]
    };
  }

  degreeOpt(): EChartsOption {
    const bins = this.degrees();
    return {
      grid: { left: 40, right: 12, top: 10, bottom: 40, containLabel: true },
      xAxis: { type: 'category', data: bins.map(b => b.bucket) },
      yAxis: { type: 'value' },
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0 },
      series: [
        { name: '∑ In', type: 'bar', stack: 'deg', data: bins.map(b => b.inSum) },
        { name: '∑ Out', type: 'bar', stack: 'deg', data: bins.map(b => b.outSum) }
      ]
    };
  }

  violationsOpt(): EChartsOption {
    const rows = this.viols();
    return {
      grid: { left: 40, right: 12, top: 10, bottom: 70, containLabel: true },
      xAxis: { type: 'category', data: rows.map(r => r.ym), axisLabel: { rotate: 40 } },
      yAxis: { type: 'value' },
      tooltip: { trigger: 'axis' },
      series: [{ type: 'line', smooth: true, data: rows.map(r => r.count), areaStyle: {} }]
    };
  }

  rateOpt(): EChartsOption {
    const rows = this.rates();
    return {
      grid: { left: 40, right: 12, top: 10, bottom: 70, containLabel: true },
      xAxis: { type: 'category', data: rows.map(r => r.ym), axisLabel: { rotate: 40 } },
      yAxis: { type: 'value', axisLabel: { formatter: (v: number) => `${Math.round(v*100)}%` } },
      tooltip: { trigger: 'axis', valueFormatter: (v: any) => `${Math.round((v as number)*100)}%` },
      series: [{ type: 'line', smooth: true, data: rows.map(r => r.rate) }]
    };
  }
}