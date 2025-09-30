import * as Papa from 'papaparse';

// Parse CSV text into rows (string[][]), trimming BOM and empty trailing rows //
export function parseCsv(text: string, header: boolean): { data: any[]; fields: string[] } {
  const cleaned = text.replace(/^\uFEFF/, '').trim();
  const res = Papa.parse(cleaned, {
    header,
    dynamicTyping: false,
    skipEmptyLines: true,
  });
  if (res.errors?.length) {
    console.error('CSV parse errors:', res.errors);
  }
  const fields = header ? (res.meta.fields ?? []) : [];
  return { data: res.data as any[], fields };
}

// Try to parse many common date formats safely. Returns Date or null. //
export function parseLooseDate(input: any): Date | null {
  if (input === undefined || input === null) return null;
  let s = String(input).trim();
  if (!s) return null;

  // If includes time, split off date part
  const spaceIdx = s.indexOf(' ');
  if (spaceIdx > 0) s = s.slice(0, spaceIdx);

  // ISO-like YYYY-MM-DD or YYYY/MM/DD
  {
    const m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (validYMD(y, mo, d)) return new Date(Date.UTC(y, mo - 1, d));
    }
  }

  // DD/MM/YYYY or D/M/YYYY
  {
    const m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})$/);
    if (m) {
      const d = +m[1], mo = +m[2], y = +m[3];
      if (validYMD(y, mo, d)) return new Date(Date.UTC(y, mo - 1, d));
    }
  }

  // DD-MM-YYYY or MM-DD-YYYY (disambiguate by 4-digit year at the end)
  {
    const m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
    if (m) {
      const a = +m[1], b = +m[2], y = +m[3];
      // If first > 12 => definitely DD-MM-YYYY
      if (a > 12 && validYMD(y, b, a)) return new Date(Date.UTC(y, b - 1, a));
      // If second > 12 => definitely MM-DD-YYYY
      if (b > 12 && validYMD(y, a, b)) return new Date(Date.UTC(y, a - 1, b));
      // Otherwise assume DD-MM-YYYY (EU style)
      if (validYMD(y, b, a)) return new Date(Date.UTC(y, b - 1, a));
    }
  }

  // DD-MMM-YYYY (e.g., 01-Jan-2024)
  {
    const m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
    if (m) {
      const d = +m[1], y = +m[3];
      const mo = monthStrToNum(m[2]);
      if (mo && validYMD(y, mo, d)) return new Date(Date.UTC(y, mo - 1, d));
    }
  }

  // YYYYMMDD (compact)
  {
    const m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) {
      const y = +m[1], mo = +m[2], d = +m[3];
      if (validYMD(y, mo, d)) return new Date(Date.UTC(y, mo - 1, d));
    }
  }

  // Excel serial date (days since 1899-12-30)
  if (/^\d+$/.test(s)) {
    const n = +s;
    if (n > 20000 && n < 90000) {
      const base = new Date(Date.UTC(1899, 11, 30));
      const ms = n * 24 * 60 * 60 * 1000;
      return new Date(base.getTime() + ms);
    }
  }

  // Final fallback: Date.parse on ISO only
  // If s looks like ISO with T or strict YYYY-MM-DD, allow native parse
  if (/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(s)) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) return d;
  }

  return null;
}

function validYMD(y: number, m: number, d: number) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function monthStrToNum(s: string): number | null {
  const map: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
  };
  const k = s.toLowerCase();
  return map[k] ?? null;
}

/** Best-effort date detection for activities table with exactly 3 columns.
 *  We pick the two columns that parse-as-date for the majority of rows.
 */
export function inferActivityColumns(rows: any[], fields: string[]): {
  nameKey: string; startKey: string; endKey: string;
} {
  if (!fields.length) fields = ['col0','col1','col2'];
  if (fields.length < 3) {
    throw new Error('Activities CSV must have exactly 3 columns (name + start + end in any order).');
  }
  const keys = fields.slice(0,3);
  const scoreDate = (k: string) => {
    let ok = 0;
    for (let i = 0; i < Math.min(rows.length, 100); i++) {
      const v = rows[i][k];
      if (parseLooseDate(v)) ok++;
    }
    return ok;
  };
  const scores = keys.map(k => ({ k, s: scoreDate(k) }));
  scores.sort((a,b) => b.s - a.s);
  const dateA = scores[0].k;
  const dateB = scores[1].k;
  const nameKey = keys.find(k => k !== dateA && k !== dateB)!;
  return { nameKey, startKey: dateA, endKey: dateB };
}