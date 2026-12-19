// ============================================================================
// MOTOR NUMÉRICO SPICE (MNA REAL/COMPLEJO + NEWTON-RAPHSON + MÉTRICAS)
// ============================================================================

import { parseSpiceValue } from './utils.js';
import { evalPwlTypedAtTime, evalPwlIvWithDerivative } from './csv-source.js';
import { APP, getAmbientTempC, getThermalVoltage } from './state.js';
import {
  DEFAULT_RTH_JA,
  PACKAGE_THERMAL_PRESETS,
  evalNtcResistance,
  evalPtcResistance,
  computePptcColdResistance,
  computePptcDeratingFactor,
  computePptcTauTh
} from './components.js';

export function solveLinearSystem(A, b) {
  const n = b.length;
  if (n === 0) return [];
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(M[row][col]);
      if (v > maxVal) {
        maxVal = v;
        maxRow = row;
      }
    }
    if (maxVal < 1e-18) {
      M[col][col] = 1e-12;
    } else if (maxRow !== col) {
      const tmp = M[col];
      M[col] = M[maxRow];
      M[maxRow] = tmp;
    }

    const pivot = M[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = M[row][col] / pivot;
      if (factor === 0) continue;
      for (let k = col; k <= n; k++) {
        M[row][k] -= factor * M[col][k];
      }
    }
  }

  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) {
      sum -= M[i][j] * x[j];
    }
    x[i] = sum / M[i][i];
  }
  return x;
}

export function solveComplexLinearSystem(A, b) {
  const n = b.length;
  if (n === 0) return [];
  const M = A.map((row, i) => [
    ...row.map(c => ({ re: c.re, im: c.im })),
    { re: b[i].re, im: b[i].im }
  ]);

  const cAbs = c => Math.hypot(c.re, c.im);
  const cSub = (a, b) => ({ re: a.re - b.re, im: a.im - b.im });
  const cMul = (a, b) => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
  const cDiv = (a, b) => {
    const d = b.re * b.re + b.im * b.im || 1e-24;
    return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
  };

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    let maxVal = cAbs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = cAbs(M[row][col]);
      if (v > maxVal) {
        maxVal = v;
        maxRow = row;
      }
    }
    if (maxVal < 1e-18) {
      M[col][col] = { re: 1e-12, im: 0 };
    } else if (maxRow !== col) {
      const tmp = M[col];
      M[col] = M[maxRow];
      M[maxRow] = tmp;
    }

    const pivot = M[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = cDiv(M[row][col], pivot);
      for (let k = col; k <= n; k++) {
        M[row][k] = cSub(M[row][k], cMul(factor, M[col][k]));
      }
    }
  }

  const x = Array.from({ length: n }, () => ({ re: 0, im: 0 }));
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) {
      sum = cSub(sum, cMul(M[i][j], x[j]));
    }
    x[i] = cDiv(sum, M[i][i]);
  }
  return x;
}

export function evalSourceAtTime(el, t, isDC = false) {
  if (isDC) return el.dc;
  if (el.wave === 'SIN') {
    return el.sinOffset + el.sinAmp * Math.sin(2 * Math.PI * el.sinFreq * t);
  } else if (el.wave === 'PULSE') {
    const per = el.pulseFreq > 0 ? 1 / el.pulseFreq : 1e-3;
    const td = el.pulseTd || 0;
    if (t < td) return el.pulseV1;
    const phase = (((t - td) % per) + per) % per;
    const tr = (el.pulseTr !== null && el.pulseTr !== undefined) ? Math.max(1e-12, el.pulseTr) : per * 0.01;
    const tf = (el.pulseTf !== null && el.pulseTf !== undefined) ? Math.max(1e-12, el.pulseTf) : per * 0.01;
    const pw = per * el.pulseDuty;
    const v1 = el.pulseV1;
    const v2 = el.pulseV2;
    if (phase < tr) return v1 + (v2 - v1) * (phase / tr);
    if (phase < tr + pw) return v2;
    if (phase < tr + pw + tf) return v2 - (v2 - v1) * ((phase - tr - pw) / tf);
    return v1;
  } else if (el.wave === 'PWL' && el.pwlTimes?.length && el.pwlValues?.length) {
    return evalPwlTypedAtTime(el.pwlTimes, el.pwlValues, t, el.pwlEndMode || 'hold');
  } else if (el.wave === 'PWL' && el.pwlPoints?.length) {
    const pts = el.pwlPoints;
    const n = pts.length;
    if (n === 1) return pts[0].v;
    if (t <= pts[0].t) return pts[0].v;
    if (t >= pts[n - 1].t) return pts[n - 1].v;
    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].t < t) lo = mid;
      else hi = mid;
    }
    const dtSeg = pts[hi].t - pts[lo].t;
    return dtSeg > 0 ? pts[lo].v + (pts[hi].v - pts[lo].v) * ((t - pts[lo].t) / dtSeg) : pts[hi].v;
  }
  return el.dc;
}

export function evalElectronicLoad(el, v, t = 0, isDC = false) {
  if (el.mode === 'CSV_CC') {
    const rawTarget = (isDC || !el.pwlTimes?.length)
      ? (el.dc ?? 0)
      : evalPwlTypedAtTime(el.pwlTimes, el.pwlValues, t, el.pwlEndMode || 'hold');
    const iSet = Math.max(0, rawTarget);
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    const th = Math.tanh(v / 0.05);
    return { i: iSet * th + 1e-9 * v, g: (iSet / 0.05) * (1 - th * th) + 1e-9 };
  }
  if (el.mode === 'CSV_CP') {
    const rawTarget = (isDC || !el.pwlTimes?.length)
      ? (el.dc ?? 0)
      : evalPwlTypedAtTime(el.pwlTimes, el.pwlValues, t, el.pwlEndMode || 'hold');
    const pSet = Math.max(0, rawTarget);
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    if (v < 0.2) {
      const gLin = pSet / 0.04;
      return { i: gLin * v, g: gLin + 1e-9 };
    }
    return { i: pSet / v, g: 1e-4 };
  }
  if (el.mode === 'CSV_CR') {
    const rawTarget = (isDC || !el.pwlTimes?.length)
      ? (el.dc ?? 1e6)
      : evalPwlTypedAtTime(el.pwlTimes, el.pwlValues, t, el.pwlEndMode || 'hold');
    if (rawTarget <= 0) return { i: v * 1e-9, g: 1e-9 };
    const rEff = Math.max(1e-3, rawTarget);
    const g = 1 / rEff;
    return { i: v * g, g };
  }
  if (el.mode === 'CSV_IV') {
    if (el.ivVolts?.length && el.ivCurrents?.length) {
      return evalPwlIvWithDerivative(el.ivVolts, el.ivCurrents, v);
    }
    const iSet = Math.max(0, el.dc ?? 0);
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    const th = Math.tanh(v / 0.05);
    return { i: iSet * th + 1e-9 * v, g: (iSet / 0.05) * (1 - th * th) + 1e-9 };
  }
  if (el.mode === 'CR') {
    const g = 1 / el.rSet;
    return { i: v * g, g };
  }
  if (el.mode === 'CC') {
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    const th = Math.tanh(v / 0.05);
    return { i: el.iSet * th + 1e-9 * v, g: (el.iSet / 0.05) * (1 - th * th) + 1e-9 };
  }
  if (el.mode === 'CP') {
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    if (v < 0.2) {
      const gLin = el.pSet / 0.04;
      return { i: gLin * v, g: gLin + 1e-9 };
    }
    return { i: el.pSet / v, g: 1e-4 };
  }
  if (el.mode === 'EXP') {
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    const arg = Math.min(20, v / el.vScale);
    const e = Math.exp(arg);
    return { i: el.i0 * (e - 1), g: (el.i0 / el.vScale) * e + 1e-9 };
  }
  if (el.mode === 'LOG') {
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    const u = 1 + v / el.vScale;
    return { i: el.i0 * Math.log(u), g: el.i0 / (el.vScale * u) + 1e-9 };
  }
  if (el.mode === 'POLY') {
    if (v <= 0) return { i: v * 1e-9, g: 1e-9 };
    return { i: el.i0 + el.k1 * v + el.k2 * v * v, g: Math.max(1e-9, el.k1 + 2 * el.k2 * v) };
  }
  return { i: 0, g: 1e-9 };
}

function solveJunctionWithRs(vTotal, iSat, vTherm, rs) {
  const safeIs = Math.max(1e-60, iSat);
  const maxArg = Math.min(700, Math.log(1e9 / safeIs));
  let vj = Math.min(vTotal, vTherm * Math.log(1 + Math.max(0, vTotal / rs) / safeIs));
  for (let k = 0; k < 16; k++) {
    const expV = Math.exp(Math.min(maxArg, vj / vTherm));
    const iJ = iSat * (expV - 1);
    const gJ = (iSat / vTherm) * expV;
    const f = vj + rs * iJ - vTotal;
    const step = f / (1 + rs * gJ);
    vj -= Math.max(-10 * vTherm, Math.min(10 * vTherm, step));
    if (Math.abs(step) < 1e-11) break;
  }
  const expV = Math.exp(Math.min(maxArg, vj / vTherm));
  const id = iSat * (expV - 1);
  const gJ = (iSat / vTherm) * expV;
  const gd = gJ / (1 + rs * gJ) + 1e-12;
  return { id, gd };
}

export function evalDiode(el, vd, Vt) {
  const nVt = el.n * Vt;
  const bv = el.bv || 100;
  const rs = Math.max(1e-4, el.rs || 0.05);
  const tNomK = 300.15;
  const tCurK = (Vt * 1.602176634e-19) / 1.380649e-23;
  const eg = el.eg ?? 1.11;
  const xti = el.xti ?? 3;
  const isTemp = (Math.abs(tCurK - tNomK) > 0.1)
    ? el.is * Math.pow(tCurK / tNomK, xti / el.n) * Math.exp((tCurK / tNomK - 1) * (eg / nVt))
    : el.is;

  if (el.subType === 'TVS' && el.dir === 'BI') {
    const absVd = Math.abs(vd);
    const sign = vd >= 0 ? 1 : -1;
    if (absVd > bv) {
      const { id, gd } = solveJunctionWithRs(absVd - bv, el.ibv || 1e-3, Vt, rs);
      return { id: sign * id, gd };
    }
    return { id: 1e-9 * vd, gd: 1e-9 };
  }

  if (vd < -bv) {
    const { id, gd } = solveJunctionWithRs(-(vd + bv), el.ibv || isTemp, Vt, rs);
    return { id: -id, gd };
  }

  if (vd > 0) {
    return solveJunctionWithRs(vd, isTemp, nVt, rs);
  }
  const expVal = Math.exp(Math.max(-60, vd / nVt));
  return {
    id: isTemp * (expVal - 1),
    gd: (isTemp / nVt) * expVal + 1e-12
  };
}

