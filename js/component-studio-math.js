// ============================================================================
// MOTOR MATEMÁTICO DE CREACIÓN DE COMPONENTES (DIODOS, XFMR, ELECTROLÍTICOS)
// ============================================================================

import { parseSpiceValue } from './utils.js';
import { getThermalVoltage } from './state.js';

export function sanitizeSpiceName(raw, fallback = 'COMP_CUSTOM') {
  let clean = (raw || '').trim().replace(/[^A-Za-z0-9_.-]/g, '_');
  if (!clean) clean = fallback;
  if (!/^[A-Za-z]/.test(clean)) clean = 'M_' + clean;
  return clean;
}

export function formatSpiceCompact(val) {
  if (!Number.isFinite(val)) return '0';
  if (val === 0) return '0';
  const abs = Math.abs(val);
  if (abs >= 1e-3 && abs < 1e4) {
    return String(Number(val.toPrecision(4)));
  }
  return val.toExponential(3);
}

function shockleyLogTerm(I, lnIs) {
  if (I <= 0) return { lnTerm: 0, f: 0 };
  const diff = Math.log(I) - lnIs;
  if (diff > 30) {
    const eNeg = Math.exp(-diff);
    return { lnTerm: diff + Math.log1p(eNeg), f: 1 / (1 + eNeg) };
  }
  const ePos = Math.exp(diff);
  return { lnTerm: Math.log1p(ePos), f: ePos / (1 + ePos) };
}

export function evalShockleyV(I, IS, N, RS, VT = 0.025864) {
  if (I <= 0) return I * RS;
  const { lnTerm } = shockleyLogTerm(I, Math.log(IS));
  return I * RS + N * VT * lnTerm;
}

function solve3x3(A, b) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col++) {
    let maxRow = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[maxRow][col])) maxRow = r;
    }
    [M[col], M[maxRow]] = [M[maxRow], M[col]];
    if (Math.abs(M[col][col]) < 1e-18) return null;
    for (let r = col + 1; r < 3; r++) {
      const factor = M[r][col] / M[col][col];
      for (let c = col; c < 4; c++) M[r][c] -= factor * M[col][c];
    }
  }
  const x = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let s = M[r][3];
    for (let c = r + 1; c < 3; c++) s -= M[r][c] * x[c];
    x[r] = s / M[r][r];
  }
  return x;
}

function runLMShockley(points, u0, N0, RS0, VT) {
  let u = Math.min(Math.max(u0, -80), -2);
  let N = Math.min(Math.max(N0, 0.2), 20);
  let RS = Math.max(RS0, 0);
  let lambda = 1e-3;

  const evalCostAndJac = (tu, tN, tRS) => {
    let sse = 0;
    const JtJ = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const Jtr = [0, 0, 0];
    for (let k = 0; k < points.length; k++) {
      const { I, V } = points[k];
      const { lnTerm, f } = shockleyLogTerm(I, tu);
      const vPred = I * tRS + tN * VT * lnTerm;
      const w = 1 / (0.1 + 0.15 * Math.abs(V));
      const r = (vPred - V) * w;
      sse += r * r;

      const J = [-tN * VT * f * w, VT * lnTerm * w, I * w];
      for (let a = 0; a < 3; a++) {
        Jtr[a] += J[a] * r;
        for (let b = 0; b < 3; b++) JtJ[a][b] += J[a] * J[b];
      }
    }
    return { sse, JtJ, Jtr };
  };

  let cur = evalCostAndJac(u, N, RS);
  for (let iter = 0; iter < 85; iter++) {
    const A = [
      [cur.JtJ[0][0] * (1 + lambda) + 1e-12, cur.JtJ[0][1], cur.JtJ[0][2]],
      [cur.JtJ[1][0], cur.JtJ[1][1] * (1 + lambda) + 1e-12, cur.JtJ[1][2]],
      [cur.JtJ[2][0], cur.JtJ[2][1], cur.JtJ[2][2] * (1 + lambda) + 1e-12]
    ];
    const step = solve3x3(A, [-cur.Jtr[0], -cur.Jtr[1], -cur.Jtr[2]]);
    if (!step) {
      lambda *= 10;
      continue;
    }
    const nu = Math.min(Math.max(u + step[0], -85), -1);
    const nN = Math.min(Math.max(N + step[1], 0.1), 25);
    const nRS = Math.max(RS + step[2], 0);
    const next = evalCostAndJac(nu, nN, nRS);
    if (next.sse < cur.sse) {
      const relImprove = Math.abs(cur.sse - next.sse) / (cur.sse + 1e-15);
      u = nu; N = nN; RS = nRS;
      cur = next;
      lambda = Math.max(lambda * 0.3, 1e-9);
      if (relImprove < 1e-10 && Math.hypot(...step) < 1e-8) break;
    } else {
      lambda = Math.min(lambda * 5, 1e9);
    }
  }
  return { u, N, RS, sse: cur.sse };
}

/**
 * Ajusta parámetros Shockley (IS, N, RS) a la temperatura de la curva usando Levenberg-Marquardt.
 */
