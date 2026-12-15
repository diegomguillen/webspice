import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNetlistTextToCircuit } from '../js/spice-parser.js';
import { runCircuitAnalysis } from '../js/solver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Loads a .cir fixture from tests/suites/<suiteDir>/<fileName> and runs SPICE analysis.
 */
export function runSuiteCircuit(suiteDir, fileName, overrideSim = null, paramOverrides = {}) {
  const filePath = path.join(__dirname, 'suites', suiteDir, fileName);
  const netlist = fs.readFileSync(filePath, 'utf8');
  const { circuit, simDirective } = parseNetlistTextToCircuit(netlist, {}, {}, paramOverrides);
  const simType = overrideSim?.simType || simDirective?.type || 'OP';
  const cfg = {
    simType,
    ambientTempC: overrideSim?.ambientTempC ?? 27,
    uic: Boolean(overrideSim?.uic ?? simDirective?.uic),
    ...overrideSim
  };
  if (simType === 'TRAN' && !overrideSim?.tranStep && simDirective) {
    cfg.tranStep = simDirective.step;
    cfg.tranStop = simDirective.stop;
  } else if (simType === 'AC' && !overrideSim?.acStart && simDirective) {
    cfg.acPoints = simDirective.points;
    cfg.acStart = simDirective.start;
    cfg.acStop = simDirective.stop;
  } else if (simType === 'DC' && !overrideSim?.dcSource && simDirective) {
    cfg.dcSource = simDirective.source;
    cfg.dcStart = simDirective.start;
    cfg.dcStop = simDirective.stop;
    cfg.dcStep = simDirective.step;
  }
  const result = runCircuitAnalysis(circuit, cfg);
  return { ...result, circuit, simDirective, netlist };
}

/**
 * Finds the closest sample on xAxis to targetX and returns { x, y, phase, idx }.
 */
export function sampleTraceAt(res, traceKey, targetX) {
  const xAxis = res.simResult.xAxis;
  const trace = res.simResult.traces[traceKey];
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < xAxis.length; i++) {
    const d = Math.abs(xAxis[i] - targetX);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return {
    x: xAxis[bestIdx],
    y: trace?.[bestIdx],
    phase: res.simResult.phases?.[traceKey]?.[bestIdx],
    idx: bestIdx
  };
}

/**
 * Estimates oscillation period (seconds) from rising crossings around threshold in the second half of a TRAN trace.
 */
export function measureOscillationPeriod(res, traceKey, threshold = null) {
  const x = res.simResult.xAxis;
  const y = res.simResult.traces[traceKey];
  const startIdx = Math.floor(y.length * 0.4);
  const slice = y.slice(startIdx);
  const mid = threshold ?? 0.5 * (Math.max(...slice) + Math.min(...slice));
  const crossings = [];
  for (let i = startIdx + 1; i < y.length; i++) {
    if (y[i - 1] < mid && y[i] >= mid) {
      const frac = (mid - y[i - 1]) / Math.max(1e-12, y[i] - y[i - 1]);
      crossings.push(x[i - 1] + frac * (x[i] - x[i - 1]));
    }
  }
  if (crossings.length < 2) return null;
  const periods = [];
  for (let i = 1; i < crossings.length; i++) {
    periods.push(crossings[i] - crossings[i - 1]);
  }
  return periods.reduce((a, b) => a + b, 0) / periods.length;
}
