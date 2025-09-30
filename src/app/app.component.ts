import { ChangeDetectionStrategy, Component } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
  template: `
    <header class="app-header">
      <div class="container">
        <h1>Activity Dependencies</h1>
      </div>
    </header>
    <main class="app-main">
      <router-outlet></router-outlet>
    </main>
    <footer class="app-footer">
      <div class="container">Angular • Signals • SVG Gantt</div>
    </footer>
  `,
  styles: [`
    :host { display:grid; grid-template-rows:auto 1fr auto; min-height:100dvh; }
    .app-header, .app-footer { border-bottom:1px solid #e5e7eb; background:#fff; }
    .app-footer { border-bottom:none; border-top:1px solid #e5e7eb; color:#6b7280; font-size:12px; }
    .app-main { background:#fafafa; }
    .container { max-width: 1200px; margin:0 auto; padding: 16px; }
    h1 { margin:0; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AppComponent {}