export function fitShockleyWeightedLM(rawPoints, tempC = 27) {
  const VT = getThermalVoltage(tempC);
  const valid = rawPoints.filter(p => p.I > 0 && Number.isFinite(p.V) && Number.isFinite(p.I));
  if (valid.length < 3) return null;

  const sorted = valid.slice().sort((a, b) => a.I - b.I);
  const lowCount = Math.max(2, Math.ceil(sorted.length * 0.67));
  const sub = sorted.slice(0, lowCount);
  let meanLnI = 0, meanV = 0;
  sub.forEach(p => { meanLnI += Math.log(p.I); meanV += p.V; });
  meanLnI /= sub.length;
  meanV /= sub.length;
  let num = 0, den = 0;
  sub.forEach(p => {
    const dl = Math.log(p.I) - meanLnI;
    num += dl * (p.V - meanV);
    den += dl * dl;
  });
  const slope = den > 1e-12 ? num / den : VT * 1.5;
  const nEst = Math.min(Math.max(slope / VT, 0.5), 10);
  const intercept = meanV - (nEst * VT) * meanLnI;
  const uEst = Math.min(Math.max(-intercept / (nEst * VT), -75), -5);

  const seeds = [
    [uEst, nEst, 0.05],
    [uEst, nEst, 1.0],
    [-25, 1.3, 0.2],
    [-40, 2.0, 2.0]
  ];

  let best = null;
  for (const [su, sN, sRS] of seeds) {
    const res = runLMShockley(sorted, su, sN, sRS, VT);
    if (!best || res.sse < best.sse) best = res;
  }

  const IS = Math.exp(best.u);
  const N = best.N;
  const RS = best.RS;
  let sqErr = 0;
  let maxErrPct = 0;
  for (const p of sorted) {
    const vPred = evalShockleyV(p.I, IS, N, RS, VT);
    const dv = vPred - p.V;
    sqErr += dv * dv;
    const errPct = (Math.abs(dv) / Math.max(Math.abs(p.V), 1e-4)) * 100;
    if (errPct > maxErrPct) maxErrPct = errPct;
  }
  const rmseV = Math.sqrt(sqErr / sorted.length);

  return { IS, N, RS, rmseV, maxErrPct, tempC };
}

/**
 * Convierte la corriente de saturación IS extraída a temperatura `tempC` (°C)
 * a su valor normalizado a TNOM = 27 °C (300.15 K), tal como exige el estándar SPICE
 * y el motor `evalDiode` de WebSPICE.
 */
export function convertDiodeIsToTnom(isAtTemp, tempC = 27, n = 1.0, eg = 1.11, xti = 3) {
  if (!Number.isFinite(isAtTemp) || isAtTemp <= 0) return 1e-14;
  const tNomK = 300.15;
  const tCurK = (Number.isFinite(tempC) ? tempC : 27) + 273.15;
  if (Math.abs(tCurK - tNomK) <= 0.1) return isAtTemp;
  const nSafe = Math.max(0.2, Number(n) || 1.0);
  const egSafe = Number.isFinite(eg) ? eg : 1.11;
  const vt = getThermalVoltage(tempC);
  const nVt = nSafe * vt;
  const ratio = tCurK / tNomK;
  const expArg = Math.max(-70, Math.min(70, (ratio - 1) * (egSafe / nVt)));
  const thermalFactor = Math.pow(ratio, xti / nSafe) * Math.exp(expArg);
  if (!Number.isFinite(thermalFactor) || thermalFactor <= 0) return isAtTemp;
  return Math.max(1e-22, Math.min(1e-1, isAtTemp / thermalFactor));
}

/**
 * Extrae BV e IBV de puntos digitalizados en ruptura inversa (Zener/TVS).
 */
export function fitReverseBreakdown(rawPoints) {
  const valid = rawPoints
    .map(p => ({ V: Math.abs(p.V), I: Math.abs(p.I) }))
    .filter(p => p.V > 0.2 && p.I > 0 && Number.isFinite(p.V) && Number.isFinite(p.I))
    .sort((a, b) => a.I - b.I);
  if (valid.length === 0) return null;
  if (valid.length === 1) return { bv: valid[0].V, ibv: valid[0].I, rz: null };

  const mid = valid[Math.floor(valid.length / 2)];
  const first = valid[0];
  const last = valid[valid.length - 1];
  const dI = last.I - first.I;
  const rz = dI > 1e-9 ? Math.max(0, (last.V - first.V) / dI) : 0;
  return { bv: mid.V, ibv: mid.I, rz };
}