export function evalBjtEbersMoll(el, vB, vC, vE, Vt) {
  const pol = el.type === 'NPN' ? 1 : -1;
  const nf = el.nf || 1;
  const nr = el.nr || 1;
  const br = el.br || 1;
  const nVtF = nf * Vt;
  const nVtR = nr * Vt;

  const tNomK = 300.15;
  const tCurK = (Vt * 1.602176634e-19) / 1.380649e-23;
  const eg = el.eg ?? 1.11;
  const xti = el.xti ?? 3;
  const isTemp = (Math.abs(tCurK - tNomK) > 0.1)
    ? el.is * Math.pow(tCurK / tNomK, xti) * Math.exp((tCurK / tNomK - 1) * (eg / Vt))
    : el.is;

  const vbeRaw = pol * (vB - vE);
  const vbcRaw = pol * (vB - vC);
  const vbe = vbeRaw > 0.9 ? 0.9 + Math.log(1 + (vbeRaw - 0.9) / nVtF) * nVtF : Math.max(-40 * nVtF, vbeRaw);
  const vbc = vbcRaw > 0.9 ? 0.9 + Math.log(1 + (vbcRaw - 0.9) / nVtR) * nVtR : Math.max(-40 * nVtR, vbcRaw);
  const vce = pol * (vC - vE);

  const expBE = Math.exp(vbe / nVtF);
  const expBC = Math.exp(vbc / nVtR);
  const iF = isTemp * (expBE - 1);
  const iR = isTemp * (expBC - 1);
  const early = 1 + Math.max(0, vce) / el.vaf;

  const dVbeScale = vbeRaw > 0.9 ? (1 / (1 + (vbeRaw - 0.9) / nVtF)) : 1;
  const dVbcScale = vbcRaw > 0.9 ? (1 / (1 + (vbcRaw - 0.9) / nVtR)) : 1;
  const gF = (isTemp / nVtF) * expBE * dVbeScale;
  const gR = (isTemp / nVtR) * expBC * dVbcScale;
  const gpi = gF / el.bf + 1e-11;
  const gmu = gR / br + 1e-11;
  const gm = gF * early;
  const gmr = gR * early;
  const go = (vce > 0 ? (iF - iR) / el.vaf : 0) + 1e-11;

  const iBE = pol * (iF / el.bf);
  const iBC = pol * (iR / br);
  const iT = pol * (iF - iR) * early;
  const ib = iBE + iBC;
  const ic = iT - iBC;

  return { pol, vbe: vbeRaw, vbc: vbcRaw, vce, gpi, gmu, gm, gmr, go, iBE, iBC, iT, ib, ic };
}

const softPlus = x => (x > 35 ? x : (x < -35 ? Math.exp(-35) : Math.log(1 + Math.exp(x))));

function softClampRail(val, lo, hi, knee = 0.01) {
  const up = hi - knee * softPlus((hi - val) / knee);
  return lo + knee * softPlus((up - lo) / knee);
}

export function evalOpamp5Static(el, vP, vM, vSupP, vSupM) {
  return evalOpamp5Stage(el, vP, vM, vSupP, vSupM, 0, true);
}

function evalOpamp5Stage(el, vP, vM, vSupP, vSupM, dt, isDC) {
  const span = Math.max(0, vSupP - vSupM);
  const activeScale = Math.min(1, span / 1.5);
  const vHi = Math.max(vSupM, vSupP - (el.vohDrop ?? 1.5));
  const vLo = Math.min(vHi, vSupM + (el.volDrop ?? 0.02));
  const vCenter = 0.5 * (vHi + vLo);
  const gainEff = (el.gain || 100000) * activeScale;
  const vDiff = (vP - vM) - (el.vos || 0);

  let vStageOut;
  if (isDC || dt <= 0) {
    vStageOut = vCenter + gainEff * vDiff;
  } else {
    const gbw = el.gbw || 1e6;
    const gain = Math.max(10, el.gain || 100000);
    const tauOl = gain / (2 * Math.PI * gbw);
    const alphaPole = dt / (tauOl + dt);
    const vOutPrev = el.vOutPrev !== undefined ? el.vOutPrev : vCenter;
    const rawDv = alphaPole * ((vCenter + gainEff * vDiff) - vOutPrev);
    const dv = (el.sr && el.sr > 0)
      ? Math.max(1e-6, el.sr * dt) * Math.tanh(rawDv / Math.max(1e-6, el.sr * dt))
      : rawDv;
    vStageOut = vOutPrev + dv;
  }

  const vLinearSat = softClampRail(vStageOut, vLo, vHi);
  const vCmMax = vSupP - (el.vcmMaxDrop ?? 1.5);
  const vCmMin = vSupM + (el.vcmMinDrop ?? 0);
  const overHi = Math.max(0, Math.min(vP, vM) - vCmMax);
  const underLo = Math.max(0, vCmMin - Math.max(vP, vM));
  const cmViolation = overHi + underLo;
  const cmAtten = cmViolation > 0 ? (1 / (1 + Math.pow(cmViolation / 0.15, 2))) : 1;
  return cmAtten * vLinearSat + (1 - cmAtten) * vLo;
}

const softMin = (a, b, k = 0.04) => 0.5 * (a + b - Math.sqrt((a - b) * (a - b) + k * k));
const softMax = (a, b, k = 0.015) => 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + k * k));

export function evalThermalPassiveResistance(el, ambientTempC = 27, isDC = true) {
  const tAmb = ambientTempC !== null ? ambientTempC : getAmbientTempC();
  if (el.type === 'NTC') {
    const tEff = (!isDC && (el.tauTh || 0) > 0 && Number.isFinite(el.tJunction)) ? el.tJunction : tAmb;
    return evalNtcResistance(el, tEff);
  }
  if (el.type === 'PTC') {
    const tEff = (!isDC && (el.tauTh || 0) > 0 && Number.isFinite(el.tJunction)) ? el.tJunction : tAmb;
    return evalPtcResistance(el, tEff);
  }
  if (el.type === 'PPTC') {
    if (isDC) return computePptcColdResistance(el);
    return Math.max(1e-4, el.rEff || computePptcColdResistance(el));
  }
  return 1000;
}

export function updatePptcThermalStep(el, v, i, tAmb, dt) {
  const rCold = computePptcColdResistance(el);
  const tTrip = Math.max(tAmb + 10, el.tTrip || 125);
  const kDerate = computePptcDeratingFactor(el, tAmb);
  const ih = Math.max(1e-3, el.ih || 0.75);
  const it = Math.max(ih * 1.05, el.it || ih * 2);
  const iTrigEff = 0.5 * (ih + it) * kDerate;
  const pExp = Math.max(1.2, Math.min(4.0, el.pExp || 2.0));
  const tauTh = computePptcTauTh(el);
  const pd23 = Math.max(0.05, el.pd || 1.5);
  const tNomSpan = Math.max(10, tTrip - 23);
  const pdEff = Math.max(0.02, pd23 * Math.max(0.1, (tTrip - tAmb) / tNomSpan));

  const pNow = Math.abs(v * i);
  const uHeat = el.tripped
    ? Math.min(1.35, pNow / pdEff)
    : Math.min(200, Math.pow(Math.abs(i) / Math.max(1e-4, iTrigEff), pExp));

  const tauStep = el.tripped ? Math.max(0.05, tauTh * 0.45) : tauTh;
  const decay = Math.exp(-dt / Math.max(1e-6, tauStep));
  el.theta = uHeat + ((el.theta || 0) - uHeat) * decay;

  if (!el.tripped && el.theta >= 1.0) {
    el.tripped = true;
    el.theta = Math.max(el.theta, 1.02);
  } else if (el.tripped && el.theta <= 0.65) {
    el.tripped = false;
  }

  const rTripMin = Math.max(2.0, 15 * Math.max(rCold, el.r1Max || rCold));
  const rTripMax = Math.max(rTripMin * 5, ((el.vMax || 33) * (el.vMax || 33)) / pdEff * 4);
  if (el.tripped) {
    const rFromPd = (v * v) / pdEff;
    const rTarget = Math.min(rTripMax, Math.max(rTripMin, rFromPd));
    const tauOpen = Math.max(dt * 1.5, Math.min(0.02, tauTh * 0.05));
    const openAlpha = 1 - Math.exp(-dt / tauOpen);
    el.rEff = (el.rEff || rCold) + (rTarget - (el.rEff || rCold)) * openAlpha;
  } else {
    const preBoost = 1 + 0.35 * Math.max(0, Math.min(1, el.theta));
    const rTarget = rCold * preBoost;
    const tauReset = Math.max(dt * 2, Math.min(0.05, tauTh * 0.1));
    const resetAlpha = 1 - Math.exp(-dt / tauReset);
    el.rEff = (el.rEff || rCold) + (rTarget - (el.rEff || rCold)) * resetAlpha;
  }

  const thetaVis = el.tripped
    ? Math.max(0.85, Math.min(1.06, el.theta))
    : Math.max(0, Math.min(1.0, el.theta));
  el.tJunction = tAmb + thetaVis * (tTrip - tAmb);
  return el.tJunction;
}

export function evalVregTarget(el, vIn, vGnd, vOut, iOut, ambientTempC = 27, isDC = true) {
  const vInGnd = vIn - vGnd;
  const tAmb = ambientTempC !== null ? ambientTempC : 27;
  const tau = el.tauTh || 0;
  const rth = el.rthJa ?? DEFAULT_RTH_JA.VREG ?? 65;
  const tEff = (!isDC && tau > 0 && Number.isFinite(el.tJunction)) ? el.tJunction : tAmb;

  const psrrLin = Math.pow(10, -(el.psrrDb ?? 83) / 20);
  const vRefTest = (el.vOut || 5) + Math.max(2, (el.vDrop || 2) + 1);
  const lineOffset = psrrLin * (vInGnd - vRefTest);
  const tempShift = (el.tcVo || 0) * (tEff - 25);
  const vRegIdeal = Math.max(0, (el.vOut || 5) + tempShift + lineOffset);

  const iNom = Math.max(0.05, (el.iPeak || 2.2) * 0.45);
  const iPos = softMax(iOut, 0, 0.005);
  const vDropEff = (el.vDrop || 2.0) * (0.55 + 0.45 * Math.min(1.8, iPos / iNom));
  const vDropCap = softMax(vInGnd - vDropEff, 0, 0.01);
  const vAfterDrop = softMin(vRegIdeal, vDropCap, 0.02);

  const dv = Math.max(0, vIn - vOut);
  const wSoa = 0.5 * (1 + Math.tanh((dv - 20) / 7));
  const iPeak = Math.max(0.01, el.iPeak || 2.2);
  const iSc = Math.min(iPeak, Math.max(0.002, el.iSc ?? 0.6));
  const iLimElec = iPeak - (iPeak - iSc) * wSoa;

  let thScale = 1;
  let iLimEff = iLimElec;
  if (el.thermalShutdown !== false) {
    const tjMax = Number.isFinite(el.tjMax) ? el.tjMax : 150;
    if (!isDC && tau > 0 && Number.isFinite(el.tJunction)) {
      thScale = 0.5 * (1 - Math.tanh((el.tJunction - tjMax) / 2.5));
    } else if (tAmb >= tjMax) {
      thScale = 0.5 * (1 - Math.tanh((tAmb - tjMax) / 2.5));
    } else if (tau <= 0 && rth > 0) {
      const pThMax = Math.max(0.02, (tjMax - tAmb) / rth);
      const pQuiesc = Math.max(0, vInGnd) * (el.iq || 0);
      const iThMax = Math.max(0, pThMax - pQuiesc) / Math.max(0.5, dv);
      iLimEff = softMin(iLimElec, iThMax, 0.02);
    }
  }

  const iOver = softMax(iOut - iLimEff, 0, 0.0005);
  const rOutEff = Math.max(1e-4, el.rOut || 0.005);
  const vDropLoad = iOut * rOutEff + iOver * 350;
  return softMax(thScale * vAfterDrop - vDropLoad, 0, 0.005);
}

function getInductorEsr(el, ambientTempC = null) {
  const baseEsr = Math.max(0, el.esr || 0);
  if (!Number.isFinite(el.tc1) || el.tc1 === 0) return baseEsr;
  const tAmb = ambientTempC !== null ? ambientTempC : getAmbientTempC();
  const tRef = Number.isFinite(el.tRef) ? el.tRef : 20;
  return baseEsr * Math.max(0.05, 1 + el.tc1 * (tAmb - tRef));
}

