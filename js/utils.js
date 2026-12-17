// ============================================================================
// UTILIDADES DE INGENIERÍA, GEOMETRÍA Y DOM
// ============================================================================

export const GRID_SIZE = 20;

export const SI_MULTIPLIERS = {
  'f': 1e-15, 'p': 1e-12, 'n': 1e-9, 'u': 1e-6, 'µ': 1e-6,
  'm': 1e-3, 'k': 1e3, 'K': 1e3, 'meg': 1e6, 'Meg': 1e6, 'MEG': 1e6,
  'M': 1e6, 'g': 1e9, 'G': 1e9, 't': 1e12, 'T': 1e12
};

export function parseSpiceValue(str) {
  if (typeof str === 'number') return isFinite(str) ? str : 0;
  if (str === null || str === undefined) return 0;
  let clean = String(str).trim();
  if (!clean) return 0;
  clean = clean.replace(/(?:Ω|ohm|ohms|Hz|kHz|MHz|GHz)$/i, (m) => {
    const lower = m.toLowerCase();
    if (lower === 'khz') return 'k';
    if (lower === 'mhz') return 'Meg';
    if (lower === 'ghz') return 'G';
    return '';
  });
  const match = clean.match(/^([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*([Mm][Ee][Gg]|[fpnuµmkMGtT])?(?:[VAFHsΩ]|ohm)?$/);
  if (!match) {
    const num = parseFloat(clean);
    return isFinite(num) ? num : 0;
  }
  const val = parseFloat(match[1]);
  const prefix = match[2];
  if (!prefix) return val;
  if (prefix.toLowerCase() === 'meg') return val * 1e6;
  if (SI_MULTIPLIERS[prefix] !== undefined) return val * SI_MULTIPLIERS[prefix];
  return val;
}

export function formatSI(val, unit = '', decimals = 2) {
  if (val === undefined || val === null || !isFinite(val)) return '—';
  if (Math.abs(val) === 0) return `0${unit ? ' ' + unit : ''}`;
  const abs = Math.abs(val);
  const prefixes = [
    { threshold: 1e12, prefix: 'T' },
    { threshold: 1e9, prefix: 'G' },
    { threshold: 1e6, prefix: 'M' },
    { threshold: 1e3, prefix: 'k' },
    { threshold: 1, prefix: '' },
    { threshold: 1e-3, prefix: 'm' },
    { threshold: 1e-6, prefix: 'µ' },
    { threshold: 1e-9, prefix: 'n' },
    { threshold: 1e-12, prefix: 'p' },
    { threshold: 1e-15, prefix: 'f' }
  ];
  for (const p of prefixes) {
    if (abs >= p.threshold * 0.999) {
      const scaled = val / p.threshold;
      return `${scaled.toFixed(decimals)}${p.prefix}${unit ? ' ' + unit : ''}`;
    }
  }
  return `${val.toExponential(decimals)}${unit ? ' ' + unit : ''}`;
}

export function showToast(msg, isError = false) {
  if (typeof document === 'undefined') return;
  const box = document.getElementById('toastBox');
  const text = document.getElementById('toastMsg');
  if (!box || !text) return;
  text.innerHTML = `<span class="w-2 h-2 rounded-full ${isError ? 'bg-red-400' : 'bg-cyan-400'}"></span><span>${msg}</span>`;
  text.className = `bg-lab-surface border ${isError ? 'border-red-500/50 text-red-200' : 'border-cyan-500/40 text-white'} px-4 py-2 rounded-full shadow-xl text-xs font-medium flex items-center gap-2`;
  box.classList.remove('opacity-0', 'translate-y-3');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    box.classList.add('opacity-0', 'translate-y-3');
  }, 2600);
}

export function triggerDownload(filename, content, mime = 'text/plain') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export class DisjointSet {
  constructor() {
    this.parent = {};
  }
  find(x) {
    if (!(x in this.parent)) this.parent[x] = x;
    if (this.parent[x] !== x) this.parent[x] = this.find(this.parent[x]);
    return this.parent[x];
  }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[ra] = rb;
  }
}