export function buildDiodeModelText({
  name,
  subType = 'D',
  is = 1e-14,
  n = 1.0,
  rs = 0.05,
  bv = 100,
  ibv = 1e-3,
  cjo = 15e-12,
  eg = 1.11,
  dir = 'UNI',
  rthJa = null,
  externalLib = false
}) {
  const cleanName = sanitizeSpiceName(name, 'D_CUSTOM');
  const params = [
    `IS=${is.toExponential(4)}`,
    `N=${Number(n).toFixed(4)}`,
    `RS=${formatSpiceCompact(rs)}`,
    `BV=${formatSpiceCompact(Math.abs(bv))}`,
    `IBV=${ibv.toExponential(2)}`,
    `CJO=${cjo.toExponential(2)}`,
    `EG=${Number(eg).toFixed(2)}`
  ];
  if (subType === 'TVS') params.push(`DIR=${dir === 'BI' ? 'BI' : 'UNI'}`);
  if (Number.isFinite(rthJa) && rthJa > 0) params.push(`RTHJA=${formatSpiceCompact(rthJa)}`);

  if (!externalLib) {
    const modelType = ['D', 'DZ', 'DS', 'TVS'].includes(subType) ? subType : 'D';
    return `.MODEL ${cleanName} ${modelType}(${params.join(' ')})`;
  }

  const stdParams = params.filter(p => !p.startsWith('DIR=') && !p.startsWith('RTHJA='));
  const lines = [
    `* WebSPICE Component Studio — Diode Model (${subType})`,
    `.SUBCKT ${cleanName} 1 2`,
    `D1 1 2 D_${cleanName}`
  ];
  if (subType === 'TVS' && dir === 'BI') {
    lines.push(`D2 2 1 D_${cleanName}`);
  }
  lines.push(`.MODEL D_${cleanName} D(${stdParams.join(' ')})`);
  lines.push(`.ENDS ${cleanName}`);
  return lines.join('\n');
}

/**
 * Calcula los parámetros SPICE de un condensador electrolítico desde C, tan(delta)@f e Iripple.
 */
export function computeElectrolyticParams({
  name,
  cInput = '100u',
  tanDelta = 0.12,
  fTanInput = '120',
  iRippleInput = '320m',
  tRatedC = 105,
  vRatedInput = '25',
  eslInput = '0',
  deltaTRated = 10,
  rthJaOverride = null
}) {
  const cVal = Math.max(1e-12, parseSpiceValue(cInput));
  const fTanHz = Math.max(1, parseSpiceValue(fTanInput));
  const td = Math.max(1e-4, Number(tanDelta) || 0.01);
  const iRipple = Math.max(0, parseSpiceValue(iRippleInput));
  const vRated = Math.max(1, parseSpiceValue(vRatedInput));
  const eslVal = Math.max(0, parseSpiceValue(eslInput));

  const esr = td / (2 * Math.PI * fTanHz * cVal);
  const xcAtF = 1 / (2 * Math.PI * fTanHz * cVal);
  const zAtF = Math.hypot(esr, xcAtF);
  const pMax = iRipple * iRipple * esr;
  const rthEst = pMax > 1e-6 ? (Math.max(1, Number(deltaTRated) || 10) / pMax) : 45;
  const rthFinal = Number.isFinite(rthJaOverride) && rthJaOverride > 0 ? rthJaOverride : rthEst;
  const fRes = eslVal > 0 ? 1 / (2 * Math.PI * Math.sqrt(cVal * eslVal)) : null;

  const cleanName = sanitizeSpiceName(name, 'CAP_EL_CUSTOM');
  const nativeModel = `.MODEL ${cleanName} C(C=${formatSpiceCompact(cVal)} ESR=${formatSpiceCompact(esr)} VRATED=${formatSpiceCompact(vRated)} IRIPPLE=${formatSpiceCompact(iRipple)} TRATED=${Number(tRatedC) || 105} RTHJA=${formatSpiceCompact(rthFinal)})`;

  const extLines = [
    `* WebSPICE Component Studio — Electrolytic Capacitor`,
    `* C=${formatSpiceCompact(cVal)}F, tan(d)=${td} @ ${formatSpiceCompact(fTanHz)}Hz => ESR=${formatSpiceCompact(esr)} Ohm`,
    `* Ripple Max=${formatSpiceCompact(iRipple)}A @ ${tRatedC}C (Pmax=${formatSpiceCompact(pMax)}W)`,
    `.SUBCKT ${cleanName} 1 2`,
    `R_ESR 1 n_int ${formatSpiceCompact(esr)}`
  ];
  if (eslVal > 0) {
    extLines.push(`L_ESL n_int n_cap ${formatSpiceCompact(eslVal)}`);
    extLines.push(`C1 n_cap 2 ${formatSpiceCompact(cVal)}`);
  } else {
    extLines.push(`C1 n_int 2 ${formatSpiceCompact(cVal)}`);
  }
  extLines.push(`.ENDS ${cleanName}`);

  return {
    name: cleanName,
    cVal,
    fTanHz,
    tanDelta: td,
    esr,
    xcAtF,
    zAtF,
    iRipple,
    tRatedC: Number(tRatedC) || 105,
    vRated,
    eslVal,
    fRes,
    pMax,
    rthEst,
    nativeModel,
    externalLibText: extLines.join('\n')
  };
}

/**
 * Calcula los parámetros SPICE de un transformador (LP, LS, K, RP, RS) desde ficha técnica.
 */