export function computeElementMetrics(circuit, xSol, isDC, ambientTempC = null, thermalState = null, dt = 0, simTime = 0) {
  const tAmb = ambientTempC !== null ? ambientTempC : getAmbientTempC();
  const Vt = getThermalVoltage(tAmb);
  const byComp = {};
  const addMetric = (compName, compType, current, power, elObj = null, customTemp = null) => {
    const base = elObj?.subcktOwner || compName;
    if (!byComp[base]) byComp[base] = { i: 0, p: 0, type: compType, rthJa: null, tauTh: null, customTemp: null };
    byComp[base].p += Math.abs(power);
    if (byComp[base].i === 0 || Math.abs(current) > Math.abs(byComp[base].i)) {
      byComp[base].i = current;
    }
    if (customTemp !== null && Number.isFinite(customTemp)) {
      byComp[base].customTemp = customTemp;
    }
    if (elObj) {
      if (Number.isFinite(elObj.rthJa)) byComp[base].rthJa = elObj.rthJa;
      if (Number.isFinite(elObj.tauTh)) byComp[base].tauTh = elObj.tauTh;
    }
  };

  for (const el of circuit.elements) {
    const vN = idx => (idx >= 0 ? (xSol[idx] || 0) : 0);
    if (el.type === 'R') {
      const v = vN(el.n1) - vN(el.n2);
      const i = v / el.val;
      addMetric(el.name, 'R', i, v * i, el);
    } else if (el.type === 'NTC' || el.type === 'PTC') {
      const v = vN(el.n1) - vN(el.n2);
      const rEff = evalThermalPassiveResistance(el, tAmb, isDC);
      const i = v / rEff;
      addMetric(el.name, el.type, i, Math.abs(v * i), el);
    } else if (el.type === 'PPTC') {
      const v = vN(el.n1) - vN(el.n2);
      const rCur = evalThermalPassiveResistance(el, tAmb, isDC);
      const i = v / rCur;
      const tPptc = (!isDC && dt > 0) ? updatePptcThermalStep(el, v, i, tAmb, dt) : tAmb;
      addMetric(el.name, 'PPTC', i, Math.abs(v * i), el, tPptc);
    } else if (el.type === 'C') {
      const i = isDC ? 0 : (el.iCur !== undefined ? el.iCur : el.iPrev || 0);
      const pDiss = i * i * (el.esr || 0);
      addMetric(el.name, 'C', i, pDiss, el);
    } else if (el.type === 'L') {
      const i = xSol[circuit.numNodes + el.branch] || 0;
      const esrEff = getInductorEsr(el, tAmb);
      addMetric(el.name, 'L', i, i * i * esrEff, el);
    } else if (el.type === 'XFMR') {
      const ip = xSol[circuit.numNodes + el.bP] || 0;
      const is = xSol[circuit.numNodes + el.bS] || 0;
      addMetric(el.name, 'XFMR', ip, ip * ip * el.rp + is * is * el.rs, el);
    } else if (el.type === 'V') {
      const v = vN(el.n1) - vN(el.n2);
      const i = xSol[circuit.numNodes + el.branch] || 0;
      addMetric(el.name, 'V', i, Math.abs(v * i), el);
    } else if (el.type === 'I') {
      const v = vN(el.n1) - vN(el.n2);
      const iVal = evalSourceAtTime(el, simTime, isDC);
      addMetric(el.name, 'I', iVal, Math.abs(v * iVal), el);
    } else if (el.type === 'D') {
      const vd = vN(el.n1) - vN(el.n2);
      const { id } = evalDiode(el, vd, Vt);
      addMetric(el.name, 'D', id, vd * id, el);
    } else if (el.type === 'NPN' || el.type === 'PNP') {
      const m = evalBjtEbersMoll(el, vN(el.nB), vN(el.nC), vN(el.nE), Vt);
      addMetric(el.name, el.type, m.ic, Math.abs(m.vce * m.pol * m.ic + m.vbe * m.pol * m.ib), el);
    } else if (el.type === 'NMOS' || el.type === 'PMOS') {
      const pol = el.type === 'NMOS' ? 1 : -1;
      const vG = vN(el.nG), vD = vN(el.nD), vS = vN(el.nS);
      let vgs = pol * (vG - vS);
      let vds = pol * (vD - vS);
      let revDir = 1;
      if (vds < 0) { vgs = pol * (vG - vD); vds = -vds; revDir = -1; }
      const vov = vgs - pol * el.vto;
      let idsNorm = 0;
      if (vov > 0) {
        idsNorm = vds < vov
          ? el.beta * (vov * vds - 0.5 * vds * vds) * (1 + el.lambda * vds)
          : 0.5 * el.beta * vov * vov * (1 + el.lambda * vds);
      }
      const ids = pol * revDir * idsNorm;
      addMetric(el.name, el.type, ids, Math.abs((vD - vS) * ids), el);
    } else if (el.type === 'NJF' || el.type === 'PJF') {
      const pol = el.type === 'NJF' ? 1 : -1;
      const vG = vN(el.nG), vD = vN(el.nD), vS = vN(el.nS);
      let vgs = pol * (vG - vS);
      let vds = pol * (vD - vS);
      let revDir = 1;
      if (vds < 0) { vgs = pol * (vG - vD); vds = -vds; revDir = -1; }
      const vov = vgs - el.vto;
      let idsNorm = 0;
      if (vov > 0) {
        idsNorm = (vds < vov)
          ? el.beta * vds * (2 * vov - vds) * (1 + el.lambda * vds)
          : el.beta * vov * vov * (1 + el.lambda * vds);
      }
      const ids = pol * revDir * idsNorm;
      addMetric(el.name, el.type, ids, Math.abs((vD - vS) * ids), el);
    } else if (el.type === 'SW') {
      const v = vN(el.n1) - vN(el.n2);
      const g = el.state ? (1 / el.ron) : (1 / el.roff);
      addMetric(el.name, 'SW', v * g, Math.abs(v * v * g), el);
    } else if (el.type === 'ELOAD') {
      const v = vN(el.n1) - vN(el.n2);
      const { i } = evalElectronicLoad(el, v, simTime, isDC);
      addMetric(el.name, 'ELOAD', i, Math.abs(v * i), el);
    } else if (el.type === 'OPAMP') {
      const iOut = xSol[circuit.numNodes + el.branch] || 0;
      const vOut = vN(el.nOut);
      addMetric(el.name, 'OPAMP', iOut, Math.abs((el.vSat - Math.abs(vOut)) * iOut), el);
    } else if (el.type === 'OPAMP5') {
      const iOut = -(xSol[circuit.numNodes + el.branch] || 0);
      const vOut = vN(el.nOut);
      const vSupP = vN(el.nVp);
      const vSupM = vN(el.nVm);
      const vDrop = iOut >= 0 ? Math.max(0, vSupP - vOut) : Math.max(0, vOut - vSupM);
      const span = Math.max(0, vSupP - vSupM);
      const pQuiescent = span * (el.iq ?? 5e-4) * Math.min(1, span / 1.5);
      addMetric(el.name, 'OPAMP5', iOut, Math.abs(vDrop * iOut) + pQuiescent, el);
    } else if (el.type === 'VREG') {
      const iOut = -(xSol[circuit.numNodes + el.branch] || 0);
      const vIn = vN(el.nIn);
      const vGnd = vN(el.nGnd);
      const vOut = vN(el.nOut);
      const span = Math.max(0, vIn - vGnd);
      const iqEff = (el.iq || 0) * Math.min(1, span / 0.8);
      const pDiss = Math.abs((vIn - vOut) * iOut) + span * iqEff;
      addMetric(el.name, 'VREG', iOut, pDiss, el);
    }
  }

  const out = {};
  for (const [cName, m] of Object.entries(byComp)) {
    const compObj = APP.components.find(c => c.name === cName);
    const pkgPreset = compObj?.props?.pkg ? PACKAGE_THERMAL_PRESETS[compObj.props.pkg] : null;
    const propRth = compObj?.props?.rthJa !== undefined && compObj.props.rthJa !== ''
      ? parseSpiceValue(compObj.props.rthJa)
      : NaN;
    const rth = m.rthJa !== null
      ? m.rthJa
      : (Number.isFinite(propRth) && propRth >= 0
        ? propRth
        : (pkgPreset?.rthJa ?? DEFAULT_RTH_JA[compObj?.type || m.type] ?? 55));

    const propTau = compObj?.props?.tauTh !== undefined && compObj.props.tauTh !== ''
      ? parseSpiceValue(compObj.props.tauTh)
      : NaN;
    const tau = m.tauTh !== null
      ? m.tauTh
      : (Number.isFinite(propTau) && propTau >= 0 ? propTau : 0);

    const tSteady = tAmb + m.p * rth;
    let tFinal = m.customTemp !== null ? m.customTemp : tSteady;
    if (m.customTemp === null && thermalState && tau > 0) {
      if (dt > 0) {
        const prevT = thermalState[cName] !== undefined ? thermalState[cName] : tSteady;
        tFinal = (prevT + (dt / tau) * tSteady) / (1 + dt / tau);
      } else if (thermalState[cName] !== undefined) {
        tFinal = thermalState[cName];
      }
    }
    if (thermalState) thermalState[cName] = tFinal;

    out[`I(${cName})`] = m.i;
    out[`P(${cName})`] = m.p;
    out[`T(${cName})`] = tFinal;
  }
  return out;
}

function sampleTlineHistory(history, targetT) {
  if (!history || history.length === 0) return { v1: 0, i1: 0, v2: 0, i2: 0 };
  if (targetT <= history[0].t) return history[0];
  const last = history[history.length - 1];
  if (targetT >= last.t) return last;
  let lo = 0;
  let hi = history.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (history[mid].t <= targetT) lo = mid;
    else hi = mid;
  }
  const a = history[lo];
  const b = history[hi];
  const span = b.t - a.t;
  const f = span > 0 ? (targetT - a.t) / span : 0;
  return {
    v1: a.v1 + f * (b.v1 - a.v1),
    i1: a.i1 + f * (b.i1 - a.i1),
    v2: a.v2 + f * (b.v2 - a.v2),
    i2: a.i2 + f * (b.i2 - a.i2)
  };
}