export function pointKey(x, y) {
  return `${Math.round(x / GRID_SIZE) * GRID_SIZE},${Math.round(y / GRID_SIZE) * GRID_SIZE}`;
}

export function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function isPointOnSegment(px, py, x1, y1, x2, y2, tol = 1.5) {
  return pointToSegmentDist(px, py, x1, y1, x2, y2) <= tol;
}

export function getProbeBadgeBounds(pr, ctx = null) {
  const txt = pr.label || `V(${pr.nodeName})`;
  let w = txt.length * 6.5 + 10;
  if (ctx) {
    ctx.save();
    ctx.font = 'bold 10px "JetBrains Mono", monospace';
    w = ctx.measureText(txt).width + 10;
    ctx.restore();
  }
  const dx = Number.isFinite(pr.labelDx) ? pr.labelDx : 6;
  const dy = Number.isFinite(pr.labelDy) ? pr.labelDy : -22;
  return { x: pr.x + dx, y: pr.y + dy, w, h: 16, text: txt };
}

export const SCHEMATIC_SHORTCUTS = {
  w: { kind: 'tool', target: 'wire', label: 'W' },
  s: { kind: 'tool', target: 'select', label: 'S' },
  n: { kind: 'tool', target: 'note', label: 'N' },
  p: { kind: 'tool', target: 'probe', label: 'P' },
  g: { kind: 'place', target: 'GND', label: 'G' },
  dr: { kind: 'place', target: 'D', label: 'DR' },
  dz: { kind: 'place', target: 'DZ', label: 'DZ' },
  ds: { kind: 'place', target: 'DS', label: 'DS' },
  dt: { kind: 'place', target: 'TVS', label: 'DT' },
  r: { kind: 'place', target: 'R', label: 'R' },
  c: { kind: 'place', target: 'C', label: 'C' },
  cw: { kind: 'place', target: 'CWURTH', label: 'CW' },
  l: { kind: 'place', target: 'L', label: 'L' },
  pi: { kind: 'place', target: 'TRACE', label: 'PI' },
  vi: { kind: 'place', target: 'VIA', label: 'VI' },
  npn: { kind: 'place', target: 'NPN', label: 'NPN' },
  pnp: { kind: 'place', target: 'PNP', label: 'PNP' },
  mn: { kind: 'place', target: 'NMOS', label: 'MN' },
  mp: { kind: 'place', target: 'PMOS', label: 'MP' }
};

export function createShortcutMatcher(bindings = SCHEMATIC_SHORTCUTS, {
  onMatch = () => {},
  onBufferChange = () => {},
  prefixWaitMs = 320,
  chordWaitMs = 750
} = {}) {
  const keys = Object.keys(bindings);
  let buffer = '';
  let timer = null;

  const hasExtension = str => keys.some(k => k.length > str.length && k.startsWith(str));

  const clear = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (buffer) {
      buffer = '';
      onBufferChange('');
    }
  };

  const feed = (rawKey) => {
    const ch = (typeof rawKey === 'string' && rawKey.length === 1 && /^[a-zA-Z]$/.test(rawKey))
      ? rawKey.toLowerCase()
      : null;
    if (!ch) {
      clear();
      return false;
    }
    const cand = buffer + ch;
    const exact = bindings[cand];
    const canExtend = hasExtension(cand);

    if (!exact && !canExtend) {
      if (buffer) {
        clear();
        return feed(ch);
      }
      return false;
    }

    if (exact && !canExtend) {
      clear();
      onMatch(exact, cand);
      return true;
    }

    buffer = cand;
    if (timer) clearTimeout(timer);
    onBufferChange(buffer.toUpperCase());
    const delay = exact ? prefixWaitMs : chordWaitMs;
    timer = setTimeout(() => {
      const pending = bindings[buffer];
      const usedKey = buffer;
      buffer = '';
      timer = null;
      onBufferChange('');
      if (pending) onMatch(pending, usedKey);
    }, delay);
    return true;
  };

  return { feed, clear, getBuffer: () => buffer };
}