export function computeTransformerParams({
  name,
  vpRms = 230,
  vsRms = 12,
  va = 10,
  rpInput = '45',
  rsInput = '0.25',
  zpInput = '',
  zsInput = '',
  fTestInput = '50',
  zccInput = '',
  coreType = 'laminated',
  iMagPct = 6,
  rthJa = 28
}) {
  const vp = Math.max(0.1, Number(vpRms) || 230);
  const vs = Math.max(0.1, Number(vsRms) || 12);
  const vaVal = Math.max(0.05, Number(va) || 10);
  const rp = Math.max(1e-4, parseSpiceValue(rpInput));
  const rs = Math.max(1e-4, parseSpiceValue(rsInput));
  const fTestHz = Math.max(1, parseSpiceValue(fTestInput));
  const zp = parseSpiceValue(zpInput);
  const zs = parseSpiceValue(zsInput);
  const zcc = parseSpiceValue(zccInput);

  const n = vs / vp;
  const ipNom = vaVal / vp;
  const isNom = vaVal / vs;

  let lp;
  let lpSource = 'measured_zp';
  if (zpInput && String(zpInput).trim() !== '' && zp > rp) {
    lp = Math.sqrt(zp * zp - rp * rp) / (2 * Math.PI * fTestHz);
  } else {
    lpSource = 'estimated_va';
    const imag = Math.max(1e-4, ipNom * (Math.max(0.5, Number(iMagPct) || 6) / 100));
    const xm = vp / imag;
    lp = xm / (2 * Math.PI * fTestHz);
  }

  let ls = n * n * lp;
  if (zsInput && String(zsInput).trim() !== '' && zs > rs && lpSource === 'estimated_va') {
    ls = Math.sqrt(zs * zs - rs * rs) / (2 * Math.PI * fTestHz);
    lp = ls / (n * n);
    lpSource = 'measured_zs';
  }

  const coreDefaults = { laminated: 0.995, toroidal: 0.998, ferrite: 0.99 };
  let k = coreDefaults[coreType] || 0.995;
  let kSource = 'core_preset';
  if (zccInput && String(zccInput).trim() !== '' && zcc > 0) {
    const rRef = rp + rs / (n * n);
    const xLeak = Math.sqrt(Math.max(0, zcc * zcc - rRef * rRef));
    const lLeak = xLeak / (2 * Math.PI * fTestHz);
    k = Math.max(0.5, Math.min(0.9999, Math.sqrt(Math.max(0.01, 1 - lLeak / Math.max(1e-9, lp)))));
    kSource = 'measured_zcc';
  }

  const pCu = ipNom * ipNom * rp + isNom * isNom * rs;
  const effPct = (vaVal / (vaVal + pCu)) * 100;

  const cleanName = sanitizeSpiceName(name, 'XFMR_CUSTOM');
  const rthPart = Number.isFinite(rthJa) && rthJa > 0 ? ` RTHJA=${formatSpiceCompact(rthJa)}` : '';
  const nativeModel = `.MODEL ${cleanName} XFMR(LP=${formatSpiceCompact(lp)} LS=${formatSpiceCompact(ls)} K=${k.toFixed(5)} RP=${formatSpiceCompact(rp)} RS=${formatSpiceCompact(rs)}${rthPart})`;

  const externalLibText = [
    `* WebSPICE Component Studio — Transformer Model (${vp}V -> ${vs}V, ${vaVal}VA)`,
    `* n=${n.toFixed(4)}, Iprim=${formatSpiceCompact(ipNom)}A, Isec=${formatSpiceCompact(isNom)}A`,
    `.SUBCKT ${cleanName} P1 P2 S1 S2`,
    `R_P P1 p_int ${formatSpiceCompact(rp)}`,
    `L_P p_int P2 ${formatSpiceCompact(lp)}`,
    `R_S S1 s_int ${formatSpiceCompact(rs)}`,
    `L_S s_int S2 ${formatSpiceCompact(ls)}`,
    `K1 L_P L_S ${k.toFixed(5)}`,
    `.ENDS ${cleanName}`
  ].join('\n');

  return {
    name: cleanName,
    vp, vs, va: vaVal, n,
    rp, rs, lp, ls, k,
    lpSource, kSource,
    ipNom, isNom, pCu, effPct,
    nativeModel,
    externalLibText
  };
}

/**
 * Ajusta un termistor NTC: R(T) = R25 * exp(BETA * (1/(T+273.15) - 1/298.15))
 */
export function fitNtcCurve(points, fallbackR25 = 10000, fallbackBeta = 3950) {
  const valid = (points || []).filter(p => Number.isFinite(p.T) && Number.isFinite(p.R) && p.R > 0 && p.T > -200);
  if (valid.length === 0) return null;
  if (valid.length === 1) {
    const p = valid[0];
    const x = 1 / (p.T + 273.15) - 1 / 298.15;
    const r25 = p.R / Math.exp(fallbackBeta * x);
    return { R25: r25, BETA: fallbackBeta, rmsErrPct: 0 };
  }

  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of valid) {
    const x = 1 / (p.T + 273.15) - 1 / 298.15;
    const y = Math.log(p.R);
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const n = valid.length;
  const denom = n * sxx - sx * sx;
  let beta = Math.abs(denom) > 1e-18 ? (n * sxy - sx * sy) / denom : fallbackBeta;
  beta = Math.max(100, Math.min(12000, beta));
  const lnR25 = (sy - beta * sx) / n;
  const r25 = Math.max(1e-3, Math.min(1e9, Math.exp(lnR25)));

  let sqPct = 0;
  for (const p of valid) {
    const x = 1 / (p.T + 273.15) - 1 / 298.15;
    const rPred = r25 * Math.exp(beta * x);
    const err = (rPred - p.R) / p.R;
    sqPct += err * err;
  }
  return {
    R25: r25,
    BETA: beta,
    rmsErrPct: Math.sqrt(sqPct / n) * 100
  };
}