export function solveNonlinearStep(circuit, t, dt, isDC, method = 'TRAP', xInit = null, overrideSources = {}, ambientTempC = null) {
  const { numNodes, numBranches, elements } = circuit;
  const dim = numNodes + numBranches;
  if (dim === 0) return { x: [], converged: true, iters: 0 };

  let x = xInit ? [...xInit] : new Array(dim).fill(0);
  const Vt = getThermalVoltage(ambientTempC);
  const GMIN = 1e-11;
  const hasOpamp = elements.some(e => e.type === 'OPAMP');
  const hasOpamp5 = elements.some(e => e.type === 'OPAMP5');
  const hasVreg = elements.some(e => e.type === 'VREG');
  const hasTable = elements.some(e => e.isPwlTable);
  const hasNonlinear = hasOpamp || hasOpamp5 || hasVreg || hasTable || elements.some(e =>
    e.type === 'D' || e.type === 'NPN' || e.type === 'PNP' ||
    e.type === 'NMOS' || e.type === 'PMOS' || e.type === 'NJF' || e.type === 'PJF' ||
    e.type === 'B' || e.type === 'BEHAV_V' || e.type === 'BEHAV_I' ||
    e.type === 'SW' || e.type === 'ELOAD'
  );
  let converged = false;
  let iter = 0;
  const maxIters = hasTable ? 300 : (hasNonlinear ? 180 : 40);
  let prevMaxDiff = Infinity;
  let stallCount = 0;
  let prevStep = null;

  for (iter = 0; iter < maxIters; iter++) {
    const G = Array.from({ length: dim }, () => new Array(dim).fill(0));
    const z = new Array(dim).fill(0);

    for (let i = 0; i < numNodes; i++) G[i][i] += GMIN;

    const stampG = (n1, n2, g) => {
      if (n1 >= 0) G[n1][n1] += g;
      if (n2 >= 0) G[n2][n2] += g;
      if (n1 >= 0 && n2 >= 0) {
        G[n1][n2] -= g;
        G[n2][n1] -= g;
      }
    };

    const stampI = (n1, n2, cur) => {
      if (n1 >= 0) z[n1] -= cur;
      if (n2 >= 0) z[n2] += cur;
    };

    const tAmb = ambientTempC !== null ? ambientTempC : getAmbientTempC();
    const tDiff = tAmb - 27;
    for (const el of elements) {
      if (el.type === 'R') {
        const rEff = (el.tc1 || el.tc2) ? el.val * Math.max(1e-4, 1 + (el.tc1 || 0) * tDiff + (el.tc2 || 0) * tDiff * tDiff) : el.val;
        stampG(el.n1, el.n2, 1 / rEff);
      } else if (el.type === 'NTC' || el.type === 'PTC' || el.type === 'PPTC') {
        const rEff = evalThermalPassiveResistance(el, ambientTempC !== null ? ambientTempC : getAmbientTempC(), isDC);
        stampG(el.n1, el.n2, 1 / rEff);
      } else if (el.type === 'C') {
        if (!isDC && dt > 0) {
          const esr = el.esr || 0;
          if (method === 'TRAP') {
            const gc = (2 * el.val) / dt;
            const denom = 1 + gc * esr;
            const geq = gc / denom;
            const ieq = (gc * el.vPrev + el.iPrev) / denom;
            stampG(el.n1, el.n2, geq);
            stampI(el.n1, el.n2, -ieq);
          } else {
            const gc = el.val / dt;
            const denom = 1 + gc * esr;
            const geq = gc / denom;
            const ieq = (gc * el.vPrev) / denom;
            stampG(el.n1, el.n2, geq);
            stampI(el.n1, el.n2, -ieq);
          }
        }
      } else if (el.type === 'L') {
        const b = numNodes + el.branch;
        if (el.n1 >= 0) { G[el.n1][b] += 1; G[b][el.n1] += 1; }
        if (el.n2 >= 0) { G[el.n2][b] -= 1; G[b][el.n2] -= 1; }

        const esrEff = getInductorEsr(el, tAmb);
        if (isDC || dt <= 0) {
          G[b][b] -= Math.max(1e-6, esrEff);
        } else {
          const iCur = x[b] || el.iPrev;
          const phi = i => el.val * el.isat * Math.atan(i / el.isat);
          const lDiff = el.val / (1 + Math.pow(iCur / el.isat, 2));
          const deltaPhi = phi(iCur) - phi(el.iPrev);
          if (method === 'TRAP') {
            const req = esrEff + (2 * lDiff) / dt;
            const veq = (2 / dt) * (lDiff * iCur - deltaPhi) + el.vPrev;
            G[b][b] -= req;
            z[b] -= veq;
          } else {
            const req = esrEff + lDiff / dt;
            const veq = (1 / dt) * (lDiff * iCur - deltaPhi);
            G[b][b] -= req;
            z[b] -= veq;
          }
        }
      } else if (el.type === 'XFMR') {
        const bp = numNodes + el.bP;
        const bs = numNodes + el.bS;
        if (el.nP1 >= 0) { G[el.nP1][bp] += 1; G[bp][el.nP1] += 1; }
        if (el.nP2 >= 0) { G[el.nP2][bp] -= 1; G[bp][el.nP2] -= 1; }
        if (el.nS1 >= 0) { G[el.nS1][bs] += 1; G[bs][el.nS1] += 1; }
        if (el.nS2 >= 0) { G[el.nS2][bs] -= 1; G[bs][el.nS2] -= 1; }
        stampG(el.nP2, el.nS2, 1e-9);

        if (isDC || dt <= 0) {
          G[bp][bp] -= el.rp;
          G[bs][bs] -= el.rs;
        } else if (method === 'TRAP') {
          const factor = 2 / dt;
          G[bp][bp] -= (el.rp + factor * el.lp);
          G[bp][bs] -= factor * el.m;
          G[bs][bp] -= factor * el.m;
          G[bs][bs] -= (el.rs + factor * el.ls);
          z[bp] -= (factor * (el.lp * el.ipPrev + el.m * el.isPrev) + el.vpPrev);
          z[bs] -= (factor * (el.m * el.ipPrev + el.ls * el.isPrev) + el.vsPrev);
        } else {
          const factor = 1 / dt;
          G[bp][bp] -= (el.rp + factor * el.lp);
          G[bp][bs] -= factor * el.m;
          G[bs][bp] -= factor * el.m;
          G[bs][bs] -= (el.rs + factor * el.ls);
          z[bp] -= factor * (el.lp * el.ipPrev + el.m * el.isPrev);
          z[bs] -= factor * (el.m * el.ipPrev + el.ls * el.isPrev);
        }
      } else if (el.type === 'V') {
        const b = numNodes + el.branch;
        if (el.n1 >= 0) { G[el.n1][b] += 1; G[b][el.n1] += 1; }
        if (el.n2 >= 0) { G[el.n2][b] -= 1; G[b][el.n2] -= 1; }
        const val = (el.name in overrideSources)
          ? overrideSources[el.name]
          : evalSourceAtTime(el, t, isDC);
        z[b] += val;
      } else if (el.type === 'I') {
        const val = (el.name in overrideSources)
          ? overrideSources[el.name]
          : evalSourceAtTime(el, t, isDC);
        stampI(el.n1, el.n2, val);
      } else if (el.type === 'ELOAD') {
        const v1 = el.n1 >= 0 ? x[el.n1] : 0;
        const v2 = el.n2 >= 0 ? x[el.n2] : 0;
        const vd = v1 - v2;
        const { i, g } = evalElectronicLoad(el, vd, t, isDC);
        stampG(el.n1, el.n2, g);
        stampI(el.n1, el.n2, i - g * vd);
      } else if (el.type === 'D') {
        const v1 = el.n1 >= 0 ? x[el.n1] : 0;
        const v2 = el.n2 >= 0 ? x[el.n2] : 0;
        const vd = v1 - v2;
        const { id, gd } = evalDiode(el, vd, Vt);
        stampG(el.n1, el.n2, gd);
        stampI(el.n1, el.n2, id - gd * vd);
      } else if (el.type === 'NPN' || el.type === 'PNP') {
        const vB = el.nB >= 0 ? x[el.nB] : 0;
        const vC = el.nC >= 0 ? x[el.nC] : 0;
        const vE = el.nE >= 0 ? x[el.nE] : 0;
        const m = evalBjtEbersMoll(el, vB, vC, vE, Vt);

        stampG(el.nB, el.nE, m.gpi);
        stampI(el.nB, el.nE, m.iBE - m.pol * m.gpi * m.vbe);
        stampG(el.nB, el.nC, m.gmu);
        stampI(el.nB, el.nC, m.iBC - m.pol * m.gmu * m.vbc);
        stampG(el.nC, el.nE, m.go);

        if (el.nC >= 0 && el.nB >= 0) G[el.nC][el.nB] += (m.gm - m.gmr);
        if (el.nC >= 0 && el.nC >= 0) G[el.nC][el.nC] += m.gmr;
        if (el.nC >= 0 && el.nE >= 0) G[el.nC][el.nE] -= m.gm;
        if (el.nE >= 0 && el.nB >= 0) G[el.nE][el.nB] -= (m.gm - m.gmr);
        if (el.nE >= 0 && el.nC >= 0) G[el.nE][el.nC] -= m.gmr;
        if (el.nE >= 0 && el.nE >= 0) G[el.nE][el.nE] += m.gm;

        stampI(el.nC, el.nE, m.iT - m.pol * (m.gm * m.vbe - m.gmr * m.vbc + m.go * m.vce));
      } else if (el.type === 'NMOS' || el.type === 'PMOS') {
        const pol = el.type === 'NMOS' ? 1 : -1;
        const vG = el.nG >= 0 ? x[el.nG] : 0;
        const vD = el.nD >= 0 ? x[el.nD] : 0;
        const vS = el.nS >= 0 ? x[el.nS] : 0;

        let nDrain = el.nD;
        let nSource = el.nS;
        let vgs = pol * (vG - vS);
        let vds = pol * (vD - vS);
        let revDir = 1;
        if (vds < 0) {
          nDrain = el.nS;
          nSource = el.nD;
          vgs = pol * (vG - vD);
          vds = -vds;
          revDir = -1;
        }

        const vth = pol * el.vto;
        const vov = vgs - vth;
        let idsNorm = 0;
        let gm = 0;
        let gds = 1e-11;

        if (vov > 0) {
          if (vds < vov) {
            idsNorm = el.beta * (vov * vds - 0.5 * vds * vds) * (1 + el.lambda * vds);
            gm = el.beta * vds * (1 + el.lambda * vds);
            gds = el.beta * (vov - vds) * (1 + el.lambda * vds) + el.beta * (vov * vds - 0.5 * vds * vds) * el.lambda + 1e-11;
          } else {
            idsNorm = 0.5 * el.beta * vov * vov * (1 + el.lambda * vds);
            gm = el.beta * vov * (1 + el.lambda * vds);
            gds = 0.5 * el.beta * vov * vov * el.lambda + 1e-11;
          }
        }

        const ids = pol * idsNorm;
        const vSourceEff = nSource >= 0 ? x[nSource] : 0;
        const vDrainEff = nDrain >= 0 ? x[nDrain] : 0;
        const ieq = ids - (gm * (vG - vSourceEff) + gds * (vDrainEff - vSourceEff));

        stampG(nDrain, nSource, gds);
        if (nDrain >= 0 && el.nG >= 0) G[nDrain][el.nG] += gm;
        if (nDrain >= 0 && nSource >= 0) G[nDrain][nSource] -= gm;
        if (nSource >= 0 && el.nG >= 0) G[nSource][el.nG] -= gm;
        if (nSource >= 0 && nSource >= 0) G[nSource][nSource] += gm;
        stampI(nDrain, nSource, ieq);
      } else if (el.type === 'NJF' || el.type === 'PJF') {
        const pol = el.type === 'NJF' ? 1 : -1;
        const vG = el.nG >= 0 ? x[el.nG] : 0;
        const vD = el.nD >= 0 ? x[el.nD] : 0;
        const vS = el.nS >= 0 ? x[el.nS] : 0;
        let nDrain = el.nD, nSource = el.nS;
        let vgs = pol * (vG - vS), vds = pol * (vD - vS);
        if (vds < 0) { nDrain = el.nS; nSource = el.nD; vgs = pol * (vG - vD); vds = -vds; }
        const vov = vgs - el.vto;
        let idsNorm = 0, gm = 0, gds = 1e-11;
        if (vov > 0) {
          if (vds < vov) {
            idsNorm = el.beta * vds * (2 * vov - vds) * (1 + el.lambda * vds);
            gm = 2 * el.beta * vds * (1 + el.lambda * vds);
            gds = 2 * el.beta * (vov - vds) * (1 + el.lambda * vds) + el.beta * vds * (2 * vov - vds) * el.lambda + 1e-11;
          } else {
            idsNorm = el.beta * vov * vov * (1 + el.lambda * vds);
            gm = 2 * el.beta * vov * (1 + el.lambda * vds);
            gds = el.beta * vov * vov * el.lambda + 1e-11;
          }
        }
        const ids = pol * idsNorm;
        const vSourceEff = nSource >= 0 ? x[nSource] : 0;
        const vDrainEff = nDrain >= 0 ? x[nDrain] : 0;
        const ieq = ids - (gm * (vG - vSourceEff) + gds * (vDrainEff - vSourceEff));
        stampG(nDrain, nSource, gds);
        if (nDrain >= 0 && el.nG >= 0) G[nDrain][el.nG] += gm;
        if (nDrain >= 0 && nSource >= 0) G[nDrain][nSource] -= gm;
        if (nSource >= 0 && el.nG >= 0) G[nSource][el.nG] -= gm;
        if (nSource >= 0 && nSource >= 0) G[nSource][nSource] += gm;
        stampI(nDrain, nSource, ieq);
      } else if (el.type === 'SW') {
        const vCtrl = (el.nCtrlP >= 0 ? x[el.nCtrlP] : 0) - (el.nCtrlM >= 0 ? x[el.nCtrlM] : 0);
        const isOn = el.vh > 0 ? (el.state ? vCtrl > (el.vt - el.vh) : vCtrl > (el.vt + el.vh)) : (vCtrl > el.vt);
        el._nextState = isOn;
        stampG(el.n1, el.n2, isOn ? (1 / el.ron) : (1 / el.roff));
      } else if (el.type === 'VCVS') {
        const b = numNodes + el.branch;
        if (el.nOutP >= 0) { G[el.nOutP][b] += 1; G[b][el.nOutP] += 1; }
        if (el.nOutM >= 0) { G[el.nOutM][b] -= 1; G[b][el.nOutM] -= 1; }
        if (el.nCtrlP >= 0) G[b][el.nCtrlP] -= el.gain;
        if (el.nCtrlM >= 0) G[b][el.nCtrlM] += el.gain;
      } else if (el.type === 'CCCS') {
        const senseEl = elements.find(e => e.type === 'V' && e.name.toLowerCase() === el.senseName.toLowerCase());
        if (senseEl) {
          const bSense = numNodes + senseEl.branch;
          if (el.n1 >= 0) G[el.n1][bSense] += el.gain;
          if (el.n2 >= 0) G[el.n2][bSense] -= el.gain;
        }
      } else if (el.type === 'VCCS') {
        const g = el.gain;
        if (el.nOutP >= 0 && el.nCtrlP >= 0) G[el.nOutP][el.nCtrlP] += g;
        if (el.nOutP >= 0 && el.nCtrlM >= 0) G[el.nOutP][el.nCtrlM] -= g;
        if (el.nOutM >= 0 && el.nCtrlP >= 0) G[el.nOutM][el.nCtrlP] -= g;
        if (el.nOutM >= 0 && el.nCtrlM >= 0) G[el.nOutM][el.nCtrlM] += g;
      } else if (el.type === 'CCVS') {
        const b = numNodes + el.branch;
        if (el.nOutP >= 0) { G[el.nOutP][b] += 1; G[b][el.nOutP] += 1; }
        if (el.nOutM >= 0) { G[el.nOutM][b] -= 1; G[b][el.nOutM] -= 1; }
        const senseEl = elements.find(e => e.type === 'V' && e.name.toLowerCase() === el.senseName.toLowerCase());
        if (senseEl) {
          const bSense = numNodes + senseEl.branch;
          G[b][bSense] -= el.gain;
        }
      } else if (el.type === 'TLINE') {
        const b1 = numNodes + el.b1;
        const b2 = numNodes + el.b2;
        if (el.n1p >= 0) G[el.n1p][b1] += 1;
        if (el.n1m >= 0) G[el.n1m][b1] -= 1;
        if (el.n2p >= 0) G[el.n2p][b2] += 1;
        if (el.n2m >= 0) G[el.n2m][b2] -= 1;
        if (isDC || dt <= 0) {
          if (el.n1p >= 0) G[b1][el.n1p] += 1;
          if (el.n1m >= 0) G[b1][el.n1m] -= 1;
          if (el.n2p >= 0) G[b1][el.n2p] -= 1;
          if (el.n2m >= 0) G[b1][el.n2m] += 1;
          G[b2][b1] += 1;
          G[b2][b2] += 1;
        } else {
          const del = sampleTlineHistory(el.history, t - el.td);
          if (el.n1p >= 0) G[b1][el.n1p] += 1;
          if (el.n1m >= 0) G[b1][el.n1m] -= 1;
          G[b1][b1] -= el.z0;
          z[b1] += del.v2 + el.z0 * del.i2;
          if (el.n2p >= 0) G[b2][el.n2p] += 1;
          if (el.n2m >= 0) G[b2][el.n2m] -= 1;
          G[b2][b2] -= el.z0;
          z[b2] += del.v1 + el.z0 * del.i1;
        }
      } else if (el.type === 'BEHAV_V') {
        const b = numNodes + el.branch;
        if (el.nOutP >= 0) { G[el.nOutP][b] += 1; G[b][el.nOutP] += 1; }
        if (el.nOutM >= 0) { G[el.nOutM][b] -= 1; G[b][el.nOutM] -= 1; }
        const vGet = idx => (idx >= 0 ? x[idx] : 0);
        const f0 = el.evalFn(vGet);
        let linSum = 0;
        const eps = 1e-5;
        for (const nIdx of el.refNodes) {
          const fPlus = el.evalFn(idx => (idx === nIdx ? x[idx] + eps : (idx >= 0 ? x[idx] : 0)));
          const fMinus = el.evalFn(idx => (idx === nIdx ? x[idx] - eps : (idx >= 0 ? x[idx] : 0)));
          const df = (fPlus - fMinus) / (2 * eps);
          G[b][nIdx] -= df;
          linSum += df * x[nIdx];
        }
        z[b] += f0 - linSum;
      } else if (el.type === 'BEHAV_I') {
        const vGet = idx => (idx >= 0 ? x[idx] : 0);
        const i0 = el.evalFn(vGet);
        let linSum = 0;
        const eps = 1e-5;
        for (const nIdx of el.refNodes) {
          const iPlus = el.evalFn(idx => (idx === nIdx ? x[idx] + eps : (idx >= 0 ? x[idx] : 0)));
          const iMinus = el.evalFn(idx => (idx === nIdx ? x[idx] - eps : (idx >= 0 ? x[idx] : 0)));
          const di = (iPlus - iMinus) / (2 * eps);
          if (el.n1 >= 0) G[el.n1][nIdx] += di;
          if (el.n2 >= 0) G[el.n2][nIdx] -= di;
          linSum += di * x[nIdx];
        }
        stampI(el.n1, el.n2, i0 - linSum);
      } else if (el.type === 'OPAMP') {
        const b = numNodes + el.branch;
        if (el.nOut >= 0) { G[el.nOut][b] += 1; G[b][el.nOut] += 1; }
        const vP = el.nP >= 0 ? x[el.nP] : 0;
        const vM = el.nM >= 0 ? x[el.nM] : 0;
        const vDiff = vP - vM;
        const vTarget = el.vSat * Math.tanh((el.gain * vDiff) / el.vSat);
        const effGain = el.gain * (1 - Math.pow(Math.tanh((el.gain * vDiff) / el.vSat), 2));
        if (el.nP >= 0) G[b][el.nP] -= effGain;
        if (el.nM >= 0) G[b][el.nM] += effGain;
        z[b] += vTarget - effGain * vDiff;
      } else if (el.type === 'OPAMP5') {
        const b = numNodes + el.branch;
        if (el.nOut >= 0) { G[el.nOut][b] += 1; G[b][el.nOut] += 1; }
        G[b][b] -= Math.max(0.1, el.rout ?? 50);

        const vP = el.nP >= 0 ? x[el.nP] : 0;
        const vM = el.nM >= 0 ? x[el.nM] : 0;
        const vVp = el.nVp >= 0 ? x[el.nVp] : 0;
        const vVm = el.nVm >= 0 ? x[el.nVm] : 0;
        const span = Math.max(0, vVp - vVm);
        const activeScale = Math.min(1, span / 1.5);

        if (el.ibias && activeScale > 0) {
          const ib = el.ibias * activeScale;
          stampI(el.nVp, el.nP, ib);
          stampI(el.nVp, el.nM, ib);
        }
        if (el.iq && activeScale > 0) {
          stampI(el.nVp, el.nVm, el.iq * activeScale);
        }

        const f0 = evalOpamp5Stage(el, vP, vM, vVp, vVm, dt, isDC);
        const eps = 1e-6;
        const dfP = (evalOpamp5Stage(el, vP + eps, vM, vVp, vVm, dt, isDC) - evalOpamp5Stage(el, vP - eps, vM, vVp, vVm, dt, isDC)) / (2 * eps);
        const dfM = (evalOpamp5Stage(el, vP, vM + eps, vVp, vVm, dt, isDC) - evalOpamp5Stage(el, vP, vM - eps, vVp, vVm, dt, isDC)) / (2 * eps);
        const dfVp = (evalOpamp5Stage(el, vP, vM, vVp + eps, vVm, dt, isDC) - evalOpamp5Stage(el, vP, vM, vVp - eps, vVm, dt, isDC)) / (2 * eps);
        const dfVm = (evalOpamp5Stage(el, vP, vM, vVp, vVm + eps, dt, isDC) - evalOpamp5Stage(el, vP, vM, vVp, vVm - eps, dt, isDC)) / (2 * eps);

        if (el.nP >= 0) G[b][el.nP] -= dfP;
        if (el.nM >= 0) G[b][el.nM] -= dfM;
        if (el.nVp >= 0) G[b][el.nVp] -= dfVp;
        if (el.nVm >= 0) G[b][el.nVm] -= dfVm;
        z[b] += f0 - (dfP * vP + dfM * vM + dfVp * vVp + dfVm * vVm);
      } else if (el.type === 'VREG') {
        const b = numNodes + el.branch;
        if (el.nOut >= 0) { G[el.nOut][b] += 1; G[b][el.nOut] += 1; }
        if (el.nIn >= 0) G[el.nIn][b] -= 1;
        if (el.nGnd >= 0) G[b][el.nGnd] -= 1;

        const vIn = el.nIn >= 0 ? x[el.nIn] : 0;
        const vGnd = el.nGnd >= 0 ? x[el.nGnd] : 0;
        const vOut = el.nOut >= 0 ? x[el.nOut] : 0;
        const iOut = -x[b];

        const vInGnd = Math.max(0, vIn - vGnd);
        if (el.iq && vInGnd > 0) {
          const iqScale = 0.5 * (1 + Math.tanh((vInGnd - 0.8) / 0.3));
          stampI(el.nIn, el.nGnd, el.iq * iqScale);
        }

        const tAmbStep = ambientTempC !== null ? ambientTempC : getAmbientTempC();
        const f0 = evalVregTarget(el, vIn, vGnd, vOut, iOut, tAmbStep, isDC);
        const eps = 1e-6;
        const dfIn = (evalVregTarget(el, vIn + eps, vGnd, vOut, iOut, tAmbStep, isDC) - evalVregTarget(el, vIn - eps, vGnd, vOut, iOut, tAmbStep, isDC)) / (2 * eps);
        const dfGnd = (evalVregTarget(el, vIn, vGnd + eps, vOut, iOut, tAmbStep, isDC) - evalVregTarget(el, vIn, vGnd - eps, vOut, iOut, tAmbStep, isDC)) / (2 * eps);
        const dfOut = (evalVregTarget(el, vIn, vGnd, vOut + eps, iOut, tAmbStep, isDC) - evalVregTarget(el, vIn, vGnd, vOut - eps, iOut, tAmbStep, isDC)) / (2 * eps);
        const dfIout = (evalVregTarget(el, vIn, vGnd, vOut, iOut + eps, tAmbStep, isDC) - evalVregTarget(el, vIn, vGnd, vOut, iOut - eps, tAmbStep, isDC)) / (2 * eps);

        if (el.nIn >= 0) G[b][el.nIn] -= dfIn;
        if (el.nGnd >= 0) G[b][el.nGnd] -= dfGnd;
        if (el.nOut >= 0) G[b][el.nOut] -= dfOut;
        G[b][b] += dfIout;
        z[b] += f0 - (dfIn * vIn + dfGnd * vGnd + dfOut * vOut - dfIout * x[b]);
      }
    }

    if (!isDC && dt > 0 && circuit.couplings?.length) {
      const factor = method === 'TRAP' ? (2 / dt) : (1 / dt);
      for (const c of circuit.couplings) {
        const b1 = numNodes + c.el1.branch;
        const b2 = numNodes + c.el2.branch;
        G[b1][b2] -= factor * c.m;
        G[b2][b1] -= factor * c.m;
        z[b1] -= factor * c.m * c.el2.iPrev;
        z[b2] -= factor * c.m * c.el1.iPrev;
      }
    }

    const xNext = solveLinearSystem(G, z);
    let maxDiff = 0;
    let maxNodeDiff = 0;
    for (let i = 0; i < dim; i++) {
      const diff = Math.abs(xNext[i] - x[i]);
      if (diff > maxDiff) maxDiff = diff;
      if (i < numNodes && diff > maxNodeDiff) maxNodeDiff = diff;
    }

    if (hasNonlinear && maxDiff >= 1e-6) {
      let alpha = 1.0;
      const opamp5Mode = !hasOpamp && (hasOpamp5 || hasVreg);
      const behavMode = !hasOpamp && !opamp5Mode && hasTable;
      if (hasOpamp && maxNodeDiff > 0.25) {
        alpha = Math.min(alpha, 0.25 / maxNodeDiff);
      } else if (opamp5Mode && (iter > 0 || xInit !== null)) {
        let dot = 0;
        if (prevStep) {
          for (let i = 0; i < numNodes; i++) dot += (xNext[i] - x[i]) * prevStep[i];
        }
        if (prevStep && dot < 0) {
          stallCount += 2;
        } else {
          if (maxNodeDiff < 0.01) stallCount = 0;
          else if (maxDiff < prevMaxDiff * 0.6) stallCount = Math.max(0, stallCount - 2);
          if (maxNodeDiff > 1.0) alpha = Math.min(alpha, 1.0 / maxNodeDiff);
        }
      } else if (behavMode) {
        let dot = 0;
        if (prevStep) {
          for (let i = 0; i < numNodes; i++) dot += (xNext[i] - x[i]) * prevStep[i];
        }
        if (prevStep && dot < 0) {
          stallCount += 2;
        } else if (maxDiff < prevMaxDiff * 0.6) {
          stallCount = Math.max(0, stallCount - 1);
        }
        if (maxNodeDiff > 0.5 && (iter > 0 || maxNodeDiff > 15)) {
          alpha = Math.min(alpha, 0.5 / maxNodeDiff);
        }
      }
      if (!opamp5Mode && !behavMode) {
        if (maxDiff > prevMaxDiff * 0.9) {
          stallCount++;
        } else if (maxDiff < prevMaxDiff * 0.7) {
          stallCount = Math.max(0, stallCount - 1);
        }
      }
      if (stallCount > 4) {
        if (opamp5Mode || behavMode) {
          alpha = Math.min(alpha, Math.pow(0.5, Math.min(14, Math.floor((stallCount - 2) / 2))));
        } else {
          alpha = Math.min(alpha, stallCount > 30 ? 0.02 : (stallCount > 15 ? 0.1 : 0.4));
        }
      }
      if (opamp5Mode || behavMode) {
        prevStep = new Array(numNodes);
        for (let i = 0; i < numNodes; i++) prevStep[i] = xNext[i] - x[i];
      }
      if (alpha < 1.0) {
        for (let i = 0; i < dim; i++) {
          x[i] = x[i] + alpha * (xNext[i] - x[i]);
        }
      } else {
        x = xNext;
      }
    } else {
      x = xNext;
    }

    prevMaxDiff = maxDiff;
    if (maxDiff < 1e-6) {
      converged = true;
      break;
    }
    if (hasNonlinear && !hasOpamp && !hasOpamp5 && iter === 110) {
      x = new Array(dim).fill(0);
      stallCount = 0;
      prevMaxDiff = Infinity;
    }
  }

  return { x, converged, iters: iter };
}

