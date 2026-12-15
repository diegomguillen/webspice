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