/**
 * Ajusta un termistor PTC cerámico mediante sigmoide en ln(R):
 * ln R(T) = ln(R25) + ln(Rmax/R25) / (1 + exp(-ks * (T - Ts)))
 */
export function fitPtcCurve(points) {
  const valid = (points || [])
    .filter(p => Number.isFinite(p.T) && Number.isFinite(p.R) && p.R > 0)
    .sort((a, b) => a.T - b.T);
  if (valid.length < 2) return null;

  const rMinObs = Math.min(...valid.map(p => p.R));
  const rMaxObs = Math.max(...valid.map(p => p.R));
  let r25 = rMinObs;
  let rMax = Math.max(r25 * 2.5, rMaxObs);
  const tMin = valid[0].T;
  const tMax = valid[valid.length - 1].T;
  let ts = 0.5 * (tMin + tMax);
  const lnMid = 0.5 * (Math.log(r25) + Math.log(rMax));
  for (let i = 0; i < valid.length - 1; i++) {
    const y0 = Math.log(valid[i].R);
    const y1 = Math.log(valid[i + 1].R);
    if ((y0 <= lnMid && y1 >= lnMid) || (y0 >= lnMid && y1 <= lnMid)) {
      const f = Math.abs(y1 - y0) > 1e-9 ? (lnMid - y0) / (y1 - y0) : 0.5;
      ts = valid[i].T + f * (valid[i + 1].T - valid[i].T);
      break;
    }
  }
  let ks = 0.18;

  const evalLoss = (tr25, trMax, tts, tks) => {
    const ln0 = Math.log(tr25);
    const span = Math.log(trMax / tr25);
    let loss = 0;
    for (const p of valid) {
      const sig = 1 / (1 + Math.exp(Math.max(-40, Math.min(40, -tks * (p.T - tts)))));
      const d = (ln0 + sig * span) - Math.log(p.R);
      loss += d * d;
    }
    return loss;
  };

  let bestLoss = evalLoss(r25, rMax, ts, ks);
  let stepTs = Math.max(2, (tMax - tMin) * 0.15);
  let stepKs = 0.08;
  let stepLogR = 0.35;
  for (let iter = 0; iter < 30; iter++) {
    for (const dTs of [-stepTs, 0, stepTs]) {
      const cand = ts + dTs;
      const l = evalLoss(r25, rMax, cand, ks);
      if (l < bestLoss) { bestLoss = l; ts = cand; }
    }
    for (const dKs of [-stepKs, 0, stepKs]) {
      const cand = Math.max(0.02, Math.min(1.5, ks + dKs));
      const l = evalLoss(r25, rMax, ts, cand);
      if (l < bestLoss) { bestLoss = l; ks = cand; }
    }
    for (const dR of [-stepLogR, 0, stepLogR]) {
      const cand = Math.max(1e-3, r25 * Math.exp(dR));
      if (cand * 1.5 < rMax) {
        const l = evalLoss(cand, rMax, ts, ks);
        if (l < bestLoss) { bestLoss = l; r25 = cand; }
      }
    }
    for (const dM of [-stepLogR, 0, stepLogR]) {
      const cand = Math.min(1e9, Math.max(r25 * 2, rMax * Math.exp(dM)));
      const l = evalLoss(r25, cand, ts, ks);
      if (l < bestLoss) { bestLoss = l; rMax = cand; }
    }
    stepTs *= 0.82; stepKs *= 0.82; stepLogR *= 0.82;
  }

  let sqPct = 0;
  const ln0 = Math.log(r25), span = Math.log(rMax / r25);
  for (const p of valid) {
    const sig = 1 / (1 + Math.exp(Math.max(-40, Math.min(40, -ks * (p.T - ts)))));
    const rPred = Math.exp(ln0 + sig * span);
    const err = (rPred - p.R) / p.R;
    sqPct += err * err;
  }

  return {
    R25: r25,
    TS: ts,
    KS: ks,
    RMAX: rMax,
    rmsErrPct: Math.sqrt(sqPct / valid.length) * 100
  };
}

/**
 * Ajusta curva Log-Log Time-to-Trip vs Fault Current de un fusible PPTC:
 * t_trip(I) = tauTh * ln( (I/Itrig)^p / ((I/Itrig)^p - 1) )
 */