/**
 * Núcleo puro de análisis SPICE (OP, TRAN, AC, DC) sin dependencias del DOM.
 * Puede ejecutarse tanto en navegador como en Node.js para tests automáticos.
 */
export function runCircuitAnalysis(circuit, config) {
  const simType = config.simType || 'OP';
  const ambientTempC = config.ambientTempC ?? 27;
  const useUic = Boolean(config.uic || circuit.uic) && simType === 'TRAN';
  const icMap = circuit.icMap || {};

  for (const el of circuit.elements) {
    if (el.type === 'NTC' || el.type === 'PTC') {
      el.tJunction = ambientTempC;
    } else if (el.type === 'PPTC') {
      el.tJunction = ambientTempC;
      el.theta = 0;
      el.tripped = false;
      el.rEff = computePptcColdResistance(el);
    }
  }

  let opSol;
  let nonConvergedCount = 0;

  if (useUic) {
    const dim = circuit.numNodes + circuit.numBranches;
    const xInit = new Array(dim).fill(0);
    circuit.nodeNames.forEach((nName, idx) => {
      if (icMap[nName] !== undefined) xInit[idx] = icMap[nName];
    });
    for (const el of circuit.elements) {
      if (el.type === 'C') {
        const vIc = (el.ic !== null && el.ic !== undefined)
          ? el.ic
          : ((el.n1 >= 0 ? xInit[el.n1] : 0) - (el.n2 >= 0 ? xInit[el.n2] : 0));
        el.vPrev = vIc;
        el.iPrev = 0;
      } else if (el.type === 'OPAMP5') {
        el.vOutPrev = el.nOut >= 0 ? (xInit[el.nOut] || 0) : 0;
      }
    }
    opSol = solveNonlinearStep(circuit, 0, 1e-12, false, 'BE', xInit, {}, ambientTempC);
    if (!opSol.converged) nonConvergedCount++;
  } else {
    opSol = solveNonlinearStep(circuit, 0, 0, true, 'TRAP', null, {}, ambientTempC);
    if (!opSol.converged && circuit.elements.some(e => e.type === 'OPAMP5')) {
      const op5List = circuit.elements.filter(e => e.type === 'OPAMP5');
      const origGains = op5List.map(e => e.gain);
      let xWarm = null;
      for (const scaleGain of [100, 2000]) {
        op5List.forEach((e, idx) => { e.gain = Math.min(origGains[idx], scaleGain); });
        const step = solveNonlinearStep(circuit, 0, 0, true, 'TRAP', xWarm, {}, ambientTempC);
        xWarm = step.x;
      }
      op5List.forEach((e, idx) => { e.gain = origGains[idx]; });
      opSol = solveNonlinearStep(circuit, 0, 0, true, 'TRAP', xWarm, {}, ambientTempC);
    }
    if (!opSol.converged) nonConvergedCount++;
    for (const el of circuit.elements) {
      if (el.type === 'C') {
        const v1 = el.n1 >= 0 ? opSol.x[el.n1] : 0;
        const v2 = el.n2 >= 0 ? opSol.x[el.n2] : 0;
        el.vPrev = (el.ic !== null && el.ic !== undefined) ? el.ic : (v1 - v2);
        el.iPrev = 0;
      } else if (el.type === 'L') {
        const iL = opSol.x[circuit.numNodes + el.branch] || 0;
        el.iPrev = iL;
        el.vPrev = iL * el.esr;
      } else if (el.type === 'XFMR') {
        const ip = opSol.x[circuit.numNodes + el.bP] || 0;
        const is = opSol.x[circuit.numNodes + el.bS] || 0;
        el.ipPrev = ip;
        el.isPrev = is;
        el.vpPrev = ip * el.rp;
        el.vsPrev = is * el.rs;
      } else if (el.type === 'OPAMP5') {
        el.vOutPrev = el.nOut >= 0 ? (opSol.x[el.nOut] || 0) : 0;
      }
    }
  }

  let simResult;
  if (simType === 'OP') {
    const opMetrics = computeElementMetrics(circuit, opSol.x, true, ambientTempC);
    simResult = { type: 'OP', xAxis: [0, 1], xUnit: '', traces: {} };
    circuit.nodeNames.forEach((nName, idx) => {
      const val = opSol.x[idx] || 0;
      simResult.traces[nName] = [val, val];
    });
    Object.entries(opMetrics).forEach(([k, v]) => {
      simResult.traces[k] = [v, v];
    });
  } else if (simType === 'TRAN') {
    const tStop = Math.max(1e-9, parseSpiceValue(config.tranStop || '5m'));
    let dt = Math.max(1e-11, parseSpiceValue(config.tranStep || '10u'));
    const method = config.tranMethod || 'TRAP';
    let steps = Math.ceil(tStop / dt);
    if (steps > 2500) {
      steps = 2500;
      dt = tStop / steps;
    }

    const times = [];
    const traces = { '0': [] };
    circuit.nodeNames.forEach(n => { traces[n] = []; });
    const thermalState = {};
    for (const el of circuit.elements) {
      if (el.type === 'VREG' || el.type === 'NTC' || el.type === 'PTC') {
        el.tJunction = ambientTempC;
        if ((el.tauTh || 0) > 0) thermalState[el.name] = ambientTempC;
      } else if (el.type === 'PPTC') {
        el.tJunction = ambientTempC;
        el.theta = 0;
        el.tripped = false;
        el.rEff = computePptcColdResistance(el);
        thermalState[el.name] = ambientTempC;
      }
    }

    let xCur = [...opSol.x];
    for (let s = 0; s <= steps; s++) {
      const t = s * dt;
      const stepSol = s === 0 ? opSol : solveNonlinearStep(circuit, t, dt, false, method, xCur, {}, ambientTempC);
      if (s > 0 && !stepSol.converged) nonConvergedCount++;
      xCur = stepSol.x;
      times.push(t);
      traces['0'].push(0);
      circuit.nodeNames.forEach((nName, idx) => {
        traces[nName].push(xCur[idx] || 0);
      });

      for (const el of circuit.elements) {
        if (el.type === 'C') {
          const v1 = el.n1 >= 0 ? xCur[el.n1] : 0;
          const v2 = el.n2 >= 0 ? xCur[el.n2] : 0;
          const vNew = v1 - v2;
          const esr = el.esr || 0;
          let iNew = 0;
          if (s > 0) {
            if (method === 'TRAP') {
              const gc = (2 * el.val) / dt;
              const denom = 1 + gc * esr;
              iNew = (gc * (vNew - el.vPrev) - el.iPrev) / denom;
            } else {
              const gc = el.val / dt;
              iNew = (gc * (vNew - el.vPrev)) / (1 + gc * esr);
            }
          }
          el.iCur = iNew;
          el.iPrev = iNew;
          el.vPrev = vNew - iNew * esr;
        } else if (el.type === 'L') {
          const v1 = el.n1 >= 0 ? xCur[el.n1] : 0;
          const v2 = el.n2 >= 0 ? xCur[el.n2] : 0;
          const iNew = xCur[circuit.numNodes + el.branch] || 0;
          const esrEff = getInductorEsr(el, ambientTempC);
          el.vPrev = (v1 - v2) - iNew * esrEff;
          el.iPrev = iNew;
        } else if (el.type === 'XFMR') {
          const vp = (el.nP1 >= 0 ? xCur[el.nP1] : 0) - (el.nP2 >= 0 ? xCur[el.nP2] : 0);
          const vs = (el.nS1 >= 0 ? xCur[el.nS1] : 0) - (el.nS2 >= 0 ? xCur[el.nS2] : 0);
          const ipNew = xCur[circuit.numNodes + el.bP] || 0;
          const isNew = xCur[circuit.numNodes + el.bS] || 0;
          el.vpPrev = vp - ipNew * el.rp;
          el.vsPrev = vs - isNew * el.rs;
          el.ipPrev = ipNew;
          el.isPrev = isNew;
        } else if (el.type === 'TLINE') {
          if (s === 0) el.history = [];
          const v1 = (el.n1p >= 0 ? xCur[el.n1p] : 0) - (el.n1m >= 0 ? xCur[el.n1m] : 0);
          const v2 = (el.n2p >= 0 ? xCur[el.n2p] : 0) - (el.n2m >= 0 ? xCur[el.n2m] : 0);
          const i1 = xCur[circuit.numNodes + el.b1] || 0;
          const i2 = xCur[circuit.numNodes + el.b2] || 0;
          el.history.push({ t, v1, i1, v2, i2 });
        } else if (el.type === 'SW') {
          if (el._nextState !== undefined) el.state = el._nextState;
        } else if (el.type === 'OPAMP5') {
          el.vOutPrev = el.nOut >= 0 ? (xCur[el.nOut] || 0) : 0;
        }
      }

      const metrics = computeElementMetrics(circuit, xCur, s === 0 && !useUic, ambientTempC, thermalState, s === 0 ? 0 : dt, t);
      for (const [k, v] of Object.entries(metrics)) {
        if (!traces[k]) traces[k] = [];
        traces[k].push(v);
      }
      for (const el of circuit.elements) {
        if ((el.type === 'VREG' || el.type === 'NTC' || el.type === 'PTC') && thermalState[el.name] !== undefined) {
          el.tJunction = thermalState[el.name];
        }
      }
    }
    simResult = { type: 'TRAN', xAxis: times, xUnit: 's', traces };
  } else if (simType === 'AC') {
    const fStart = Math.max(1e-3, parseSpiceValue(config.acStart || '10'));
    const fStop = Math.max(fStart * 1.1, parseSpiceValue(config.acStop || '1Meg'));
    const ptsDec = Math.max(5, parseInt(config.acPoints, 10) || 30);
    const decades = Math.log10(fStop / fStart);
    const totalPts = Math.min(600, Math.max(10, Math.round(decades * ptsDec)));

    const freqs = [];
    const magDb = { '0': [] };
    const phaseDeg = { '0': [] };
    circuit.nodeNames.forEach(n => { magDb[n] = []; phaseDeg[n] = []; });

    const dim = circuit.numNodes + circuit.numBranches;
    const Vt = getThermalVoltage(ambientTempC);

    for (let k = 0; k <= totalPts; k++) {
      const f = fStart * Math.pow(fStop / fStart, k / totalPts);
      const w = 2 * Math.PI * f;
      freqs.push(f);

      const A = Array.from({ length: dim }, () => Array.from({ length: dim }, () => ({ re: 0, im: 0 })));
      const b = Array.from({ length: dim }, () => ({ re: 0, im: 0 }));

      for (let i = 0; i < circuit.numNodes; i++) A[i][i].re += 1e-11;

      const stampAC = (n1, n2, gRe, gIm) => {
        if (n1 >= 0) { A[n1][n1].re += gRe; A[n1][n1].im += gIm; }
        if (n2 >= 0) { A[n2][n2].re += gRe; A[n2][n2].im += gIm; }
        if (n1 >= 0 && n2 >= 0) {
          A[n1][n2].re -= gRe; A[n1][n2].im -= gIm;
          A[n2][n1].re -= gRe; A[n2][n1].im -= gIm;
        }
      };

      for (const el of circuit.elements) {
        if (el.type === 'R') {
          stampAC(el.n1, el.n2, 1 / el.val, 0);
        } else if (el.type === 'NTC' || el.type === 'PTC' || el.type === 'PPTC') {
          const rEff = evalThermalPassiveResistance(el, ambientTempC, true);
          stampAC(el.n1, el.n2, 1 / rEff, 0);
        } else if (el.type === 'C') {
          const esr = el.esr || 0;
          if (esr > 0) {
            const wc = w * el.val;
            const denom = 1 + wc * wc * esr * esr;
            stampAC(el.n1, el.n2, (wc * wc * esr) / denom, wc / denom);
          } else {
            stampAC(el.n1, el.n2, 0, w * el.val);
          }
        } else if (el.type === 'L') {
          const br = circuit.numNodes + el.branch;
          if (el.n1 >= 0) { A[el.n1][br].re += 1; A[br][el.n1].re += 1; }
          if (el.n2 >= 0) { A[el.n2][br].re -= 1; A[br][el.n2].re -= 1; }
          A[br][br].re -= getInductorEsr(el, ambientTempC);
          A[br][br].im -= w * el.val;
        } else if (el.type === 'XFMR') {
          const bp = circuit.numNodes + el.bP;
          const bs = circuit.numNodes + el.bS;
          if (el.nP1 >= 0) { A[el.nP1][bp].re += 1; A[bp][el.nP1].re += 1; }
          if (el.nP2 >= 0) { A[el.nP2][bp].re -= 1; A[bp][el.nP2].re -= 1; }
          if (el.nS1 >= 0) { A[el.nS1][bs].re += 1; A[bs][el.nS1].re += 1; }
          if (el.nS2 >= 0) { A[el.nS2][bs].re -= 1; A[bs][el.nS2].re -= 1; }
          stampAC(el.nP2, el.nS2, 1e-9, 0);
          A[bp][bp].re -= el.rp;
          A[bp][bp].im -= w * el.lp;
          A[bp][bs].im -= w * el.m;
          A[bs][bp].im -= w * el.m;
          A[bs][bs].re -= el.rs;
          A[bs][bs].im -= w * el.ls;
        } else if (el.type === 'V') {
          const br = circuit.numNodes + el.branch;
          if (el.n1 >= 0) { A[el.n1][br].re += 1; A[br][el.n1].re += 1; }
          if (el.n2 >= 0) { A[el.n2][br].re -= 1; A[br][el.n2].re -= 1; }
          b[br].re += el.acMag * Math.cos(el.acPhase);
          b[br].im += el.acMag * Math.sin(el.acPhase);
        } else if (el.type === 'I') {
          const acRe = el.acMag * Math.cos(el.acPhase || 0);
          const acIm = el.acMag * Math.sin(el.acPhase || 0);
          if (el.n1 >= 0) { b[el.n1].re -= acRe; b[el.n1].im -= acIm; }
          if (el.n2 >= 0) { b[el.n2].re += acRe; b[el.n2].im += acIm; }
        } else if (el.type === 'ELOAD') {
          const vd = (el.n1 >= 0 ? opSol.x[el.n1] : 0) - (el.n2 >= 0 ? opSol.x[el.n2] : 0);
          const { g } = evalElectronicLoad(el, vd, 0, true);
          stampAC(el.n1, el.n2, g, 0);
        } else if (el.type === 'D') {
          const vd = (el.n1 >= 0 ? opSol.x[el.n1] : 0) - (el.n2 >= 0 ? opSol.x[el.n2] : 0);
          const { gd } = evalDiode(el, vd, Vt);
          stampAC(el.n1, el.n2, gd, 0);
        } else if (el.type === 'NPN' || el.type === 'PNP') {
          const vB = el.nB >= 0 ? opSol.x[el.nB] : 0;
          const vC = el.nC >= 0 ? opSol.x[el.nC] : 0;
          const vE = el.nE >= 0 ? opSol.x[el.nE] : 0;
          const m = evalBjtEbersMoll(el, vB, vC, vE, Vt);
          stampAC(el.nB, el.nE, m.gpi, 0);
          stampAC(el.nB, el.nC, m.gmu, 0);
          stampAC(el.nC, el.nE, m.go, 0);
          if (el.nC >= 0 && el.nB >= 0) A[el.nC][el.nB].re += (m.gm - m.gmr);
          if (el.nC >= 0 && el.nC >= 0) A[el.nC][el.nC].re += m.gmr;
          if (el.nC >= 0 && el.nE >= 0) A[el.nC][el.nE].re -= m.gm;
          if (el.nE >= 0 && el.nB >= 0) A[el.nE][el.nB].re -= (m.gm - m.gmr);
          if (el.nE >= 0 && el.nC >= 0) A[el.nE][el.nC].re -= m.gmr;
          if (el.nE >= 0 && el.nE >= 0) A[el.nE][el.nE].re += m.gm;
        } else if (el.type === 'NMOS' || el.type === 'PMOS') {
          const pol = el.type === 'NMOS' ? 1 : -1;
          const vG = el.nG >= 0 ? opSol.x[el.nG] : 0;
          const vD = el.nD >= 0 ? opSol.x[el.nD] : 0;
          const vS = el.nS >= 0 ? opSol.x[el.nS] : 0;
          let nDrain = el.nD, nSource = el.nS;
          let vgs = pol * (vG - vS), vds = pol * (vD - vS), revDir = 1;
          if (vds < 0) { nDrain = el.nS; nSource = el.nD; vgs = pol * (vG - vD); vds = -vds; revDir = -1; }
          const vov = vgs - pol * el.vto;
          let gm = 0, gds = 1e-11;
          if (vov > 0) {
            if (vds < vov) {
              gm = el.beta * vds * (1 + el.lambda * vds);
              gds = el.beta * (vov - vds) * (1 + el.lambda * vds) + el.beta * (vov * vds - 0.5 * vds * vds) * el.lambda + 1e-11;
            } else {
              gm = el.beta * vov * (1 + el.lambda * vds);
              gds = 0.5 * el.beta * vov * vov * el.lambda + 1e-11;
            }
          }
          stampAC(nDrain, nSource, gds, 0);
          if (nDrain >= 0 && el.nG >= 0) A[nDrain][el.nG].re += gm;
          if (nDrain >= 0 && nSource >= 0) A[nDrain][nSource].re -= gm;
          if (nSource >= 0 && el.nG >= 0) A[nSource][el.nG].re -= gm;
          if (nSource >= 0 && nSource >= 0) A[nSource][nSource].re += gm;
        } else if (el.type === 'VCVS') {
          const br = circuit.numNodes + el.branch;
          if (el.nOutP >= 0) { A[el.nOutP][br].re += 1; A[br][el.nOutP].re += 1; }
          if (el.nOutM >= 0) { A[el.nOutM][br].re -= 1; A[br][el.nOutM].re -= 1; }
          if (el.nCtrlP >= 0) A[br][el.nCtrlP].re -= el.gain;
          if (el.nCtrlM >= 0) A[br][el.nCtrlM].re += el.gain;
        } else if (el.type === 'CCCS') {
          const senseEl = circuit.elements.find(e => e.type === 'V' && e.name.toLowerCase() === el.senseName.toLowerCase());
          if (senseEl) {
            const bSense = circuit.numNodes + senseEl.branch;
            if (el.n1 >= 0) A[el.n1][bSense].re += el.gain;
            if (el.n2 >= 0) A[el.n2][bSense].re -= el.gain;
          }
        } else if (el.type === 'VCCS') {
          const g = el.gain;
          if (el.nOutP >= 0 && el.nCtrlP >= 0) A[el.nOutP][el.nCtrlP].re += g;
          if (el.nOutP >= 0 && el.nCtrlM >= 0) A[el.nOutP][el.nCtrlM].re -= g;
          if (el.nOutM >= 0 && el.nCtrlP >= 0) A[el.nOutM][el.nCtrlP].re -= g;
          if (el.nOutM >= 0 && el.nCtrlM >= 0) A[el.nOutM][el.nCtrlM].re += g;
        } else if (el.type === 'CCVS') {
          const br = circuit.numNodes + el.branch;
          if (el.nOutP >= 0) { A[el.nOutP][br].re += 1; A[br][el.nOutP].re += 1; }
          if (el.nOutM >= 0) { A[el.nOutM][br].re -= 1; A[br][el.nOutM].re -= 1; }
          const senseEl = circuit.elements.find(e => e.type === 'V' && e.name.toLowerCase() === el.senseName.toLowerCase());
          if (senseEl) {
            const bSense = circuit.numNodes + senseEl.branch;
            A[br][bSense].re -= el.gain;
          }
        } else if (el.type === 'TLINE') {
          const b1 = circuit.numNodes + el.b1;
          const b2 = circuit.numNodes + el.b2;
          if (el.n1p >= 0) A[el.n1p][b1].re += 1;
          if (el.n1m >= 0) A[el.n1m][b1].re -= 1;
          if (el.n2p >= 0) A[el.n2p][b2].re += 1;
          if (el.n2m >= 0) A[el.n2m][b2].re -= 1;
          const cosW = Math.cos(w * el.td);
          const sinW = -Math.sin(w * el.td);
          if (el.n1p >= 0) A[b1][el.n1p].re += 1;
          if (el.n1m >= 0) A[b1][el.n1m].re -= 1;
          A[b1][b1].re -= el.z0;
          if (el.n2p >= 0) { A[b1][el.n2p].re -= cosW; A[b1][el.n2p].im -= sinW; }
          if (el.n2m >= 0) { A[b1][el.n2m].re += cosW; A[b1][el.n2m].im += sinW; }
          A[b1][b2].re -= el.z0 * cosW; A[b1][b2].im -= el.z0 * sinW;
          if (el.n2p >= 0) A[b2][el.n2p].re += 1;
          if (el.n2m >= 0) A[b2][el.n2m].re -= 1;
          A[b2][b2].re -= el.z0;
          if (el.n1p >= 0) { A[b2][el.n1p].re -= cosW; A[b2][el.n1p].im -= sinW; }
          if (el.n1m >= 0) { A[b2][el.n1m].re += cosW; A[b2][el.n1m].im += sinW; }
          A[b2][b1].re -= el.z0 * cosW; A[b2][b1].im -= el.z0 * sinW;
        } else if (el.type === 'BEHAV_V') {
          const br = circuit.numNodes + el.branch;
          if (el.nOutP >= 0) { A[el.nOutP][br].re += 1; A[br][el.nOutP].re += 1; }
          if (el.nOutM >= 0) { A[el.nOutM][br].re -= 1; A[br][el.nOutM].re -= 1; }
          const vGet = idx => (idx >= 0 ? (opSol.x[idx] || 0) : 0);
          const f0 = el.evalFn(vGet);
          const eps = 1e-6;
          for (const nIdx of el.refNodes) {
            const f1 = el.evalFn(idx => (idx === nIdx ? (opSol.x[idx] || 0) + eps : (idx >= 0 ? (opSol.x[idx] || 0) : 0)));
            A[br][nIdx].re -= (f1 - f0) / eps;
          }
        } else if (el.type === 'BEHAV_I') {
          const vGet = idx => (idx >= 0 ? (opSol.x[idx] || 0) : 0);
          const i0 = el.evalFn(vGet);
          const eps = 1e-6;
          for (const nIdx of el.refNodes) {
            const i1 = el.evalFn(idx => (idx === nIdx ? (opSol.x[idx] || 0) + eps : (idx >= 0 ? (opSol.x[idx] || 0) : 0)));
            const di = (i1 - i0) / eps;
            if (el.n1 >= 0) A[el.n1][nIdx].re += di;
            if (el.n2 >= 0) A[el.n2][nIdx].re -= di;
          }
        } else if (el.type === 'OPAMP') {
          const br = circuit.numNodes + el.branch;
          if (el.nOut >= 0) { A[el.nOut][br].re += 1; A[br][el.nOut].re += 1; }
          if (el.nP >= 0) A[br][el.nP].re -= el.gain;
          if (el.nM >= 0) A[br][el.nM].re += el.gain;
        } else if (el.type === 'OPAMP5') {
          const br = circuit.numNodes + el.branch;
          if (el.nOut >= 0) { A[el.nOut][br].re += 1; A[br][el.nOut].re += 1; }
          A[br][br].re -= Math.max(0.1, el.rout ?? 50);
          const vP = el.nP >= 0 ? (opSol.x[el.nP] || 0) : 0;
          const vM = el.nM >= 0 ? (opSol.x[el.nM] || 0) : 0;
          const vVp = el.nVp >= 0 ? (opSol.x[el.nVp] || 0) : 0;
          const vVm = el.nVm >= 0 ? (opSol.x[el.nVm] || 0) : 0;
          const eps = 1e-6;
          const dfP = (evalOpamp5Static(el, vP + eps, vM, vVp, vVm) - evalOpamp5Static(el, vP - eps, vM, vVp, vVm)) / (2 * eps);
          const dfM = (evalOpamp5Static(el, vP, vM + eps, vVp, vVm) - evalOpamp5Static(el, vP, vM - eps, vVp, vVm)) / (2 * eps);
          const gbw = el.gbw || 1e6;
          const gain = Math.max(10, el.gain || 100000);
          const tauOl = gain / (2 * Math.PI * gbw);
          const wt = w * tauOl;
          const denom = 1 + wt * wt;
          const reScale = 1 / denom;
          const imScale = -wt / denom;
          if (el.nP >= 0) { A[br][el.nP].re -= dfP * reScale; A[br][el.nP].im -= dfP * imScale; }
          if (el.nM >= 0) { A[br][el.nM].re -= dfM * reScale; A[br][el.nM].im -= dfM * imScale; }
        } else if (el.type === 'VREG') {
          const br = circuit.numNodes + el.branch;
          if (el.nOut >= 0) { A[el.nOut][br].re += 1; A[br][el.nOut].re += 1; }
          if (el.nIn >= 0) A[el.nIn][br].re -= 1;
          const vIn = el.nIn >= 0 ? (opSol.x[el.nIn] || 0) : 0;
          const vGnd = el.nGnd >= 0 ? (opSol.x[el.nGnd] || 0) : 0;
          const vOut = el.nOut >= 0 ? (opSol.x[el.nOut] || 0) : 0;
          const iOut = -(opSol.x[br] || 0);
          const eps = 1e-6;
          const dfInDc = (evalVregTarget(el, vIn + eps, vGnd, vOut, iOut, ambientTempC, true) - evalVregTarget(el, vIn - eps, vGnd, vOut, iOut, ambientTempC, true)) / (2 * eps);
          const dfGnd = (evalVregTarget(el, vIn, vGnd + eps, vOut, iOut, ambientTempC, true) - evalVregTarget(el, vIn, vGnd - eps, vOut, iOut, ambientTempC, true)) / (2 * eps);
          const dfOut = (evalVregTarget(el, vIn, vGnd, vOut + eps, iOut, ambientTempC, true) - evalVregTarget(el, vIn, vGnd, vOut - eps, iOut, ambientTempC, true)) / (2 * eps);
          const dfIout = (evalVregTarget(el, vIn, vGnd, vOut, iOut + eps, ambientTempC, true) - evalVregTarget(el, vIn, vGnd, vOut, iOut - eps, ambientTempC, true)) / (2 * eps);

          let inRe = dfInDc;
          let inIm = 0;
          if (dfInDc < 0.1) {
            const wz = 2 * Math.PI * (el.fPsrr || 1000);
            const wp = wz * 100;
            const xw = w / wz;
            const yw = w / wp;
            const denom = 1 + yw * yw;
            inRe = dfInDc * (1 + xw * yw) / denom;
            inIm = dfInDc * (xw - yw) / denom;
          }

          if (el.nOut >= 0) A[br][el.nOut].re -= dfOut;
          if (el.nGnd >= 0) A[br][el.nGnd].re -= (1 + dfGnd);
          if (el.nIn >= 0) { A[br][el.nIn].re -= inRe; A[br][el.nIn].im -= inIm; }
          A[br][br].re += dfIout;
        }
      }

      if (circuit.couplings?.length) {
        for (const c of circuit.couplings) {
          const b1 = circuit.numNodes + c.el1.branch;
          const b2 = circuit.numNodes + c.el2.branch;
          A[b1][b2].im -= w * c.m;
          A[b2][b1].im -= w * c.m;
        }
      }

      const xAC = solveComplexLinearSystem(A, b);
      magDb['0'].push(-200);
      phaseDeg['0'].push(0);
      circuit.nodeNames.forEach((nName, idx) => {
        const mag = Math.hypot(xAC[idx].re, xAC[idx].im);
        magDb[nName].push(20 * Math.log10(Math.max(1e-12, mag)));
        phaseDeg[nName].push((Math.atan2(xAC[idx].im, xAC[idx].re) * 180) / Math.PI);
      });
    }
    simResult = { type: 'AC', xAxis: freqs, xUnit: 'Hz', traces: magDb, phases: phaseDeg };
  } else if (simType === 'DC') {
    const srcName = (config.dcSource || 'V1').trim();
    const targetSrc = circuit.elements.find(el => (el.type === 'V' || el.type === 'I') && el.name.toLowerCase() === srcName.toLowerCase());
    if (!targetSrc) {
      throw new Error(`Fuente "${srcName}" no encontrada para el barrido .DC`);
    }
    const vStart = parseSpiceValue(config.dcStart || '0');
    const vStop = parseSpiceValue(config.dcStop || '5');
    let vStep = Math.abs(parseSpiceValue(config.dcStep || '0.05')) || 0.05;
    if (vStop < vStart) vStep = -vStep;
    const steps = Math.min(800, Math.max(2, Math.round(Math.abs((vStop - vStart) / vStep))));
    const realStep = (vStop - vStart) / steps;

    const sweepVals = [];
    const traces = { '0': [] };
    circuit.nodeNames.forEach(n => { traces[n] = []; });

    let xPrev = [...opSol.x];
    for (let s = 0; s <= steps; s++) {
      const val = vStart + s * realStep;
      sweepVals.push(val);
      const sol = solveNonlinearStep(circuit, 0, 0, true, 'TRAP', xPrev, { [targetSrc.name]: val }, ambientTempC);
      if (!sol.converged) nonConvergedCount++;
      xPrev = sol.x;
      traces['0'].push(0);
      circuit.nodeNames.forEach((nName, idx) => {
        traces[nName].push(xPrev[idx] || 0);
      });
      const metrics = computeElementMetrics(circuit, xPrev, true, ambientTempC);
      for (const [k, v] of Object.entries(metrics)) {
        if (!traces[k]) traces[k] = [];
        traces[k].push(v);
      }
    }
    simResult = { type: 'DC', xAxis: sweepVals, xUnit: 'V', traces };
  }

  return { opSol, simResult, nonConvergedCount };
}
