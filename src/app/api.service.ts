import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';

export interface ApiResponse<T> { ok: boolean; data?: T; error?: string; }

export interface SummaryDto {
  n: number;
  minStart: string | null;
  maxEnd: string | null;
  avgDurationDays: number;
  nViolations: number;
  hasCycle: boolean;
}

export interface DurationBin { label: string; count: number; from: number; to: number; }
export interface DegreeBin { bucket: string; inSum: number; outSum: number; }
export interface ViolationsByMonth { ym: string; count: number; }
export interface ViolationRateByMonth { ym: string; started: number; violations: number; rate: number; }

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  // !change if you changed server port
  private base = 'http://localhost:3000';

  summary() {
    return this.http.get<ApiResponse<SummaryDto>>(`${this.base}/summary`);
  }
  durationHist() {
    return this.http.get<ApiResponse<DurationBin[]>>(`${this.base}/duration-hist`);
  }
  degreeHist() {
    return this.http.get<ApiResponse<DegreeBin[]>>(`${this.base}/degree-hist`);
  }
  violationsByMonth() {
    return this.http.get<ApiResponse<ViolationsByMonth[]>>(`${this.base}/violations-by-month`);
  }
  violationRate() {
    return this.http.get<ApiResponse<ViolationRateByMonth[]>>(`${this.base}/violation-rate`);
  }
}