export function fitPptcTimeCurrentCurve(points, { ih = 0.75, it = 1.5 } = {}) {
  const iTrig = Math.max(1e-3, 0.5 * ((Number(ih) || 0.75) + (Number(it) || 1.5)));
  const valid = (points || []).filter(p => Number.isFinite(p.I) && Number.isFinite(p.t) && p.t > 0 && p.I > iTrig * 1.02);
  if (valid.length === 0) return null;

  let best = null;
  for (let pExp = 1.3; pExp <= 3.801; pExp += 0.025) {
    let sumLogTau = 0;
    const gLogs = [];
    for (const pt of valid) {
      const ratio = Math.pow(pt.I / iTrig, pExp);
      const g = Math.log(ratio / (ratio - 1));
      gLogs.push(g);
      sumLogTau += Math.log(pt.t) - Math.log(Math.max(1e-9, g));
    }
    const tauTh = Math.max(1e-3, Math.min(500, Math.exp(sumLogTau / valid.length)));
    let sse = 0;
    for (let k = 0; k < valid.length; k++) {
      const tPred = tauTh * gLogs[k];
      const d = Math.log(tPred) - Math.log(valid[k].t);
      sse += d * d;
    }
    if (!best || sse < best.sse) {
      best = { pExp, tauTh, sse };
    }
  }

  let sqPct = 0;
  for (const pt of valid) {
    const ratio = Math.pow(pt.I / iTrig, best.pExp);
    const tPred = best.tauTh * Math.log(ratio / (ratio - 1));
    const err = (tPred - pt.t) / pt.t;
    sqPct += err * err;
  }
  const topPt = valid.reduce((a, b) => (b.I > a.I ? b : a), valid[0]);

  return {
    pExp: best.pExp,
    tauTh: best.tauTh,
    iTest: topPt.I,
    tTripTest: topPt.t,
    rmsErrPct: Math.sqrt(sqPct / valid.length) * 100
  };
}

export function buildThermistorModelText({
  name,
  kind = 'NTC',
  r25 = 10000,
  beta = 3950,
  ts = 80,
  ks = 0.18,
  rMax = 1e6,
  rthJa = 150,
  tauTh = 1.5,
  externalLib = false
}) {
  const cleanName = sanitizeSpiceName(name, kind === 'NTC' ? 'NTC_CUSTOM' : 'PTC_CUSTOM');
  if (!externalLib) {
    if (kind === 'NTC') {
      return `.MODEL ${cleanName} NTC(R25=${formatSpiceCompact(r25)} BETA=${Math.round(beta)} RTHJA=${formatSpiceCompact(rthJa)} TAUTH=${formatSpiceCompact(tauTh)})`;
    }
    return `.MODEL ${cleanName} PTC(R25=${formatSpiceCompact(r25)} TS=${Number(ts).toFixed(1)} KS=${Number(ks).toFixed(3)} RMAX=${formatSpiceCompact(rMax)} RTHJA=${formatSpiceCompact(rthJa)} TAUTH=${formatSpiceCompact(tauTh)})`;
  }
  const lines = [
    `* WebSPICE Component Studio — ${kind} Thermistor Behavioral Model`,
    `.SUBCKT ${cleanName} 1 2`
  ];
  if (kind === 'NTC') {
    lines.push(`B_NTC 1 2 I=V(1,2)/(${formatSpiceCompact(r25)}*exp(${Math.round(beta)}*(1/(TEMP+273.15)-1/298.15)))`);
  } else {
    lines.push(`B_PTC 1 2 I=V(1,2)/exp(ln(${formatSpiceCompact(r25)})+ln(${formatSpiceCompact(rMax)}/${formatSpiceCompact(r25)})/(1+exp(-${Number(ks).toFixed(3)}*(TEMP-${Number(ts).toFixed(1)}))))`);
  }
  lines.push(`.ENDS ${cleanName}`);
  return lines.join('\n');
}

export function buildPptcModelText({
  name,
  ih = 0.75,
  it = 1.5,
  vMax = 33,
  pd = 1.5,
  rMin = 0.18,
  r1Max = 1.0,
  iTest = 8.0,
  tTripTest = 0.3,
  pExp = 2.0,
  tTrip = 125,
  derate85 = 0.43,
  rthJa = 68,
  tauTh = null,
  externalLib = false
}) {
  const cleanName = sanitizeSpiceName(name, 'PPTC_CUSTOM');
  if (!externalLib) {
    const tauPart = Number.isFinite(tauTh) && tauTh > 0 ? ` TAUTH=${formatSpiceCompact(tauTh)}` : '';
    return `.MODEL ${cleanName} PPTC(IH=${formatSpiceCompact(ih)} IT=${formatSpiceCompact(it)} VMAX=${formatSpiceCompact(vMax)} PD=${formatSpiceCompact(pd)} RMIN=${formatSpiceCompact(rMin)} R1MAX=${formatSpiceCompact(r1Max)} ITEST=${formatSpiceCompact(iTest)} TTRIPTEST=${formatSpiceCompact(tTripTest)} PEXP=${Number(pExp).toFixed(2)} TTRIP=${Number(tTrip).toFixed(0)} DERATE85=${Number(derate85).toFixed(2)} RTHJA=${formatSpiceCompact(rthJa)}${tauPart})`;
  }
  const rCold = 0.5 * (Math.max(1e-4, rMin) + Math.max(rMin, r1Max));
  return [
    `* WebSPICE Component Studio — PPTC Resettable Fuse (IH=${ih}A, IT=${it}A, Vmax=${vMax}V, Pd=${pd}W)`,
    `.SUBCKT ${cleanName} 1 2`,
    `R_COLD 1 2 ${formatSpiceCompact(rCold)}`,
    `.ENDS ${cleanName}`
  ].join('\n');
}

/**
 * Detecta si un eje calibrado en escala Lineal abarca >= 1 década con extremos positivos
 * (patrón clásico de gráfica logarítmica olvidada en Lineal).
 */
export function detectSuspiciousLinearScale(v1, v2, scale = 'linear') {
  if (scale !== 'linear') return { suspicious: false, ratio: 1, decades: 0 };
  if (!Number.isFinite(v1) || !Number.isFinite(v2) || v1 <= 0 || v2 <= 0) {
    return { suspicious: false, ratio: 1, decades: 0 };
  }
  const ratio = Math.max(v2 / v1, v1 / v2);
  const decades = Math.log10(ratio);
  return { suspicious: ratio >= 49.9, ratio, decades };
}

/**
 * Calcula KP (A/V²) de un MOSFET Level-1 a partir de VGS(th) y RDS(on) medido a VGS_test.
 * En zona lineal (VDS pequeño): RDS(on) ≈ 1 / (KP * (|VGS_test| - |VTO|)).
 */
export function computeMosfetKpFromRdson(vto, rdsOn, vgsTest) {
  const overdrive = Math.abs(vgsTest) - Math.abs(vto);
  if (!Number.isFinite(rdsOn) || rdsOn <= 0 || !Number.isFinite(overdrive) || overdrive <= 0.05) {
    return null;
  }
  return 1 / (rdsOn * overdrive);
}

/**
 * Ajusta parámetros Level-1 (VTO, KP) de un MOSFET desde puntos de su curva de transferencia ID(VGS)
 * usando regresión lineal exacta sobre sqrt(|ID|) = a * |VGS| + b.
 */
export function fitMosfetTransfer(rawPoints, { pol = 'NMOS', vdsTest = 10, lambda = 0.01 } = {}) {
  const valid = (rawPoints || [])
    .map(p => ({ vgs: Math.abs(p.vgs ?? p.V ?? p.x), id: Math.abs(p.id ?? p.I ?? p.y) }))
    .filter(p => Number.isFinite(p.vgs) && Number.isFinite(p.id) && p.vgs > 0 && p.id > 0)
    .sort((a, b) => a.vgs - b.vgs);
  if (valid.length < 2) return null;

  const n = valid.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of valid) {
    const x = p.vgs;
    const y = Math.sqrt(p.id);
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-18) return null;

  const slope = (n * sxy - sx * sy) / denom;
  if (slope <= 1e-9) return null;
  const intercept = (sy - slope * sx) / n;
  const vtoMag = Math.max(0.1, Math.min(15, -intercept / slope));
  const lamFactor = 1 + Math.max(0, lambda) * Math.max(0, Math.abs(vdsTest));
  const kp = Math.max(1e-5, (2 * slope * slope) / lamFactor);

  // Calcular RMSE en corriente y error RMS porcentual
  let sse = 0;
  let ssePct = 0;
  for (const p of valid) {
    const ov = Math.max(0, p.vgs - vtoMag);
    const idPred = 0.5 * kp * ov * ov * lamFactor;
    const diff = idPred - p.id;
    sse += diff * diff;
    const rel = diff / Math.max(1e-9, p.id);
    ssePct += rel * rel;
  }
  const rmseI = Math.sqrt(sse / n);
  const rmsErrPct = Math.sqrt(ssePct / n) * 100;
  const vto = pol === 'PMOS' ? -vtoMag : vtoMag;
  return { vto, kp, lambda: Math.max(0, lambda), rmseI, rmsErrPct, count: n };
}

export function buildMosfetModelText({
  name,
  pol = 'NMOS',
  vto = 2.0,
  kp = 1.0,
  lambda = 0.01,
  rthJa = null,
  externalLib = false
}) {
  const kind = pol === 'PMOS' ? 'PMOS' : 'NMOS';
  const cleanName = sanitizeSpiceName(name, kind === 'PMOS' ? 'PMOS_CUSTOM' : 'NMOS_CUSTOM');
  const vtoSigned = kind === 'PMOS' ? -Math.abs(vto) : Math.abs(vto);
  const params = [
    `VTO=${Number(vtoSigned).toFixed(3)}`,
    `KP=${formatSpiceCompact(Math.max(1e-5, kp))}`,
    `LAMBDA=${Number(Math.max(0, lambda)).toFixed(4)}`
  ];
  if (!externalLib && Number.isFinite(rthJa) && rthJa > 0) {
    params.push(`RTHJA=${formatSpiceCompact(rthJa)}`);
  }
  const line = `.MODEL ${cleanName} ${kind}(${params.join(' ')})`;
  if (!externalLib) return line;
  return `* WebSPICE Component Studio — ${kind} Level-1 Model\n${line}`;
}

/**
 * Convierte IS(tempC) de un BJT al valor nominal SPICE IS(TNOM=27°C) con EG=1.11 eV, XTI=3.
 */
export function convertBjtIsToTnom(isAtTemp, tempC = 25, eg = 1.11, xti = 3) {
  const tNomK = 300.15;
  const tCurK = (Number.isFinite(tempC) ? tempC : 25) + 273.15;
  if (Math.abs(tCurK - tNomK) <= 0.1) return isAtTemp;
  const vt = getThermalVoltage(tCurK - 273.15);
  const factor = Math.pow(tCurK / tNomK, xti) * Math.exp((tCurK / tNomK - 1) * (eg / vt));
  if (!Number.isFinite(factor) || factor <= 0) return isAtTemp;
  return Math.max(1e-22, Math.min(1e-6, isAtTemp / factor));
}

/**
 * Calcula IS(TNOM=27°C) de un BJT Ebers-Moll a partir de un punto típico (VBE, IC) a temperatura tempC.
 */
export function computeBjtIsFromPoint(vbe, ic, tempC = 25, nf = 1.0) {
  const v = Math.abs(vbe);
  const i = Math.abs(ic);
  if (!Number.isFinite(v) || !Number.isFinite(i) || v <= 0.05 || i <= 0) return null;
  const nfSafe = Math.max(0.5, Math.min(3.0, Number(nf) || 1.0));
  const nVt = nfSafe * getThermalVoltage(tempC);
  const expArg = Math.min(700, v / nVt);
  const denom = Math.exp(expArg) - 1;
  if (denom <= 0) return null;
  const isAtTemp = Math.max(1e-22, Math.min(1e-6, i / denom));
  return convertBjtIsToTnom(isAtTemp, tempC);
}

/**
 * Ajusta IS(TNOM=27°C) y NF de un BJT (modelo Ebers-Moll) a partir de puntos capturados en curva IC(VBE).
 */
export function fitBjtTransfer(rawPoints, tempC = 25) {
  const valid = (rawPoints || [])
    .map(p => ({ vbe: Math.abs(p.vbe ?? p.V ?? p.x), ic: Math.abs(p.ic ?? p.I ?? p.y) }))
    .filter(p => Number.isFinite(p.vbe) && Number.isFinite(p.ic) && p.vbe > 0.1 && p.ic > 0)
    .sort((a, b) => a.vbe - b.vbe);
  if (valid.length < 1) return null;

  const vt = getThermalVoltage(tempC);
  let nf = 1.0;
  if (valid.length >= 2) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const p of valid) {
      const x = Math.log(p.ic);
      const y = p.vbe;
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    const denom = valid.length * sxx - sx * sx;
    if (Math.abs(denom) > 1e-12) {
      const slope = (valid.length * sxy - sx * sy) / denom;
      if (Number.isFinite(slope) && slope > 0) {
        nf = Math.max(0.7, Math.min(2.5, slope / vt));
      }
    }
  }

  const nVt = nf * vt;
  const lnIsVals = valid.map(p => Math.log(p.ic) - p.vbe / nVt);
  const meanLnIs = lnIsVals.reduce((a, b) => a + b, 0) / lnIsVals.length;
  const isAtTemp = Math.max(1e-22, Math.min(1e-6, Math.exp(meanLnIs)));

  let sseLog = 0;
  let sseV = 0;
  for (const p of valid) {
    const icPred = isAtTemp * (Math.exp(Math.min(700, p.vbe / nVt)) - 1);
    const d = Math.log10(Math.max(1e-18, icPred)) - Math.log10(p.ic);
    sseLog += d * d;
    const vbePred = nVt * Math.log(p.ic / isAtTemp + 1);
    const dv = vbePred - p.vbe;
    sseV += dv * dv;
  }
  const rmseDec = Math.sqrt(sseLog / valid.length);
  const rmseV = Math.sqrt(sseV / valid.length);
  const is = convertBjtIsToTnom(isAtTemp, tempC);

  return { is, isAtTemp, nf, nfEst: nf, rmseDec, rmseV, count: valid.length };
}

export function buildBjtModelText({
  name,
  pol = 'NPN',
  is = 1e-14,
  nf = 1.0,
  bf = 200,
  vaf = 80,
  br = 4,
  rthJa = null,
  externalLib = false
}) {
  const kind = pol === 'PNP' ? 'PNP' : 'NPN';
  const cleanName = sanitizeSpiceName(name, kind === 'PNP' ? 'PNP_CUSTOM' : 'NPN_CUSTOM');
  const nfSafe = Math.max(0.5, Math.min(3.0, Number(nf) || 1.0));
  const params = [
    `IS=${Math.max(1e-22, is).toExponential(3)}`,
    `NF=${nfSafe.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}`,
    `BF=${Math.max(1, Number(bf) || 100).toFixed(1).replace(/\.0$/, '')}`,
    `VAF=${Math.max(5, Number(vaf) || 80).toFixed(1).replace(/\.0$/, '')}`,
    `BR=${Math.max(0.1, Number(br) || 4).toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}`
  ];
  if (!externalLib && Number.isFinite(rthJa) && rthJa > 0) {
    params.push(`RTHJA=${formatSpiceCompact(rthJa)}`);
  }
  const line = `.MODEL ${cleanName} ${kind}(${params.join(' ')})`;
  if (!externalLib) return line;
  return `* WebSPICE Component Studio — ${kind} Ebers-Moll Model\n${line}`;
}
