// ============================================================================
// TRAZADOR DE CURVAS / COMPROBADOR RÁPIDO DE COMPONENTES (SOLVER REAL MNA)
// ============================================================================

import { parseSpiceValue, formatSI } from './utils.js';
import { APP } from './state.js';
import {
  computePptcColdResistance,
  computePptcDeratingFactor,
  computePptcTauTh
} from './components.js';
import { resolveWurthCapFromProps } from './wurth-caps.js';
import { parseNetlistTextToCircuit, collectSubcktDependencies } from './spice-parser.js';
import { runCircuitAnalysis } from './solver.js';

export const CHECKABLE_TYPES = new Set([
  'D', 'DS', 'DZ', 'TVS',
  'NPN', 'PNP',
  'NMOS', 'PMOS',
  'C', 'CWURTH',
  'NTC', 'PTC', 'PPTC',
  'VREG', 'XFMR'
]);

const DIODE_TYPES = new Set(['D', 'DS', 'DZ', 'TVS']);

export function isComponentCheckable(type) {
  return CHECKABLE_TYPES.has(String(type || '').toUpperCase());
}

export function getCheckerModesForType(type) {
  const t = String(type || '').toUpperCase();
  if (DIODE_TYPES.has(t)) {
    return [
      { id: 'fwd', label: 'Directa IF(VF)', defaultScaleX: 'linear', defaultScaleY: 'log' },
      { id: 'rev', label: 'Inversa IR(VR)', defaultScaleX: 'linear', defaultScaleY: 'log' }
    ];
  }
  if (t === 'NPN' || t === 'PNP') {
    return [
      { id: 'transfer', label: 'Transferencia IC(VBE)', defaultScaleX: 'linear', defaultScaleY: 'log' },
      { id: 'output', label: 'Salida IC(VCE)', defaultScaleX: 'linear', defaultScaleY: 'linear' }
    ];
  }
  if (t === 'NMOS' || t === 'PMOS') {
    return [
      { id: 'transfer', label: 'Transferencia ID(VGS)', defaultScaleX: 'linear', defaultScaleY: 'linear' },
      { id: 'output', label: 'Salida ID(VDS)', defaultScaleX: 'linear', defaultScaleY: 'linear' }
    ];
  }
  if (t === 'C' || t === 'CWURTH') {
    return [
      { id: 'impedance', label: 'Impedancia |Z|(f)', defaultScaleX: 'log', defaultScaleY: 'log' }
    ];
  }
  if (t === 'NTC' || t === 'PTC') {
    return [
      { id: 'rt', label: 'Resistencia R(T)', defaultScaleX: 'linear', defaultScaleY: 'log' }
    ];
  }
  if (t === 'PPTC') {
    return [
      { id: 'trip', label: 'Disparo t_trip(I)', defaultScaleX: 'log', defaultScaleY: 'log' }
    ];
  }
  if (t === 'VREG') {
    return [
      { id: 'line', label: 'Regulación Vout(Vin)', defaultScaleX: 'linear', defaultScaleY: 'linear' }
    ];
  }
  if (t === 'XFMR') {
    return [
      { id: 'tran', label: 'Ensayo AC (.TRAN)', defaultScaleX: 'linear', defaultScaleY: 'linear' }
    ];
  }
  return [];
}

function sanitizeModelName(raw, fallback = 'DUT_MOD') {
  const clean = String(raw || '').replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+/, '');
  if (!clean) return fallback;
  return /^[0-9]/.test(clean) ? `M_${clean}` : clean;
}

function numVal(v, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  const x = typeof v === 'number' ? v : parseSpiceValue(String(v));
  return Number.isFinite(x) ? x : fallback;
}

function fmtCompact(val) {
  if (!Number.isFinite(val)) return '0';
  if (val === 0) return '0';
  const a = Math.abs(val);
  if (a >= 1e-3 && a < 1e4) {
    return Number(val.toPrecision(4)).toString();
  }
  return val.toExponential(3);
}

function buildSubcktBundleText(subName, spiceSubckts = {}, spiceModels = {}) {
  const deps = collectSubcktDependencies([subName], spiceSubckts);
  const blocks = [];
  for (const dName of deps) {
    const s = spiceSubckts[dName];
    if (s && s.raw) blocks.push(s.raw);
  }
  // Incluir modelos .MODEL globales que pueda referenciar el .SUBCKT
  for (const m of Object.values(spiceModels || {})) {
    if (m?.raw) blocks.push(m.raw);
  }
  return blocks.join('\n');
}

function formatModelLineFromSpec(type, modelName, props) {
  const t = String(type || '').toUpperCase();
  if (DIODE_TYPES.has(t)) {
    const is = Math.max(1e-22, numVal(props.is, 2.52e-9));
    const n = Math.max(0.05, numVal(props.n, 1.752));
    const rs = Math.max(0, numVal(props.rs, 0.05));
    const bv = Math.abs(numVal(props.bv, t === 'DZ' ? 5.1 : (t === 'TVS' ? 15 : 100)));
    const ibv = Math.max(1e-12, numVal(props.ibv, 1e-3));
    const eg = numVal(props.eg, t === 'DS' ? 0.69 : 1.11);
    const xti = numVal(props.xti, 3);
    const dir = t === 'TVS' ? ` DIR=${String(props.dir || 'BI').toUpperCase()}` : '';
    return `.MODEL ${modelName} ${t}(IS=${fmtCompact(is)} N=${fmtCompact(n)} RS=${fmtCompact(rs)} BV=${fmtCompact(bv)} IBV=${fmtCompact(ibv)} EG=${fmtCompact(eg)} XTI=${fmtCompact(xti)}${dir})`;
  }
  if (t === 'NPN' || t === 'PNP') {
    const is = Math.max(1e-22, numVal(props.is, 1e-14));
    const bf = Math.max(1, numVal(props.bf, 150));
    const nf = Math.max(0.1, numVal(props.nf, 1));
    const vaf = Math.max(1, numVal(props.vaf, 100));
    const br = Math.max(0.05, numVal(props.br, 1));
    return `.MODEL ${modelName} ${t}(IS=${fmtCompact(is)} BF=${fmtCompact(bf)} NF=${fmtCompact(nf)} VAF=${fmtCompact(vaf)} BR=${fmtCompact(br)})`;
  }
  if (t === 'NMOS' || t === 'PMOS') {
    const vto = numVal(props.vto, t === 'NMOS' ? 2.0 : -2.0);
    const kp = Math.max(1e-9, numVal(props.kp, 0.5));
    const lambda = Math.max(0, numVal(props.lambda, 0.01));
    const w = Math.max(1e-6, numVal(props.w, 1));
    const l = Math.max(1e-6, numVal(props.l, 1));
    const wlStr = (Math.abs(w - 1) > 1e-6 || Math.abs(l - 1) > 1e-6) ? ` W=${fmtCompact(w)} L=${fmtCompact(l)}` : '';
    return `.MODEL ${modelName} ${t}(VTO=${fmtCompact(vto)} KP=${fmtCompact(kp)} LAMBDA=${fmtCompact(lambda)}${wlStr})`;
  }
  if (t === 'C') {
    const c = Math.max(1e-15, numVal(props.value ?? props.c, 100e-9));
    const esr = Math.max(0, numVal(props.esr, 0));
    const esl = Math.max(0, numVal(props.esl, 0));
    return `.MODEL ${modelName} C(C=${fmtCompact(c)} ESR=${fmtCompact(esr)} ESL=${fmtCompact(esl)})`;
  }
  if (t === 'CWURTH') {
    const cap = resolveWurthCapFromProps(props);
    return `Würth ${cap.series} · MPN ${cap.mpn} (${cap.pkg}) | C=${formatSI(cap.c, 'F', 2)} ESR=${formatSI(cap.esr, 'Ω', 3)} ESL=${formatSI(cap.esl, 'H', 2)} Rpar=${formatSI(cap.rpar, 'Ω', 1)}`;
  }
  if (t === 'NTC') {
    const r25 = Math.max(1e-3, numVal(props.r25, 10000));
    const beta = Math.max(100, numVal(props.beta, 3950));
    return `.MODEL ${modelName} NTC(R25=${fmtCompact(r25)} BETA=${fmtCompact(beta)})`;
  }
  if (t === 'PTC') {
    const r25 = Math.max(1e-3, numVal(props.r25, 1000));
    const ts = numVal(props.ts, 80);
    const ks = Math.max(0.01, numVal(props.ks, 0.18));
    const rMax = Math.max(r25 * 2, numVal(props.rMax, 1e6));
    return `.MODEL ${modelName} PTC(R25=${fmtCompact(r25)} TS=${fmtCompact(ts)} KS=${fmtCompact(ks)} RMAX=${fmtCompact(rMax)})`;
  }
  if (t === 'PPTC') {
    const ih = Math.max(1e-3, numVal(props.ih, 0.75));
    const it = Math.max(ih * 1.05, numVal(props.it, ih * 2));
    const rMin = Math.max(1e-4, numVal(props.rMin, 0.18));
    const r1Max = Math.max(rMin, numVal(props.r1Max, 1.0));
    const iTest = Math.max(it * 1.05, numVal(props.iTest, Math.max(it * 2, 8.0)));
    const tTripTest = Math.max(1e-4, numVal(props.tTripTest, 0.3));
    const pExp = Math.max(1.2, Math.min(4.0, numVal(props.pExp, 2.0)));
    const derate85 = Math.max(0.05, Math.min(0.95, numVal(props.derate85, 0.43)));
    return `.MODEL ${modelName} PPTC(IH=${fmtCompact(ih)} IT=${fmtCompact(it)} RMIN=${fmtCompact(rMin)} R1MAX=${fmtCompact(r1Max)} ITEST=${fmtCompact(iTest)} TTRIPTEST=${fmtCompact(tTripTest)} PEXP=${fmtCompact(pExp)} DERATE85=${fmtCompact(derate85)})`;
  }
  if (t === 'VREG') {
    const vOut = Math.max(0.1, numVal(props.vOut, 5.0));
    const vDrop = Math.max(0.01, numVal(props.vDrop, 2.0));
    const rOut = Math.max(1e-4, numVal(props.rOut, 0.005));
    const iq = Math.max(0, numVal(props.iq, 3.2e-3));
    const iPeak = Math.max(0.01, numVal(props.iPeak, 2.2));
    const iSc = Math.max(0.005, numVal(props.iSc, 0.6));
    return `.MODEL ${modelName} VREG(VOUT=${fmtCompact(vOut)} VDROP=${fmtCompact(vDrop)} ROUT=${fmtCompact(rOut)} IQ=${fmtCompact(iq)} IPEAK=${fmtCompact(iPeak)} ISC=${fmtCompact(iSc)})`;
  }
  if (t === 'XFMR') {
    const lp = Math.max(1e-9, numVal(props.lp, 10e-3));
    const ls = Math.max(1e-9, numVal(props.ls, 10e-3));
    const k = Math.max(0.01, Math.min(0.9999, numVal(props.k, 0.995)));
    const rp = Math.max(1e-4, numVal(props.rp, 0.5));
    const rs = Math.max(1e-4, numVal(props.rs, 0.5));
    return `.MODEL ${modelName} XFMR(LP=${fmtCompact(lp)} LS=${fmtCompact(ls)} K=${fmtCompact(k)} RP=${fmtCompact(rp)} RS=${fmtCompact(rs)})`;
  }
  return '';
}

export function specFromSchematicComponent(comp, spiceModels = APP.spiceModels, spiceSubckts = APP.spiceSubckts) {
  if (!comp || !isComponentCheckable(comp.type)) return null;
  const type = String(comp.type).toUpperCase();
  const p = { ...(comp.props || {}) };
  const rawModel = p.model || comp.name || type;
  const modelName = sanitizeModelName(rawModel, `${type}_DUT`);

  // Combinar parámetros faltantes del modelo en librería si existen
  const libMod = p.model && spiceModels?.[p.model];
  if (libMod?.params) {
    const mp = libMod.params;
    if (DIODE_TYPES.has(type)) {
      if (p.eg === undefined && mp.EG !== undefined) p.eg = mp.EG;
      if (p.xti === undefined && mp.XTI !== undefined) p.xti = mp.XTI;
    } else if (type === 'NPN' || type === 'PNP') {
      if (p.nf === undefined && mp.NF !== undefined) p.nf = mp.NF;
      if (p.br === undefined && mp.BR !== undefined) p.br = mp.BR;
    } else if (type === 'C') {
      if (p.esl === undefined && mp.ESL !== undefined) p.esl = mp.ESL;
    }
  }

  let subcktText = null;
  let subcktName = null;
  let modelLine = '';
  const sub = p.model && spiceSubckts?.[p.model];
  if (sub && (DIODE_TYPES.has(type) || type === 'NPN' || type === 'PNP' || type === 'NMOS' || type === 'PMOS')) {
    subcktName = sub.name;
    subcktText = buildSubcktBundleText(sub.name, spiceSubckts, spiceModels);
    modelLine = `.SUBCKT ${sub.name} ${sub.pins.join(' ')} (${sub.lines.length} elementos internos)`;
  } else {
    modelLine = formatModelLineFromSpec(type, modelName, p);
  }

  let titleName = comp.name;
  if (type === 'CWURTH') {
    const cap = resolveWurthCapFromProps(p);
    titleName = `${comp.name} · ${cap.series} (${cap.mpn})`;
  } else if (p.model && p.model !== comp.name) {
    titleName = `${comp.name} · ${p.model}`;
  }

  return {
    type,
    name: titleName,
    modelName,
    subcktName,
    subcktText,
    props: p,
    modelLine
  };
}

export function specFromLibraryModel(modObj) {
  if (!modObj || !isComponentCheckable(modObj.type)) return null;
  const type = String(modObj.type).toUpperCase();
  const mp = modObj.params || {};
  const p = {};
  if (DIODE_TYPES.has(type)) {
    p.is = mp.IS ?? '2.52n';
    p.n = mp.N ?? '1.752';
    p.rs = mp.RS ?? '0.05';
    p.bv = mp.BV ?? (type === 'DZ' ? '5.1' : (type === 'TVS' ? '15' : '100'));
    p.ibv = mp.IBV ?? '1m';
    p.eg = mp.EG ?? (type === 'DS' ? '0.69' : '1.11');
    p.xti = mp.XTI ?? '3';
    if (mp.DIR) p.dir = mp.DIR;
  } else if (type === 'NPN' || type === 'PNP') {
    p.is = mp.IS ?? '1e-14';
    p.bf = mp.BF ?? '150';
    p.nf = mp.NF ?? '1';
    p.vaf = mp.VAF ?? '100';
    p.br = mp.BR ?? '1';
  } else if (type === 'NMOS' || type === 'PMOS') {
    p.vto = mp.VTO ?? (type === 'NMOS' ? '2.0' : '-2.0');
    p.kp = mp.KP ?? '0.5';
    p.lambda = mp.LAMBDA ?? '0.01';
    p.w = mp.W ?? '1';
    p.l = mp.L ?? '1';
  } else if (type === 'C') {
    p.value = mp.C ?? '100n';
    p.esr = mp.ESR ?? '0';
    p.esl = mp.ESL ?? '0';
  } else if (type === 'NTC') {
    p.r25 = mp.R25 ?? '10k';
    p.beta = mp.BETA ?? '3950';
  } else if (type === 'PTC') {
    p.r25 = mp.R25 ?? '1k';
    p.ts = mp.TS ?? '80';
    p.ks = mp.KS ?? '0.18';
    p.rMax = mp.RMAX ?? '1Meg';
  } else if (type === 'PPTC') {
    p.ih = mp.IH ?? '0.75';
    p.it = mp.IT ?? '1.5';
    p.vMax = mp.VMAX ?? '33';
    p.rMin = mp.RMIN ?? '0.18';
    p.r1Max = mp.R1MAX ?? '1.0';
    p.iTest = mp.ITEST ?? '8.0';
    p.tTripTest = mp.TTRIPTEST ?? '0.3';
    p.pExp = mp.PEXP ?? '2.0';
    p.derate85 = mp.DERATE85 ?? '0.43';
    if (mp.TAUTH) p.tauTh = mp.TAUTH;
  } else if (type === 'VREG') {
    p.vOut = mp.VOUT ?? '5.0';
    p.vDrop = mp.VDROP ?? '2.0';
    p.rOut = mp.ROUT ?? '5m';
    p.iq = mp.IQ ?? '3.2m';
    p.iPeak = mp.IPEAK ?? '2.2';
    p.iSc = mp.ISC ?? '0.6';
  } else if (type === 'XFMR') {
    p.lp = mp.LP ?? '10m';
    p.ls = mp.LS ?? '10m';
    p.k = mp.K ?? '0.995';
    p.rp = mp.RP ?? '0.5';
    p.rs = mp.RS ?? '0.5';
  }

  const modelName = sanitizeModelName(modObj.name, `${type}_MOD`);
  return {
    type,
    name: `${modObj.name} (.MODEL ${type})`,
    modelName,
    subcktName: null,
    subcktText: null,
    props: p,
    modelLine: modObj.raw || formatModelLineFromSpec(type, modelName, p)
  };
}

export function specFromLibrarySubckt(subObj, spiceModels = APP.spiceModels, spiceSubckts = APP.spiceSubckts) {
  if (!subObj || !isComponentCheckable(subObj.compatType)) return null;
  const type = String(subObj.compatType).toUpperCase();
  if (!(DIODE_TYPES.has(type) || type === 'NPN' || type === 'PNP' || type === 'NMOS' || type === 'PMOS')) {
    return null;
  }
  const innerMod = Object.values(subObj.models || {})[0];
  const mp = innerMod?.params || {};
  const p = {
    is: mp.IS, n: mp.N, rs: mp.RS, bv: mp.BV, ibv: mp.IBV, eg: mp.EG, xti: mp.XTI,
    bf: mp.BF, nf: mp.NF, vaf: mp.VAF, br: mp.BR,
    vto: mp.VTO, kp: mp.KP, lambda: mp.LAMBDA
  };
  return {
    type,
    name: `${subObj.name} (.SUBCKT ${type})`,
    modelName: sanitizeModelName(subObj.name, `${type}_SUB`),
    subcktName: subObj.name,
    subcktText: buildSubcktBundleText(subObj.name, spiceSubckts, spiceModels),
    props: p,
    modelLine: `.SUBCKT ${subObj.name} ${subObj.pins.join(' ')} (${subObj.lines.length} elementos internos)`
  };
}

// ============================================================================
// AUDITORÍA DE SANIDAD DEL MODELO
// ============================================================================

export function auditComponentSpec(spec) {
  const issues = [];
  if (!spec) return { status: 'error', issues: [{ level: 'error', msg: 'Componente no soportado.' }] };
  const t = spec.type;
  const p = spec.props || {};

  if (DIODE_TYPES.has(t)) {
    const is = numVal(p.is, 2.52e-9);
    const n = numVal(p.n, 1.752);
    const rs = numVal(p.rs, 0.05);
    const bv = Math.abs(numVal(p.bv, t === 'DZ' ? 5.1 : (t === 'TVS' ? 15 : 100)));
    const eg = numVal(p.eg, t === 'DS' ? 0.69 : 1.11);

    if (!spec.subcktName) {
      if (is <= 2e-18) {
        issues.push({
          level: 'error',
          msg: `IS = ${is.toExponential(2)} A está pegado al límite mínimo (≤ 2e-18 A): la curva directa o de fuga puede estar mal ajustada.`
        });
      }
      if (n < 0.5 || n > 4.5) {
        issues.push({
          level: 'warn',
          msg: `Factor de idealidad N = ${n.toFixed(3)} fuera del rango físico habitual (0.5 – 4.5).`
        });
      }
      if (t === 'DS' && eg >= 1.0) {
        issues.push({
          level: 'warn',
          msg: `Diodo Schottky con EG = ${eg.toFixed(2)} eV (silicio PN). Para Schottky suele ser 0.60 – 0.69 eV para modelar bien la deriva térmica.`
        });
      }
      if ((t === 'D' || t === 'DS') && bv <= 10) {
        issues.push({
          level: 'warn',
          msg: `Tensión de ruptura BV = ${bv} V es muy baja para un rectificador/Schottky.`
        });
      }
      if ((t === 'DZ' || t === 'TVS') && (bv < 1.5 || bv > 500)) {
        issues.push({
          level: 'warn',
          msg: `Tensión de ruptura BV = ${bv} V inusual para ${t}.`
        });
      }
      if (rs > 50) {
        issues.push({
          level: 'warn',
          msg: `Resistencia serie RS = ${formatSI(rs, 'Ω', 2)} muy alta (> 50 Ω).`
        });
      }
    }
  } else if (t === 'NPN' || t === 'PNP') {
    if (!spec.subcktName) {
      const bf = numVal(p.bf, 150);
      const is = numVal(p.is, 1e-14);
      const nf = numVal(p.nf, 1);
      if (bf < 5 || bf > 2000) {
        issues.push({ level: 'warn', msg: `Ganancia BF (hFE) = ${bf} fuera del rango típico (5 – 2000).` });
      }
      if (is <= 2e-18 || is >= 1e-6) {
        issues.push({ level: 'warn', msg: `IS = ${is.toExponential(2)} A fuera del rango habitual para BJT (1e-17 – 1e-9 A).` });
      }
      if (nf < 0.7 || nf > 2.2) {
        issues.push({ level: 'warn', msg: `Factor de idealidad NF = ${nf.toFixed(3)} fuera del rango habitual (0.7 – 2.2).` });
      }
    }
  } else if (t === 'NMOS' || t === 'PMOS') {
    if (!spec.subcktName) {
      const vto = numVal(p.vto, t === 'NMOS' ? 2.0 : -2.0);
      const kp = numVal(p.kp, 0.5);
      if (t === 'NMOS' && vto <= 0) {
        issues.push({ level: 'error', msg: `VTO = ${vto} V en NMOS (para enriquecimiento debe ser positivo, ej. +1.5 a +4 V).` });
      }
      if (t === 'PMOS' && vto >= 0) {
        issues.push({ level: 'error', msg: `VTO = ${vto} V en PMOS (en SPICE debe ser negativo, ej. -1.5 a -4 V).` });
      }
      if (kp <= 1e-5) {
        issues.push({ level: 'warn', msg: `KP = ${kp.toExponential(2)} A/V² muy bajo; el canal entregará muy poca corriente.` });
      }
    }
  } else if (t === 'C' || t === 'CWURTH') {
    const cap = t === 'CWURTH'
      ? resolveWurthCapFromProps(p)
      : { c: numVal(p.value ?? p.c, 100e-9), esr: Math.max(0, numVal(p.esr, 0)), esl: Math.max(0, numVal(p.esl, 0)) };
    if (cap.c <= 0) {
      issues.push({ level: 'error', msg: 'Capacidad C ≤ 0 inválida.' });
    }
    if (cap.esr === 0 && cap.esl === 0) {
      issues.push({
        level: 'info',
        msg: 'Condensador ideal (ESR = 0, ESL = 0): sin pérdidas ni frecuencia de autorresonancia (SRF).'
      });
    }
  } else if (t === 'NTC') {
    const beta = numVal(p.beta, 3950);
    if (beta < 1000 || beta > 6500) {
      issues.push({ level: 'warn', msg: `Beta = ${beta} K fuera del rango típico de termistores NTC (1000 – 6500 K).` });
    }
  } else if (t === 'PTC') {
    const r25 = numVal(p.r25, 1000);
    const rMax = numVal(p.rMax, 1e6);
    if (rMax <= r25 * 2) {
      issues.push({ level: 'warn', msg: 'Rmax muy próxima a R25: apenas se observará transición térmica.' });
    }
  } else if (t === 'PPTC') {
    const ih = numVal(p.ih, 0.75);
    const it = numVal(p.it, ih * 2);
    const rMin = numVal(p.rMin, 0.18);
    const r1Max = numVal(p.r1Max, 1.0);
    if (it <= ih) {
      issues.push({ level: 'error', msg: `IT (${it} A) debe ser estrictamente mayor que IH (${ih} A).` });
    }
    if (r1Max < rMin) {
      issues.push({ level: 'warn', msg: `R1max (${r1Max} Ω) es menor que Rmin (${rMin} Ω).` });
    }
  } else if (t === 'VREG') {
    const iPeak = numVal(p.iPeak, 2.2);
    const iSc = numVal(p.iSc, 0.6);
    if (iSc > iPeak) {
      issues.push({ level: 'warn', msg: `Corriente de cortocircuito Isc (${iSc} A) supera a Ipeak (${iPeak} A).` });
    }
  } else if (t === 'XFMR') {
    const lp = numVal(p.lp, 10e-3);
    const ls = numVal(p.ls, 10e-3);
    const k = numVal(p.k, 0.995);
    if (lp <= 0 || ls <= 0) {
      issues.push({ level: 'error', msg: 'Las inductancias Lp y Ls deben ser mayores que cero.' });
    }
    if (k < 0.8) {
      issues.push({ level: 'warn', msg: `Factor de acoplamiento k = ${k} bajo (< 0.8): alta inductancia de dispersión.` });
    }
  }

  const hasError = issues.some(i => i.level === 'error');
  const hasWarn = issues.some(i => i.level === 'warn');
  const status = hasError ? 'error' : (hasWarn ? 'warn' : 'ok');
  return { status, issues };
}

// ============================================================================
// UTILIDADES DE INTERPOLACIÓN DE MÉTRICAS
// ============================================================================

function findXForTargetY(xs, ys, targetY) {
  for (let i = 1; i < xs.length; i++) {
    const y0 = ys[i - 1];
    const y1 = ys[i];
    if ((y0 <= targetY && y1 >= targetY) || (y0 >= targetY && y1 <= targetY)) {
      const dy = y1 - y0;
      if (Math.abs(dy) < 1e-30) return xs[i];
      const t = (targetY - y0) / dy;
      return xs[i - 1] + t * (xs[i] - xs[i - 1]);
    }
  }
  return null;
}

function interpYAtX(xs, ys, targetX) {
  if (!xs.length) return null;
  if (targetX <= xs[0]) return ys[0];
  if (targetX >= xs[xs.length - 1]) return ys[ys.length - 1];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] >= targetX) {
      const dx = xs[i] - xs[i - 1];
      if (Math.abs(dx) < 1e-30) return ys[i];
      const t = (targetX - xs[i - 1]) / dx;
      return ys[i - 1] + t * (ys[i] - ys[i - 1]);
    }
  }
  return ys[ys.length - 1];
}

function resolveCustomXRange(xRange, defMin, defMax, minAllowed = -Infinity, maxAllowed = Infinity) {
  if (xRange && Number.isFinite(xRange.xMin) && Number.isFinite(xRange.xMax) && xRange.xMax > xRange.xMin) {
    const lo = Math.max(minAllowed, Math.min(maxAllowed, xRange.xMin));
    const hi = Math.max(minAllowed, Math.min(maxAllowed, xRange.xMax));
    if (hi > lo + 1e-15) {
      return { lo, hi, custom: true };
    }
  }
  return { lo: defMin, hi: defMax, custom: false };
}

export function parseCheckerXInput(raw, xUnit = '') {
  if (raw === null || raw === undefined) return NaN;
  const s = String(raw).trim();
  if (!s) return NaN;
  if (xUnit === '°C' || xUnit === 'ms' || xUnit === 'µs') {
    const cleaned = s.replace(/(?:°C|°|C|ms|µs|us)$/i, '').trim();
    const v = Number(cleaned);
    return Number.isFinite(v) ? v : NaN;
  }
  const v = parseSpiceValue(s);
  return Number.isFinite(v) ? v : NaN;
}

export function formatCheckerXInput(val, xUnit = '') {
  if (!Number.isFinite(val)) return '';
  if (xUnit === '°C' || xUnit === 'ms' || xUnit === 'µs') {
    return Number(val.toPrecision(4)).toString();
  }
  if (val === 0) return '0';
  const abs = Math.abs(val);
  const prefixes = [
    { t: 1e9, p: 'G' },
    { t: 1e6, p: 'Meg' },
    { t: 1e3, p: 'k' },
    { t: 1, p: '' },
    { t: 1e-3, p: 'm' },
    { t: 1e-6, p: 'u' },
    { t: 1e-9, p: 'n' },
    { t: 1e-12, p: 'p' }
  ];
  for (const { t, p } of prefixes) {
    if (abs >= t * 0.999) {
      const scaled = Number((val / t).toPrecision(4));
      return `${scaled}${p}`;
    }
  }
  return val.toExponential(3);
}

export function sampleCurvesAtX(curves = [], xVal, scaleY = 'linear') {
  const readings = [];
  if (!Number.isFinite(xVal)) return readings;
  for (const c of curves) {
    const pts = c.pts || [];
    if (pts.length < 2) continue;
    let yInterp = null;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if ((a.x <= xVal && b.x >= xVal) || (a.x >= xVal && b.x <= xVal)) {
        const dx = b.x - a.x;
        const frac = Math.abs(dx) < 1e-30 ? 0 : (xVal - a.x) / dx;
        if (scaleY === 'log' && a.y > 0 && b.y > 0) {
          yInterp = Math.pow(10, Math.log10(a.y) + frac * (Math.log10(b.y) - Math.log10(a.y)));
        } else {
          yInterp = a.y + frac * (b.y - a.y);
        }
        break;
      }
    }
    if (yInterp !== null && Number.isFinite(yInterp)) {
      readings.push({ label: c.label, color: c.color || '#00e5ff', y: yInterp });
    }
  }
  return readings;
}

// ============================================================================
// MOTOR DE SIMULACIÓN DE CURVAS POR FAMILIA DE COMPONENTE
// ============================================================================

function runDiodeCheck(spec, mode, xRange = null) {
  const t = spec.type;
  const p = spec.props || {};
  const bv = Math.abs(numVal(p.bv, t === 'DZ' ? 5.1 : (t === 'TVS' ? 15 : 100)));
  const modName = spec.subcktName || spec.modelName;
  const modBlock = spec.subcktName ? spec.subcktText : formatModelLineFromSpec(t, modName, p);
  const instLine = spec.subcktName
    ? `X1 vd 0 ${modName}`
    : `D1 vd 0 ${modName}`;

  let nonConvergedCount = 0;

  if (mode === 'rev') {
    const defMaxSrc = Math.max(5, bv * 1.25 + 2.5);
    const rng = resolveCustomXRange(xRange, 0, defMaxSrc, 0, Math.max(defMaxSrc * 3, 2000));
    const vStartSrc = rng.custom ? Math.max(0, rng.lo * 0.98) : 0;
    const vStopSrc = rng.custom ? (rng.hi >= bv * 0.95 ? Math.max(rng.hi * 1.18 + 2.0, defMaxSrc) : rng.hi * 1.02) : defMaxSrc;
    const rLim = Math.max(10, (Math.max(vStopSrc, defMaxSrc) - bv) / 0.12);
    const step = Math.max(1e-4, (vStopSrc - vStartSrc) / 180);
    // Polarización inversa: fuente negativa en ánodo => V_rev = V(vd)
    const revInst = spec.subcktName
      ? `X1 0 vd ${modName}`
      : `D1 0 vd ${modName}`;
    const net = `V1 vs 0 DC 0\nRlim vs vd ${rLim.toFixed(3)}\n${revInst}\n${modBlock}\n.DC V1 ${vStartSrc.toFixed(4)} ${vStopSrc.toFixed(4)} ${step.toFixed(5)}\n.END`;
    const { circuit } = parseNetlistTextToCircuit(net);

    const runAtTemp = (tempC) => {
      const res = runCircuitAnalysis(circuit, {
        simType: 'DC', dcSource: 'V1', dcStart: String(vStartSrc), dcStop: String(vStopSrc), dcStep: String(step), ambientTempC: tempC
      });
      nonConvergedCount += res.nonConvergedCount;
      const vds = res.simResult.traces.vd || [];
      const ivs = res.simResult.traces['I(V1)'] || [];
      const pts = [];
      for (let i = 0; i < vds.length; i++) {
        const vr = Math.max(0, vds[i]);
        const ir = Math.abs(ivs[i] || 0);
        pts.push({ x: vr, y: ir });
      }
      return pts;
    };

    const pts25 = runAtTemp(25);
    const pts100 = runAtTemp(100);
    const xs25 = pts25.map(pt => pt.x);
    const ys25 = pts25.map(pt => pt.y);
    const xs100 = pts100.map(pt => pt.x);
    const ys100 = pts100.map(pt => pt.y);

    const vrTest = Math.max(0.5, bv * 0.8);
    const ir25 = interpYAtX(xs25, ys25, vrTest);
    const ir100 = interpYAtX(xs100, ys100, vrTest);
    const bvMeas = findXForTargetY(xs25, ys25, 1e-3);

    return {
      title: `Curva Inversa / Ruptura — ${spec.name}`,
      subtitle: `Barrido .DC en polarización inversa con Rlim=${formatSI(rLim, 'Ω', 1)} · 25 °C vs 100 °C`,
      xLabel: 'Tensión Inversa VR',
      xUnit: 'V',
      yLabel: 'Corriente Inversa |IR|',
      yUnit: 'A',
      defaultScaleX: 'linear',
      defaultScaleY: 'log',
      curves: [
        { label: 'Ta = 25 °C', color: '#00e5ff', pts: pts25 },
        { label: 'Ta = 100 °C', color: '#f59e0b', pts: pts100 }
      ],
      guides: [
        { axis: 'x', val: bv, label: `BV=${formatSI(bv, 'V', 2)}`, color: '#ef4444' }
      ],
      metrics: [
        { label: `IR @ ${formatSI(vrTest, 'V', 2)} (25°C)`, value: ir25 !== null ? formatSI(ir25, 'A', 2) : '—' },
        { label: `IR @ ${formatSI(vrTest, 'V', 2)} (100°C)`, value: ir100 !== null ? formatSI(ir100, 'A', 2) : '—' },
        { label: 'Ruptura medida @ 1 mA', value: bvMeas !== null ? formatSI(bvMeas, 'V', 2) : `> ${formatSI(xs25.at(-1) || 0, 'V', 2)}` },
        { label: 'BV nominal modelo', value: formatSI(bv, 'V', 2) }
      ],
      nonConvergedCount
    };
  }

  // Modo Directa IF(VF)
  let vMaxAuto = t === 'DS' ? 0.75 : 1.15;
  // Prueba rápida a 1.15 V para detectar LEDs o diodos HV de alto VF
  const probeNet = `V1 vd 0 DC ${vMaxAuto}\n${instLine}\n${modBlock}\n.OP\n.END`;
  try {
    const { circuit: cProbe } = parseNetlistTextToCircuit(probeNet);
    const { simResult: rProbe } = runCircuitAnalysis(cProbe, { simType: 'OP', ambientTempC: 25 });
    const iProbe = Math.abs(rProbe.traces['I(V1)']?.[0] || 0);
    if (iProbe < 5e-3) vMaxAuto = 3.2;
    else if (iProbe > 12) vMaxAuto = t === 'DS' ? 0.55 : 0.9;
  } catch {}

  const rng = resolveCustomXRange(xRange, 0, vMaxAuto, 0, 20);
  const step = Math.max(1e-5, (rng.hi - rng.lo) / 180);
  const net = `V1 vd 0 DC 0\n${instLine}\n${modBlock}\n.DC V1 ${rng.lo.toFixed(5)} ${rng.hi.toFixed(5)} ${step.toFixed(6)}\n.END`;
  const { circuit } = parseNetlistTextToCircuit(net);

  const runFwdTemp = (tempC) => {
    const res = runCircuitAnalysis(circuit, {
      simType: 'DC', dcSource: 'V1', dcStart: String(rng.lo), dcStop: String(rng.hi), dcStep: String(step), ambientTempC: tempC
    });
    nonConvergedCount += res.nonConvergedCount;
    const xs = res.simResult.xAxis || [];
    const ivs = res.simResult.traces['I(V1)'] || [];
    const iCap = rng.custom ? 100 : 20;
    const pts = [];
    for (let i = 0; i < xs.length; i++) {
      const iVal = Math.abs(ivs[i] || 0);
      if (iVal > iCap) break; // evita que una cola vertical aplaste la escala lineal
      pts.push({ x: xs[i], y: iVal });
    }
    return pts;
  };

  const pts25 = runFwdTemp(25);
  const pts100 = runFwdTemp(100);
  const xs25 = pts25.map(pt => pt.x);
  const ys25 = pts25.map(pt => pt.y);
  const xs100 = pts100.map(pt => pt.x);
  const ys100 = pts100.map(pt => pt.y);

  const vf10 = findXForTargetY(xs25, ys25, 10e-3);
  const vf100 = findXForTargetY(xs25, ys25, 100e-3);
  const vf500 = findXForTargetY(xs25, ys25, 500e-3);
  const vf100Hot = findXForTargetY(xs100, ys100, 100e-3);
  const driftMvC = (vf100 !== null && vf100Hot !== null) ? ((vf100Hot - vf100) * 1000) / 75 : null;

  return {
    title: `Curva Directa IF(VF) — ${spec.name}`,
    subtitle: `Barrido .DC directo · Superposición térmica 25 °C vs 100 °C`,
    xLabel: 'Tensión Directa VF',
    xUnit: 'V',
    yLabel: 'Corriente Directa IF',
    yUnit: 'A',
    defaultScaleX: 'linear',
    defaultScaleY: 'log',
    curves: [
      { label: 'Ta = 25 °C', color: '#00e5ff', pts: pts25 },
      { label: 'Ta = 100 °C', color: '#f59e0b', pts: pts100 }
    ],
    guides: [],
    metrics: [
      { label: 'VF @ 10 mA (25°C)', value: vf10 !== null ? formatSI(vf10, 'V', 3) : '—' },
      { label: 'VF @ 100 mA (25°C)', value: vf100 !== null ? formatSI(vf100, 'V', 3) : '—' },
      { label: 'VF @ 500 mA (25°C)', value: vf500 !== null ? formatSI(vf500, 'V', 3) : '—' },
      { label: 'Deriva térmica (100mA)', value: driftMvC !== null ? `${driftMvC.toFixed(2)} mV/°C` : '—' }
    ],
    nonConvergedCount
  };
}

function runBjtCheck(spec, mode, xRange = null) {
  const isPnp = spec.type === 'PNP';
  const p = spec.props || {};
  const bf = Math.max(1, numVal(p.bf, 150));
  const nf = Math.max(0.1, numVal(p.nf, 1));
  const modName = spec.subcktName || spec.modelName;
  const modBlock = spec.subcktName ? spec.subcktText : formatModelLineFromSpec(spec.type, modName, p);
  const instLine = spec.subcktName
    ? `X1 c b 0 ${modName}`
    : `Q1 c b 0 ${modName}`;

  let nonConvergedCount = 0;

  if (mode === 'output') {
    const rng = resolveCustomXRange(xRange, 0, 12, 0, 500);
    const step = Math.max(1e-4, (rng.hi - rng.lo) / 140);
    // Familia IC(VCE) para 5 corrientes de base Ib
    const icTargetMax = 0.1; // 100 mA objetivo
    const ibMax = Math.max(1e-6, Math.min(20e-3, icTargetMax / bf));
    const ibSteps = [0.2, 0.4, 0.6, 0.8, 1.0].map(f => ibMax * f);
    const palette = ['#38bdf8', '#22d3ee', '#10b981', '#f59e0b', '#ec4899'];
    const curves = [];

    const vceLine = isPnp ? 'Vce 0 c DC 0' : 'Vce c 0 DC 0';
    for (let idx = 0; idx < ibSteps.length; idx++) {
      const ib = ibSteps[idx];
      const ibLine = isPnp ? `Ib b 0 DC ${ib.toExponential(4)}` : `Ib 0 b DC ${ib.toExponential(4)}`;
      const net = `${vceLine}\n${ibLine}\n${instLine}\n${modBlock}\n.DC Vce ${rng.lo.toFixed(4)} ${rng.hi.toFixed(4)} ${step.toFixed(5)}\n.END`;
      const { circuit } = parseNetlistTextToCircuit(net);
      const res = runCircuitAnalysis(circuit, {
        simType: 'DC', dcSource: 'Vce', dcStart: String(rng.lo), dcStop: String(rng.hi), dcStep: String(step), ambientTempC: 25
      });
      nonConvergedCount += res.nonConvergedCount;
      const xs = res.simResult.xAxis || [];
      const ics = (res.simResult.traces['I(Vce)'] || []).map(Math.abs);
      curves.push({
        label: `IB = ${formatSI(ib, 'A', 1)}`,
        color: palette[idx % palette.length],
        pts: xs.map((v, k) => ({ x: v, y: ics[k] || 0 }))
      });
    }

    const midCurve = curves[2];
    const icAt5V = interpYAtX(midCurve.pts.map(pt => pt.x), midCurve.pts.map(pt => pt.y), 5);
    const icAt10V = interpYAtX(midCurve.pts.map(pt => pt.x), midCurve.pts.map(pt => pt.y), 10);
    const hfeEff = icAt5V !== null ? icAt5V / ibSteps[2] : bf;

    return {
      title: `Curvas de Salida IC(VCE) — ${spec.name}`,
      subtitle: `Familia .DC ${spec.type} · 5 escalones de corriente de base IB (Ta = 25 °C)`,
      xLabel: '|VCE|',
      xUnit: 'V',
      yLabel: '|IC|',
      yUnit: 'A',
      defaultScaleX: 'linear',
      defaultScaleY: 'linear',
      curves,
      guides: [],
      metrics: [
        { label: `IC @ VCE=5V (IB=${formatSI(ibSteps[2], 'A', 1)})`, value: icAt5V !== null ? formatSI(icAt5V, 'A', 2) : '—' },
        { label: 'IC @ VCE=10V (efecto Early)', value: icAt10V !== null ? formatSI(icAt10V, 'A', 2) : '—' },
        { label: 'hFE efectivo medido', value: `${hfeEff.toFixed(1)}` },
        { label: 'NF modelo', value: `${nf.toFixed(3)}` }
      ],
      nonConvergedCount
    };
  }

  // Transferencia IC(VBE) @ VCE = 5 V
  const rng = resolveCustomXRange(xRange, 0.25, 1.05, 0, 5);
  const vceLine = isPnp ? 'Vce 0 c DC 5' : 'Vce c 0 DC 5';
  const vbeLine = isPnp ? 'Vbe 0 b DC 0' : 'Vbe b 0 DC 0';
  const step = Math.max(1e-5, (rng.hi - rng.lo) / 180);
  const net = `${vceLine}\n${vbeLine}\n${instLine}\n${modBlock}\n.DC Vbe ${rng.lo.toFixed(5)} ${rng.hi.toFixed(5)} ${step.toFixed(6)}\n.END`;
  const { circuit } = parseNetlistTextToCircuit(net);

  const runTransferTemp = (tempC) => {
    const res = runCircuitAnalysis(circuit, {
      simType: 'DC', dcSource: 'Vbe', dcStart: String(rng.lo), dcStop: String(rng.hi), dcStep: String(step), ambientTempC: tempC
    });
    nonConvergedCount += res.nonConvergedCount;
    const xs = res.simResult.xAxis || [];
    const ics = (res.simResult.traces['I(Vce)'] || []).map(Math.abs);
    const ibs = (res.simResult.traces['I(Vbe)'] || []).map(Math.abs);
    const iCap = rng.custom ? 20.0 : 2.0;
    const pts = [];
    for (let i = 0; i < xs.length; i++) {
      if ((ics[i] || 0) > iCap) break;
      pts.push({ x: xs[i], y: ics[i] || 0, ib: ibs[i] || 0 });
    }
    return pts;
  };

  const pts25 = runTransferTemp(25);
  const pts100 = runTransferTemp(100);
  const xs25 = pts25.map(pt => pt.x);
  const ys25 = pts25.map(pt => pt.y);

  const vbe1m = findXForTargetY(xs25, ys25, 1e-3);
  const vbe10m = findXForTargetY(xs25, ys25, 10e-3);
  const vbe100m = findXForTargetY(xs25, ys25, 100e-3);

  // hFE real medido cerca de 10 mA
  let hfeMeas = bf;
  const idx10m = pts25.findIndex(pt => pt.y >= 10e-3);
  if (idx10m >= 0 && pts25[idx10m].ib > 1e-12) {
    hfeMeas = pts25[idx10m].y / pts25[idx10m].ib;
  }

  return {
    title: `Transferencia IC(VBE) — ${spec.name}`,
    subtitle: `Barrido .DC ${spec.type} @ |VCE| = 5 V · Superposición 25 °C vs 100 °C`,
    xLabel: '|VBE|',
    xUnit: 'V',
    yLabel: '|IC|',
    yUnit: 'A',
    defaultScaleX: 'linear',
    defaultScaleY: 'log',
    curves: [
      { label: 'Ta = 25 °C', color: '#00e5ff', pts: pts25.map(pt => ({ x: pt.x, y: pt.y })) },
      { label: 'Ta = 100 °C', color: '#f59e0b', pts: pts100.map(pt => ({ x: pt.x, y: pt.y })) }
    ],
    guides: [],
    metrics: [
      { label: 'VBE @ 1 mA (25°C)', value: vbe1m !== null ? formatSI(vbe1m, 'V', 3) : '—' },
      { label: 'VBE @ 10 mA (25°C)', value: vbe10m !== null ? formatSI(vbe10m, 'V', 3) : '—' },
      { label: 'VBE @ 100 mA (25°C)', value: vbe100m !== null ? formatSI(vbe100m, 'V', 3) : '—' },
      { label: 'hFE efectivo / NF', value: `${hfeMeas.toFixed(1)} · NF=${nf.toFixed(2)}` }
    ],
    nonConvergedCount
  };
}

function runMosfetCheck(spec, mode, xRange = null) {
  const isPmos = spec.type === 'PMOS';
  const p = spec.props || {};
  const vtoAbs = Math.abs(numVal(p.vto, 2.0));
  const wVal = Math.max(1e-6, numVal(p.w, 1));
  const lVal = Math.max(1e-6, numVal(p.l, 1));
  const modName = spec.subcktName || spec.modelName;
  const modBlock = spec.subcktName ? spec.subcktText : formatModelLineFromSpec(spec.type, modName, p);
  const instLine = spec.subcktName
    ? `X1 d g 0 ${modName}`
    : `M1 d g 0 0 ${modName} W=${fmtCompact(wVal)} L=${fmtCompact(lVal)}`;

  let nonConvergedCount = 0;

  const measureRdsOn = (vgsMag) => {
    const vdsLine = isPmos ? 'Vds 0 d DC 0.1' : 'Vds d 0 DC 0.1';
    const vgsLine = isPmos ? `Vgs 0 g DC ${vgsMag}` : `Vgs g 0 DC ${vgsMag}`;
    const net = `${vdsLine}\n${vgsLine}\n${instLine}\n${modBlock}\n.OP\n.END`;
    try {
      const { circuit } = parseNetlistTextToCircuit(net);
      const res = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: 25 });
      const id = Math.abs(res.simResult.traces['I(Vds)']?.[0] || 0);
      if (id < 1e-6) return null;
      return 0.1 / id;
    } catch {
      return null;
    }
  };

  if (mode === 'output') {
    const rng = resolveCustomXRange(xRange, 0, 12, 0, 500);
    const step = Math.max(1e-4, (rng.hi - rng.lo) / 140);
    const vgsList = [0.6, 1.4, 2.4, 3.8, 5.5].map(dv => +(vtoAbs + dv).toFixed(2));
    const palette = ['#38bdf8', '#22d3ee', '#10b981', '#f59e0b', '#ec4899'];
    const curves = [];
    const vdsLine = isPmos ? 'Vds 0 d DC 0' : 'Vds d 0 DC 0';

    for (let idx = 0; idx < vgsList.length; idx++) {
      const vgs = vgsList[idx];
      const vgsLine = isPmos ? `Vgs 0 g DC ${vgs}` : `Vgs g 0 DC ${vgs}`;
      const net = `${vdsLine}\n${vgsLine}\n${instLine}\n${modBlock}\n.DC Vds ${rng.lo.toFixed(4)} ${rng.hi.toFixed(4)} ${step.toFixed(5)}\n.END`;
      const { circuit } = parseNetlistTextToCircuit(net);
      const res = runCircuitAnalysis(circuit, {
        simType: 'DC', dcSource: 'Vds', dcStart: String(rng.lo), dcStop: String(rng.hi), dcStep: String(step), ambientTempC: 25
      });
      nonConvergedCount += res.nonConvergedCount;
      const xs = res.simResult.xAxis || [];
      const ids = (res.simResult.traces['I(Vds)'] || []).map(Math.abs);
      curves.push({
        label: `|VGS| = ${vgs} V`,
        color: palette[idx % palette.length],
        pts: xs.map((v, k) => ({ x: v, y: ids[k] || 0 }))
      });
    }

    const rds45 = measureRdsOn(4.5);
    const rds10 = measureRdsOn(10);
    const topCurve = curves[curves.length - 1];
    const idTop = interpYAtX(topCurve.pts.map(pt => pt.x), topCurve.pts.map(pt => pt.y), 10);

    return {
      title: `Curvas de Salida ID(VDS) — ${spec.name}`,
      subtitle: `Familia .DC ${spec.type} · 5 niveles de |VGS| por encima de |VTO|=${vtoAbs.toFixed(2)} V`,
      xLabel: '|VDS|',
      xUnit: 'V',
      yLabel: '|ID|',
      yUnit: 'A',
      defaultScaleX: 'linear',
      defaultScaleY: 'linear',
      curves,
      guides: [],
      metrics: [
        { label: 'RDS(on) @ 4.5 V', value: rds45 !== null ? formatSI(rds45, 'Ω', 3) : 'Corte' },
        { label: 'RDS(on) @ 10 V', value: rds10 !== null ? formatSI(rds10, 'Ω', 3) : 'Corte' },
        { label: `ID @ VDS=10V (${vgsList.at(-1)}V)`, value: idTop !== null ? formatSI(idTop, 'A', 2) : '—' },
        { label: '|VTO| nominal', value: formatSI(vtoAbs, 'V', 2) }
      ],
      nonConvergedCount
    };
  }

  // Transferencia ID(VGS) @ |VDS| = 10 V
  const vgsMaxAuto = Math.max(10, Math.min(20, Math.ceil(vtoAbs * 2.5 + 4)));
  const rng = resolveCustomXRange(xRange, 0, vgsMaxAuto, 0, 50);
  const step = Math.max(1e-4, (rng.hi - rng.lo) / 180);
  const vdsLine = isPmos ? 'Vds 0 d DC 10' : 'Vds d 0 DC 10';
  const vgsLine = isPmos ? 'Vgs 0 g DC 0' : 'Vgs g 0 DC 0';
  const net = `${vdsLine}\n${vgsLine}\n${instLine}\n${modBlock}\n.DC Vgs ${rng.lo.toFixed(4)} ${rng.hi.toFixed(4)} ${step.toFixed(5)}\n.END`;
  const { circuit } = parseNetlistTextToCircuit(net);
  const res = runCircuitAnalysis(circuit, {
    simType: 'DC', dcSource: 'Vgs', dcStart: String(rng.lo), dcStop: String(rng.hi), dcStep: String(step), ambientTempC: 25
  });
  nonConvergedCount += res.nonConvergedCount;
  const xs = res.simResult.xAxis || [];
  const ids = (res.simResult.traces['I(Vds)'] || []).map(Math.abs);

  const vthMeas = findXForTargetY(xs, ids, 1e-3);
  const id5 = interpYAtX(xs, ids, 5);
  const id10 = interpYAtX(xs, ids, 10);
  const rds45 = measureRdsOn(4.5);
  const rds10 = measureRdsOn(10);

  return {
    title: `Transferencia ID(VGS) — ${spec.name}`,
    subtitle: `Barrido .DC ${spec.type} @ |VDS| = 10 V (Ta = 25 °C)`,
    xLabel: '|VGS|',
    xUnit: 'V',
    yLabel: '|ID|',
    yUnit: 'A',
    defaultScaleX: 'linear',
    defaultScaleY: 'linear',
    curves: [
      { label: `${spec.type} @ |VDS|=10V`, color: '#00e5ff', pts: xs.map((v, k) => ({ x: v, y: ids[k] || 0 })) }
    ],
    guides: vthMeas !== null ? [{ axis: 'x', val: vthMeas, label: `Vth≈${vthMeas.toFixed(2)}V`, color: '#f59e0b' }] : [],
    metrics: [
      { label: 'VGS(th) @ 1 mA', value: vthMeas !== null ? formatSI(vthMeas, 'V', 2) : '—' },
      { label: 'RDS(on) @ 4.5 V', value: rds45 !== null ? formatSI(rds45, 'Ω', 3) : 'Corte' },
      { label: 'RDS(on) @ 10 V', value: rds10 !== null ? formatSI(rds10, 'Ω', 3) : 'Corte' },
      { label: 'ID @ 5V / 10V', value: `${formatSI(id5 || 0, 'A', 2)} / ${formatSI(id10 || 0, 'A', 2)}` }
    ],
    nonConvergedCount
  };
}

function runCapacitorCheck(spec, xRange = null) {
  const p = spec.props || {};
  let cVal, esrVal, eslVal, rparVal, subtitleExtra = '';
  if (spec.type === 'CWURTH') {
    const cap = resolveWurthCapFromProps(p);
    cVal = cap.c;
    esrVal = cap.esr;
    eslVal = cap.esl;
    rparVal = cap.rpar;
    subtitleExtra = ` · ${cap.series} ${cap.pkg} (${cap.kind})`;
  } else {
    cVal = Math.max(1e-15, numVal(p.value ?? p.c, 100e-9));
    esrVal = Math.max(0, numVal(p.esr, 0));
    eslVal = Math.max(0, numVal(p.esl, 0));
    rparVal = 1e10;
  }

  const rng = resolveCustomXRange(xRange, 10, 100e6, 0.1, 10e9);
  const decades = Math.max(0.15, Math.log10(rng.hi / rng.lo));
  const acPtsPerDec = Math.max(18, Math.min(200, Math.round(160 / decades)));

  // Circuito real MNA .AC con fuente de corriente de 1 A => |V(n1)| = |Z(jω)|
  const lines = ['I1 0 n1 AC 1'];
  if (esrVal > 0 && eslVal > 0) {
    lines.push(`Rser n1 nA ${esrVal}`);
    lines.push(`C1 nA nB ${cVal}`);
    lines.push(`Rpar nA nB ${rparVal}`);
    lines.push(`Lser nB 0 ${eslVal}`);
  } else if (eslVal > 0) {
    lines.push(`C1 n1 nB ${cVal}`);
    lines.push(`Rpar n1 nB ${rparVal}`);
    lines.push(`Lser nB 0 ${eslVal}`);
  } else if (esrVal > 0) {
    lines.push(`Rser n1 nA ${esrVal}`);
    lines.push(`C1 nA 0 ${cVal}`);
    lines.push(`Rpar nA 0 ${rparVal}`);
  } else {
    lines.push(`C1 n1 0 ${cVal}`);
    lines.push(`Rpar n1 0 ${rparVal}`);
  }
  lines.push(`.AC DEC ${acPtsPerDec} ${rng.lo} ${rng.hi}`, '.END');

  const { circuit } = parseNetlistTextToCircuit(lines.join('\n'));
  for (const el of circuit.elements) {
    if (el.type === 'L') {
      el.esr = 0;
      el.isat = 1e9;
    }
  }
  const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
    simType: 'AC', acStart: String(rng.lo), acStop: String(rng.hi), acPoints: String(acPtsPerDec), ambientTempC: 25
  });

  const freqs = simResult.xAxis || [];
  const magDb = simResult.traces.n1 || [];
  const zReal = freqs.map((f, i) => ({ x: f, y: Math.pow(10, (magDb[i] ?? -200) / 20) }));
  const zIdeal = freqs.map(f => ({ x: f, y: 1 / (2 * Math.PI * f * cVal) }));

  const srfHz = eslVal > 0 ? 1 / (2 * Math.PI * Math.sqrt(cVal * eslVal)) : null;
  const xs = zReal.map(pt => pt.x);
  const ys = zReal.map(pt => pt.y);
  const z1k = interpYAtX(xs, ys, 1e3);
  const z100k = interpYAtX(xs, ys, 1e5);
  const z10M = interpYAtX(xs, ys, 10e6);
  const minZ = ys.length ? Math.min(...ys) : esrVal;

  const guides = [];
  if (srfHz && srfHz >= rng.lo && srfHz <= rng.hi) {
    guides.push({ axis: 'x', val: srfHz, label: `SRF=${formatSI(srfHz, 'Hz', 2)}`, color: '#f59e0b' });
  }
  if (esrVal > 0) {
    guides.push({ axis: 'y', val: esrVal, label: `ESR=${formatSI(esrVal, 'Ω', 2)}`, color: '#10b981' });
  }

  return {
    title: `Impedancia |Z|(f) — ${spec.name}`,
    subtitle: `Barrido .AC MNA ${formatSI(rng.lo, 'Hz', 1)} – ${formatSI(rng.hi, 'Hz', 1)}${subtitleExtra}`,
    xLabel: 'Frecuencia f',
    xUnit: 'Hz',
    yLabel: 'Impedancia |Z|',
    yUnit: 'Ω',
    defaultScaleX: 'log',
    defaultScaleY: 'log',
    curves: [
      { label: '|Z|(f) real (C+ESR+ESL)', color: '#00e5ff', pts: zReal },
      { label: '|Z| ideal = 1/(2πfC)', color: '#64748b', dash: [5, 4], pts: zIdeal }
    ],
    guides,
    metrics: [
      { label: 'Capacidad C / ESR', value: `${formatSI(cVal, 'F', 2)} · ${formatSI(esrVal, 'Ω', 3)}` },
      { label: 'ESL / SRF', value: eslVal > 0 ? `${formatSI(eslVal, 'H', 2)} · ${formatSI(srfHz, 'Hz', 2)}` : 'Ideal (ESL=0)' },
      { label: '|Z| @ 1kHz / 100kHz', value: `${formatSI(z1k || 0, 'Ω', 2)} / ${formatSI(z100k || 0, 'Ω', 2)}` },
      { label: '|Z| mín / @ 10MHz', value: `${formatSI(minZ, 'Ω', 3)} / ${formatSI(z10M || 0, 'Ω', 2)}` }
    ],
    nonConvergedCount
  };
}

function runThermistorCheck(spec, xRange = null) {
  const rng = resolveCustomXRange(xRange, -40, 150, -65, 250);
  const modLine = formatModelLineFromSpec(spec.type, spec.modelName, spec.props);
  const net = `V1 n1 0 DC 1\nRT1 n1 0 ${spec.modelName}\n${modLine}\n.OP\n.END`;
  const { circuit } = parseNetlistTextToCircuit(net);

  const pts = [];
  let nonConvergedCount = 0;
  const nSteps = rng.custom ? 60 : 38;
  for (let k = 0; k <= nSteps; k++) {
    const T = rng.lo + (k / nSteps) * (rng.hi - rng.lo);
    const res = runCircuitAnalysis(circuit, { simType: 'OP', ambientTempC: T });
    nonConvergedCount += res.nonConvergedCount;
    const iVal = Math.abs(res.simResult.traces['I(RT1)']?.[0] || 1e-12);
    pts.push({ x: T, y: 1 / Math.max(1e-12, iVal) });
  }

  const xs = pts.map(pt => pt.x);
  const ys = pts.map(pt => pt.y);
  const r0 = interpYAtX(xs, ys, 0);
  const r25 = interpYAtX(xs, ys, 25);
  const r85 = interpYAtX(xs, ys, 85);
  const r125 = interpYAtX(xs, ys, 125);

  return {
    title: `Curva Térmica R(T) — ${spec.name}`,
    subtitle: `Barrido .OP de ${rng.lo.toFixed(0)} °C a ${rng.hi.toFixed(0)} °C (${spec.type})`,
    xLabel: 'Temperatura T',
    xUnit: '°C',
    yLabel: 'Resistencia R',
    yUnit: 'Ω',
    defaultScaleX: 'linear',
    defaultScaleY: 'log',
    curves: [
      { label: `R(T) ${spec.type}`, color: spec.type === 'NTC' ? '#00e5ff' : '#f59e0b', pts }
    ],
    guides: [
      { axis: 'x', val: 25, label: '25 °C', color: '#10b981' }
    ],
    metrics: [
      { label: 'R @ 0 °C', value: formatSI(r0 || 0, 'Ω', 2) },
      { label: 'R @ 25 °C', value: formatSI(r25 || 0, 'Ω', 2) },
      { label: 'R @ 85 °C', value: formatSI(r85 || 0, 'Ω', 2) },
      { label: 'R @ 125 °C', value: formatSI(r125 || 0, 'Ω', 2) }
    ],
    nonConvergedCount
  };
}

function runPptcCheck(spec, xRange = null) {
  const p = spec.props || {};
  const ih = Math.max(1e-3, numVal(p.ih, 0.75));
  const it = Math.max(ih * 1.05, numVal(p.it, ih * 2));
  const rMin = Math.max(1e-4, numVal(p.rMin, 0.18));
  const r1Max = Math.max(rMin, numVal(p.r1Max, 1.0));
  const iTest = Math.max(it * 1.05, numVal(p.iTest, Math.max(it * 2, 8.0)));
  const tTripTest = Math.max(1e-4, numVal(p.tTripTest, 0.3));
  const pExp = Math.max(1.2, Math.min(4.0, numVal(p.pExp, 2.0)));
  const derate85 = Math.max(0.05, Math.min(0.95, numVal(p.derate85, 0.43)));
  const vMax = Math.max(5, numVal(p.vMax, 33));
  const elMeta = { ih, it, rMin, r1Max, rMode: p.rMode || 'NOM', iTest, tTripTest, pExp, derate85, tauTh: numVal(p.tauTh, NaN) };
  const rCold = computePptcColdResistance(elMeta);
  const tau = computePptcTauTh(elMeta);
  const modLine = formatModelLineFromSpec('PPTC', spec.modelName, p);

  let nonConvergedCount = 0;

  const measureTripAtCurrent = (iProbe, tempC) => {
    const der = computePptcDeratingFactor(elMeta, tempC);
    const iTrig = 0.5 * (ih + it) * der;
    if (iProbe <= iTrig * 1.02) return null;
    const ratio = Math.pow(iProbe / iTrig, pExp);
    const tEst = Math.min(180, Math.max(2e-4, tau * Math.log(ratio / Math.max(1e-6, ratio - 1))));
    const tStop = Math.min(200, Math.max(0.004, tEst * 2.1));
    const tStep = tStop / 90;
    const vSupply = Math.max(12, Math.min(vMax, iProbe * (rCold + 0.2) + 2));
    const rLoad = Math.max(0.02, vSupply / iProbe - rCold);
    const net = `V1 in 0 DC ${vSupply.toFixed(3)}\nR_F1 in out ${spec.modelName}\nRload out 0 ${rLoad.toFixed(5)}\n${modLine}\n.TRAN ${tStep.toExponential(2)} ${tStop.toExponential(2)}\n.END`;
    const { circuit } = parseNetlistTextToCircuit(net);
    const res = runCircuitAnalysis(circuit, {
      simType: 'TRAN', tranStep: String(tStep), tranStop: String(tStop), ambientTempC: tempC
    });
    nonConvergedCount += res.nonConvergedCount;
    const arr = res.simResult.traces['I(R_F1)'] || res.simResult.traces['I(F1)'] || [];
    const iPeak = Math.max(...arr.map(Math.abs), 0);
    const idx = arr.findIndex(v => Math.abs(v) < iPeak * 0.5);
    return (idx >= 0 && res.simResult.xAxis[idx] > 0) ? res.simResult.xAxis[idx] : null;
  };

  const sweepTemp = (tempC) => {
    const der = computePptcDeratingFactor(elMeta, tempC);
    const iTrig = 0.5 * (ih + it) * der;
    const defLo = iTrig * 1.12;
    const defHi = Math.max(iTest * 2.5, it * 6, defLo * 4);
    const rng = resolveCustomXRange(xRange, defLo, defHi, 1e-3, 1000);
    const iLo = Math.max(iTrig * 1.08, rng.lo);
    const iHi = Math.max(iLo * 1.05, rng.hi);
    const pts = [];
    const nPts = 10;
    for (let k = 0; k < nPts; k++) {
      const iProbe = iLo * Math.pow(iHi / iLo, k / (nPts - 1));
      const tTrip = measureTripAtCurrent(iProbe, tempC);
      if (tTrip !== null && tTrip > 0) {
        pts.push({ x: iProbe, y: tTrip });
      }
    }
    return pts;
  };

  const pts23 = sweepTemp(23);
  const pts85 = sweepTemp(85);
  const t2xIt = measureTripAtCurrent(it * 2, 23);
  const tItest23 = measureTripAtCurrent(iTest, 23);
  const ih85 = ih * computePptcDeratingFactor(elMeta, 85);

  // Comprobar retención en IH a 23°C durante 2 s
  let holdOk = true;
  try {
    const iHoldProbe = ih * 0.95;
    const vH = Math.max(6, iHoldProbe * (rCold + 1));
    const rLH = Math.max(0.1, vH / iHoldProbe - rCold);
    const netH = `V1 in 0 DC ${vH.toFixed(3)}\nR_F1 in out ${spec.modelName}\nRload out 0 ${rLH.toFixed(4)}\n${modLine}\n.TRAN 0.05 2.0\n.END`;
    const { circuit: cH } = parseNetlistTextToCircuit(netH);
    const rH = runCircuitAnalysis(cH, { simType: 'TRAN', tranStep: '0.05', tranStop: '2.0', ambientTempC: 23 });
    const arrH = rH.simResult.traces['I(R_F1)'] || [];
    const iStart = Math.abs(arrH[0] || iHoldProbe);
    const iEnd = Math.abs(arrH.at(-1) || 0);
    holdOk = iEnd >= iStart * 0.7;
  } catch {}

  return {
    title: `Curva de Disparo t_trip(I) — ${spec.name}`,
    subtitle: `Ensayos .TRAN reales · 23 °C vs 85 °C (Rfrío = ${formatSI(rCold, 'Ω', 3)})`,
    xLabel: 'Corriente de Falta I',
    xUnit: 'A',
    yLabel: 'Tiempo de Disparo t_trip',
    yUnit: 's',
    defaultScaleX: 'log',
    defaultScaleY: 'log',
    curves: [
      { label: 'Ta = 23 °C', color: '#00e5ff', pts: pts23 },
      { label: 'Ta = 85 °C (derating)', color: '#f59e0b', pts: pts85 }
    ],
    guides: [
      { axis: 'x', val: ih, label: `IH=${formatSI(ih, 'A', 2)}`, color: '#10b981' },
      { axis: 'x', val: it, label: `IT=${formatSI(it, 'A', 2)}`, color: '#ef4444' }
    ],
    metrics: [
      { label: `Retención @ IH (${formatSI(ih, 'A', 2)})`, value: holdOk ? 'OK (no dispara)' : '⚠ Disparó' },
      { label: `t_trip @ 2×IT (${formatSI(it * 2, 'A', 2)})`, value: t2xIt !== null ? formatSI(t2xIt, 's', 2) : '—' },
      { label: `t_trip @ Itest (${formatSI(iTest, 'A', 2)})`, value: tItest23 !== null ? formatSI(tItest23, 's', 3) : '—' },
      { label: 'IH @ 85 °C / Rfrío', value: `${formatSI(ih85, 'A', 2)} · ${formatSI(rCold, 'Ω', 2)}` }
    ],
    nonConvergedCount
  };
}

function runVregCheck(spec, xRange = null) {
  const p = spec.props || {};
  const vOutNom = Math.max(0.1, numVal(p.vOut, 5.0));
  const vDropNom = Math.max(0.01, numVal(p.vDrop, 2.0));
  const iPeak = Math.max(0.05, numVal(p.iPeak, 2.2));
  const iLoadTest = Math.min(0.1, iPeak * 0.15);
  const rLoad = Math.max(10, vOutNom / Math.max(1e-3, iLoadTest));
  const vInMaxAuto = Math.max(vOutNom + vDropNom + 6, vOutNom * 2.2 + 2);
  const rng = resolveCustomXRange(xRange, 0, vInMaxAuto, 0, 120);
  const step = Math.max(1e-4, (rng.hi - rng.lo) / 160);
  const modLine = formatModelLineFromSpec('VREG', spec.modelName, p);

  const net = `V1 in 0 DC 0\nU1 in 0 out ${spec.modelName}\nRload out 0 ${rLoad.toFixed(3)}\n${modLine}\n.DC V1 ${rng.lo.toFixed(4)} ${rng.hi.toFixed(4)} ${step.toFixed(5)}\n.END`;
  const { circuit } = parseNetlistTextToCircuit(net);
  const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
    simType: 'DC', dcSource: 'V1', dcStart: String(rng.lo), dcStop: String(rng.hi), dcStep: String(step), ambientTempC: 25
  });

  const vins = simResult.xAxis || [];
  const vouts = simResult.traces.out || [];
  const iV1 = simResult.traces['I(V1)'] || [];

  const vinNom = vOutNom + vDropNom + 3;
  const vOutReg = interpYAtX(vins, vouts, vinNom);
  const iInNom = Math.abs(interpYAtX(vins, iV1, vinNom) || 0);
  const iLoadNom = (vOutReg || 0) / rLoad;
  const iqMeas = Math.max(0, iInNom - iLoadNom);

  const vKneeIn = findXForTargetY(vins, vouts, (vOutReg || vOutNom) * 0.98);
  const dropMeas = vKneeIn !== null ? Math.max(0, vKneeIn - (vOutReg || vOutNom) * 0.98) : vDropNom;

  return {
    title: `Regulación de Línea Vout(Vin) — ${spec.name}`,
    subtitle: `Barrido .DC con carga Rload = ${formatSI(rLoad, 'Ω', 1)} (~${formatSI(iLoadTest, 'A', 1)})`,
    xLabel: 'Tensión de Entrada Vin',
    xUnit: 'V',
    yLabel: 'Tensión de Salida Vout',
    yUnit: 'V',
    defaultScaleX: 'linear',
    defaultScaleY: 'linear',
    curves: [
      { label: 'Vout regulada', color: '#00e5ff', pts: vins.map((v, i) => ({ x: v, y: vouts[i] || 0 })) },
      { label: 'Referencia Vout = Vin', color: '#64748b', dash: [5, 4], pts: vins.map(v => ({ x: v, y: Math.min(v, (vOutReg || vOutNom) * 1.35) })) }
    ],
    guides: [
      { axis: 'y', val: vOutNom, label: `Vout=${vOutNom.toFixed(2)}V`, color: '#10b981' }
    ],
    metrics: [
      { label: `Vout @ Vin=${vinNom.toFixed(1)}V`, value: vOutReg !== null ? formatSI(vOutReg, 'V', 3) : '—' },
      { label: 'Dropout medido (98%)', value: formatSI(dropMeas, 'V', 2) },
      { label: 'Corriente reposo Iq', value: formatSI(iqMeas, 'A', 2) },
      { label: 'Corriente carga ensayo', value: formatSI(iLoadNom, 'A', 2) }
    ],
    nonConvergedCount
  };
}

function runXfmrCheck(spec) {
  const p = spec.props || {};
  const lp = Math.max(1e-9, numVal(p.lp, 10e-3));
  const ls = Math.max(1e-9, numVal(p.ls, 10e-3));
  const k = Math.max(0.01, Math.min(0.9999, numVal(p.k, 0.995)));
  const rp = Math.max(1e-4, numVal(p.rp, 0.5));
  const rs = Math.max(1e-4, numVal(p.rs, 0.5));
  const ratioNom = Math.sqrt(ls / lp);

  // Elegir frecuencia y carga realistas según el tamaño de Lp
  let fTest = 1000;
  let vpRms = 10;
  if (lp >= 0.2) {
    fTest = 50;
    vpRms = 230;
  } else if (lp < 2e-3) {
    fTest = 50000;
    vpRms = 10;
  }
  const rLoad = Math.max(10, Math.min(2000, (2 * Math.PI * fTest * ls) / 8));
  const vpPeak = vpRms * Math.SQRT2;
  const tStop = 3 / fTest;
  const tStep = tStop / 240;

  const net = [
    `Vp p1 0 SIN(0 ${vpPeak.toFixed(4)} ${fTest})`,
    `Rp p1 p2 ${rp}`,
    `L1 p2 0 ${lp}`,
    `L2 s1 0 ${ls}`,
    `K1 L1 L2 ${k}`,
    `Rs s1 s2 ${rs}`,
    `Rload s2 0 ${rLoad.toFixed(3)}`,
    `.TRAN ${tStep.toExponential(2)} ${tStop.toExponential(2)}`,
    '.END'
  ].join('\n');

  const { circuit } = parseNetlistTextToCircuit(net);
  for (const el of circuit.elements) {
    if (el.type === 'L') {
      el.esr = 0;
      el.isat = 1e9;
    }
  }
  const { simResult, nonConvergedCount } = runCircuitAnalysis(circuit, {
    simType: 'TRAN', tranStep: String(tStep), tranStop: String(tStop), ambientTempC: 25
  });

  const ts = simResult.xAxis || [];
  const vpArr = simResult.traces.p1 || [];
  const vsArr = simResult.traces.s2 || [];
  const ipArr = simResult.traces['I(Vp)'] || [];

  // Calcular RMS sobre el último ciclo (régimen permanente)
  const startIdx = Math.floor(ts.length * 0.66);
  let sumVs2 = 0, sumVp2 = 0, sumPin = 0, sumPout = 0, cnt = 0;
  for (let i = startIdx; i < ts.length; i++) {
    const vp = vpArr[i] || 0;
    const vs = vsArr[i] || 0;
    const ip = -(ipArr[i] || 0);
    sumVp2 += vp * vp;
    sumVs2 += vs * vs;
    sumPin += vp * ip;
    sumPout += (vs * vs) / rLoad;
    cnt++;
  }
  const vsRms = cnt > 0 ? Math.sqrt(sumVs2 / cnt) : 0;
  const vpRmsMeas = cnt > 0 ? Math.sqrt(sumVp2 / cnt) : vpRms;
  const effPct = sumPin > 1e-9 ? Math.max(0, Math.min(100, (sumPout / sumPin) * 100)) : 0;
  const ratioEff = vpRmsMeas > 1e-6 ? vsRms / vpRmsMeas : ratioNom;

  const scaleToMs = fTest <= 1000;
  const xMult = scaleToMs ? 1e3 : 1e6;
  const xUnit = scaleToMs ? 'ms' : 'µs';

  return {
    title: `Ensayo Transformador (.TRAN) — ${spec.name}`,
    subtitle: `f = ${formatSI(fTest, 'Hz', 0)} · Vp = ${vpRms} Vrms · Rload = ${formatSI(rLoad, 'Ω', 1)}`,
    xLabel: 'Tiempo t',
    xUnit,
    yLabel: 'Tensión Secundario Vs',
    yUnit: 'V',
    defaultScaleX: 'linear',
    defaultScaleY: 'linear',
    curves: [
      { label: `Vs(t) secundario (${vsRms.toFixed(2)} Vrms)`, color: '#00e5ff', pts: ts.map((t, i) => ({ x: t * xMult, y: vsArr[i] || 0 })) },
      { label: `Vp(t) × n ideal`, color: '#64748b', dash: [5, 4], pts: ts.map((t, i) => ({ x: t * xMult, y: (vpArr[i] || 0) * ratioNom })) }
    ],
    guides: [],
    metrics: [
      { label: 'Vs_rms medida', value: formatSI(vsRms, 'V', 2) },
      { label: 'Relación efectiva / nominal', value: `${ratioEff.toFixed(3)} / ${ratioNom.toFixed(3)}` },
      { label: 'Rendimiento estimado', value: `${effPct.toFixed(1)} %` },
      { label: 'Carga de prueba', value: `${formatSI(rLoad, 'Ω', 1)} @ ${formatSI(fTest, 'Hz', 0)}` }
    ],
    nonConvergedCount
  };
}

export function runComponentCheck(spec, { mode = null, xMin = null, xMax = null } = {}) {
  if (!spec || !isComponentCheckable(spec.type)) {
    throw new Error('Tipo de componente no soportado por el comprobador.');
  }
  const modes = getCheckerModesForType(spec.type);
  const activeMode = (mode && modes.some(m => m.id === mode)) ? mode : (modes[0]?.id || 'default');
  const audit = auditComponentSpec(spec);
  const xRange = (Number.isFinite(xMin) && Number.isFinite(xMax) && xMax > xMin)
    ? { xMin, xMax }
    : null;

  let out;
  if (DIODE_TYPES.has(spec.type)) {
    out = runDiodeCheck(spec, activeMode, xRange);
  } else if (spec.type === 'NPN' || spec.type === 'PNP') {
    out = runBjtCheck(spec, activeMode, xRange);
  } else if (spec.type === 'NMOS' || spec.type === 'PMOS') {
    out = runMosfetCheck(spec, activeMode, xRange);
  } else if (spec.type === 'C' || spec.type === 'CWURTH') {
    out = runCapacitorCheck(spec, xRange);
  } else if (spec.type === 'NTC' || spec.type === 'PTC') {
    out = runThermistorCheck(spec, xRange);
  } else if (spec.type === 'PPTC') {
    out = runPptcCheck(spec, xRange);
  } else if (spec.type === 'VREG') {
    out = runVregCheck(spec, xRange);
  } else if (spec.type === 'XFMR') {
    out = runXfmrCheck(spec);
  } else {
    throw new Error(`Modo no implementado para ${spec.type}`);
  }

  if (out.nonConvergedCount > 0) {
    audit.issues.push({
      level: 'warn',
      msg: `El solver reportó ${out.nonConvergedCount} punto(s) sin convergencia exacta; revisa si hay parámetros extremos.`
    });
    if (audit.status === 'ok') audit.status = 'warn';
  }

  return {
    ...out,
    mode: activeMode,
    modes,
    audit,
    appliedXRange: xRange,
    modelLine: spec.modelLine || ''
  };
}

// ============================================================================
// CÁLCULO DE EJES LINEAL / LOG10 (EXPORTO PARA TESTS Y PLOT)
// ============================================================================

export function computeAxisBounds(curves = [], scaleX = 'linear', scaleY = 'linear', { xMin: customXMin = null, xMax: customXMax = null } = {}) {
  const hasCustomX = Number.isFinite(customXMin) && Number.isFinite(customXMax) && customXMax > customXMin;
  const xSpanTol = hasCustomX ? (customXMax - customXMin) * 1e-6 : 0;

  const validX = [];
  const validY = [];
  let droppedLogPts = 0;
  let totalPts = 0;

  for (const c of curves) {
    for (const pt of (c.pts || [])) {
      totalPts++;
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      if (hasCustomX && (pt.x < customXMin - xSpanTol || pt.x > customXMax + xSpanTol)) continue;
      if (scaleX === 'log' && pt.x <= 0) { droppedLogPts++; continue; }
      if (scaleY === 'log' && pt.y <= 0) { droppedLogPts++; continue; }
      validX.push(pt.x);
      validY.push(pt.y);
    }
  }

  // Incluir valores interpolados en los bordes del rango manual X para que el eje Y se ajuste con precisión
  if (hasCustomX) {
    for (const edgeX of [customXMin, customXMax]) {
      if (scaleX === 'log' && edgeX <= 0) continue;
      const edgeSamples = sampleCurvesAtX(curves, edgeX, scaleY);
      for (const s of edgeSamples) {
        if (scaleY === 'log' && s.y <= 0) continue;
        validX.push(edgeX);
        validY.push(s.y);
      }
    }
  }

  if (validX.length === 0 || validY.length === 0) {
    return {
      ok: false,
      droppedLogPts,
      totalPts,
      xMin: hasCustomX ? customXMin : 0,
      xMax: hasCustomX ? customXMax : 1,
      yMin: 0,
      yMax: 1
    };
  }

  let xMin = hasCustomX ? customXMin : Math.min(...validX);
  let xMax = hasCustomX ? customXMax : Math.max(...validX);
  let yMin = Math.min(...validY);
  let yMax = Math.max(...validY);

  if (scaleX === 'log') {
    if (hasCustomX) {
      if (xMin <= 0) {
        const minPos = Math.min(...validX);
        xMin = minPos > 0 ? minPos : xMax / 100;
      }
      if (xMax <= xMin) xMax = xMin * 10;
    } else {
      let lx0 = Math.floor(Math.log10(xMin));
      let lx1 = Math.ceil(Math.log10(xMax));
      if (lx1 <= lx0) lx1 = lx0 + 1;
      xMin = Math.pow(10, lx0);
      xMax = Math.pow(10, lx1);
    }
  } else {
    if (Math.abs(xMax - xMin) < 1e-18) {
      xMin -= 0.5;
      xMax += 0.5;
    }
  }

  if (scaleY === 'log') {
    // Recortar piso dinámico absurdo (p.ej. 1e-18 A cuando el pico es 1 A) a un máximo de 8 décadas por debajo del máximo
    const maxLog = Math.log10(yMax);
    const minClamped = Math.max(yMin, Math.pow(10, maxLog - 8));
    let ly0 = Math.floor(Math.log10(minClamped));
    let ly1 = Math.ceil(maxLog);
    if (ly1 <= ly0) ly1 = ly0 + 1;
    yMin = Math.pow(10, ly0);
    yMax = Math.pow(10, ly1);
  } else {
    if (Math.abs(yMax - yMin) < 1e-18) {
      const pad = Math.max(1e-6, Math.abs(yMax) * 0.1 || 1);
      yMin -= pad;
      yMax += pad;
    } else {
      const pad = (yMax - yMin) * 0.06;
      yMin = (yMin >= 0 && yMin - pad < 0) ? 0 : yMin - pad;
      yMax += pad;
    }
  }

  return { ok: true, droppedLogPts, totalPts, xMin, xMax, yMin, yMax };
}

// ============================================================================
// RENDERIZADO DEL GRÁFICO INTERACTIVO (CANVAS HiDPI + LINEAL / LOG10 + CURSOR)
// ============================================================================

function computeLinearTicks(min, max, targetCount = 6) {
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return [min];
  const rawStep = span / Math.max(2, targetCount);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let step;
  if (norm <= 1.2) step = 1 * mag;
  else if (norm <= 2.2) step = 2 * mag;
  else if (norm <= 2.8) step = 2.5 * mag;
  else if (norm <= 5.5) step = 5 * mag;
  else step = 10 * mag;

  const first = Math.ceil((min - 1e-12 * span) / step) * step;
  const ticks = [];
  for (let v = first; v <= max + 1e-12 * span && ticks.length < 30; v += step) {
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return ticks;
}

function formatAxisTick(val, unit, isLog) {
  if (!Number.isFinite(val)) return '';
  if (unit === '°C') return `${val.toFixed(0)}°C`;
  if (unit === 'ms' || unit === 'µs') return `${Number(val.toPrecision(3))} ${unit}`;
  if (isLog) {
    return formatSI(val, unit, 0).replace(/\.0+(?=[a-zA-ZµΩ]| |$)/, '');
  }
  const abs = Math.abs(val);
  if (abs === 0) return `0${unit ? ' ' + unit : ''}`;
  const dec = abs >= 100 ? 0 : (abs >= 10 ? 1 : 2);
  return formatSI(val, unit, dec);
}

function drawCheckerPlot(canvas, result, scaleX, scaleY, { hoverPx = null, pinnedX = null, customRange = null } = {}) {
  if (!canvas || !result) return null;
  const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(320, Math.round(rect.width || 620));
  const cssH = Math.max(220, Math.round(rect.height || 310));
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);

  // Fondo
  ctx.fillStyle = '#070a10';
  ctx.fillRect(0, 0, cssW, cssH);

  const pad = { l: 64, r: 18, t: 22, b: 40 };
  const pw = cssW - pad.l - pad.r;
  const ph = cssH - pad.t - pad.b;

  const rangeOpt = customRange || result.appliedXRange || {};
  const bounds = computeAxisBounds(result.curves, scaleX, scaleY, rangeOpt);
  if (!bounds.ok) {
    ctx.fillStyle = '#f59e0b';
    ctx.font = '12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Sin valores positivos válidos para el rango / escala Log10 seleccionada.', cssW / 2, cssH / 2);
    ctx.restore();
    return { bounds, plotRect: { l: pad.l, t: pad.t, w: pw, h: ph }, pxToX: null, xToPx: null };
  }

  const { xMin, xMax, yMin, yMax } = bounds;
  const lxMin = scaleX === 'log' ? Math.log10(xMin) : xMin;
  const lxMax = scaleX === 'log' ? Math.log10(xMax) : xMax;
  const lyMin = scaleY === 'log' ? Math.log10(yMin) : yMin;
  const lyMax = scaleY === 'log' ? Math.log10(yMax) : yMax;

  const xToPx = (x) => {
    const u = scaleX === 'log' ? Math.log10(x) : x;
    return pad.l + ((u - lxMin) / (lxMax - lxMin)) * pw;
  };
  const yToPx = (y) => {
    const u = scaleY === 'log' ? Math.log10(y) : y;
    return pad.t + ph - ((u - lyMin) / (lyMax - lyMin)) * ph;
  };
  const pxToX = (px) => {
    const frac = Math.max(0, Math.min(1, (px - pad.l) / pw));
    const u = lxMin + frac * (lxMax - lxMin);
    return scaleX === 'log' ? Math.pow(10, u) : u;
  };

  // Rejilla X
  ctx.font = '10px "JetBrains Mono", monospace';
  if (scaleX === 'log') {
    const d0 = Math.floor(lxMin);
    const d1 = Math.ceil(lxMax);
    const narrowLog = (lxMax - lxMin) < 2.2;
    let lastLabelPx = -1e9;
    for (let d = d0; d <= d1; d++) {
      const base = Math.pow(10, d);
      const mults = [1, 2, 3, 4, 5, 6, 7, 8, 9];
      for (const m of mults) {
        const xv = m * base;
        if (xv < xMin * 0.999 || xv > xMax * 1.001) continue;
        const px = xToPx(xv);
        const isMajor = m === 1;
        ctx.strokeStyle = isMajor ? 'rgba(148, 163, 184, 0.24)' : 'rgba(148, 163, 184, 0.09)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, pad.t + ph); ctx.stroke();

        const wantLabel = isMajor || (narrowLog && (m === 2 || m === 3 || m === 5));
        if (wantLabel && px - lastLabelPx > 46) {
          ctx.fillStyle = '#94a3b8';
          ctx.textAlign = 'center';
          ctx.fillText(formatAxisTick(xv, result.xUnit, true), px, pad.t + ph + 14);
          lastLabelPx = px;
        }
      }
    }
  } else {
    const ticks = computeLinearTicks(xMin, xMax, 6);
    for (const v of ticks) {
      const px = xToPx(v);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px, pad.t); ctx.lineTo(px, pad.t + ph); ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText(formatAxisTick(v, result.xUnit, false), px, pad.t + ph + 14);
    }
  }

  // Rejilla Y
  if (scaleY === 'log') {
    const d0 = Math.round(lyMin);
    const d1 = Math.round(lyMax);
    const decStep = (d1 - d0) > 6 ? 2 : 1;
    for (let d = d0; d <= d1; d++) {
      const yMajor = Math.pow(10, d);
      const py = yToPx(yMajor);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(pad.l + pw, py); ctx.stroke();

      if ((d - d0) % decStep === 0 || d === d1) {
        ctx.fillStyle = '#94a3b8';
        ctx.textAlign = 'right';
        ctx.fillText(formatAxisTick(yMajor, result.yUnit, true), pad.l - 6, py + 3);
      }

      if (d < d1) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
        for (let m = 2; m <= 9; m++) {
          const pm = yToPx(m * yMajor);
          ctx.beginPath(); ctx.moveTo(pad.l, pm); ctx.lineTo(pad.l + pw, pm); ctx.stroke();
        }
      }
    }
  } else {
    const ticks = computeLinearTicks(yMin, yMax, 5);
    for (const v of ticks) {
      const py = yToPx(v);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, py); ctx.lineTo(pad.l + pw, py); ctx.stroke();
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      ctx.fillText(formatAxisTick(v, result.yUnit, false), pad.l - 6, py + 3);
    }
  }

  // Marco del área de gráfica
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.strokeRect(pad.l, pad.t, pw, ph);

  // Etiquetas de ejes (con badge Lin / Log)
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 10.5px Inter, sans-serif';
  ctx.textAlign = 'center';
  const xTag = scaleX === 'log' ? 'Log10' : 'Lin';
  ctx.fillText(`${result.xLabel} (${result.xUnit}) [${xTag}]`, pad.l + pw / 2, cssH - 7);

  ctx.save();
  ctx.translate(13, pad.t + ph / 2);
  ctx.rotate(-Math.PI / 2);
  const yTag = scaleY === 'log' ? 'Log10' : 'Lin';
  ctx.fillText(`${result.yLabel} (${result.yUnit}) [${yTag}]`, 0, 0);
  ctx.restore();

  // Clip estricto dentro del rectángulo del gráfico
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad.l, pad.t, pw, ph);
  ctx.clip();

  // Guías de referencia (SRF, BV, IH, IT, Vout...)
  for (const g of (result.guides || [])) {
    if (g.axis === 'x') {
      if (scaleX === 'log' && g.val <= 0) continue;
      const gx = xToPx(g.val);
      if (gx < pad.l || gx > pad.l + pw) continue;
      ctx.save();
      ctx.strokeStyle = g.color || '#f59e0b';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(gx, pad.t); ctx.lineTo(gx, pad.t + ph); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = 'bold 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = g.color || '#f59e0b';
      ctx.textAlign = gx > pad.l + pw - 80 ? 'right' : 'left';
      ctx.fillText(g.label, gx + (gx > pad.l + pw - 80 ? -4 : 4), pad.t + 13);
      ctx.restore();
    } else if (g.axis === 'y') {
      if (scaleY === 'log' && g.val <= 0) continue;
      const gy = yToPx(g.val);
      if (gy < pad.t || gy > pad.t + ph) continue;
      ctx.save();
      ctx.strokeStyle = g.color || '#10b981';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + pw, gy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = 'bold 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = g.color || '#10b981';
      ctx.textAlign = 'right';
      ctx.fillText(g.label, pad.l + pw - 6, gy - 4);
      ctx.restore();
    }
  }

  // Curvas simuladas
  for (const c of (result.curves || [])) {
    ctx.save();
    ctx.strokeStyle = c.color || '#00e5ff';
    ctx.lineWidth = c.dash?.length ? 1.4 : 2.0;
    if (c.dash?.length) ctx.setLineDash(c.dash);
    ctx.beginPath();
    let penDown = false;
    for (const pt of (c.pts || [])) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) { penDown = false; continue; }
      if (scaleX === 'log' && pt.x <= 0) { penDown = false; continue; }
      if (scaleY === 'log' && pt.y <= 0) { penDown = false; continue; }
      const px = xToPx(pt.x);
      const py = yToPx(pt.y);
      if (!penDown) { ctx.moveTo(px, py); penDown = true; }
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  // Cursor interactivo (hover en vivo o cursor fijado en pinnedX)
  let activeCursorPx = null;
  let activeXVal = null;
  let isPinnedCursor = false;
  if (hoverPx !== null && hoverPx >= pad.l && hoverPx <= pad.l + pw) {
    activeCursorPx = hoverPx;
    activeXVal = pxToX(hoverPx);
  } else if (Number.isFinite(pinnedX) && !(scaleX === 'log' && pinnedX <= 0)) {
    const pxPin = xToPx(pinnedX);
    if (pxPin >= pad.l - 1 && pxPin <= pad.l + pw + 1) {
      activeCursorPx = Math.max(pad.l, Math.min(pad.l + pw, pxPin));
      activeXVal = pinnedX;
      isPinnedCursor = true;
    }
  }

  if (activeCursorPx !== null && Number.isFinite(activeXVal)) {
    const xVal = activeXVal;
    ctx.save();
    ctx.strokeStyle = isPinnedCursor ? 'rgba(245, 158, 11, 0.85)' : 'rgba(226, 232, 240, 0.45)';
    ctx.setLineDash(isPinnedCursor ? [4, 2] : [3, 3]);
    ctx.lineWidth = isPinnedCursor ? 1.4 : 1;
    ctx.beginPath(); ctx.moveTo(activeCursorPx, pad.t); ctx.lineTo(activeCursorPx, pad.t + ph); ctx.stroke();
    ctx.setLineDash([]);

    const readings = sampleCurvesAtX(result.curves, xVal, scaleY);
    for (const r of readings) {
      if (!(scaleY === 'log' && r.y <= 0)) {
        const py = yToPx(r.y);
        ctx.fillStyle = r.color;
        ctx.beginPath(); ctx.arc(activeCursorPx, py, isPinnedCursor ? 4.2 : 3.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = isPinnedCursor ? '#fef3c7' : '#070a10';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
    }

    // Tooltip flotante
    if (readings.length > 0) {
      const xText = result.xUnit === '°C'
        ? `${xVal.toFixed(1)} °C`
        : (result.xUnit === 'ms' || result.xUnit === 'µs' ? `${xVal.toFixed(3)} ${result.xUnit}` : formatSI(xVal, result.xUnit, 3));
      const headerPrefix = isPinnedCursor ? '📌 ' : '';
      const lines = [
        { txt: `${headerPrefix}${result.xLabel}: ${xText}`, color: isPinnedCursor ? '#fde68a' : '#f8fafc', bold: true },
        ...readings.map(r => ({
          txt: `${r.label}: ${formatSI(r.y, result.yUnit, 3)}`,
          color: r.color,
          bold: false
        }))
      ];
      ctx.font = '10px "JetBrains Mono", monospace';
      const maxW = Math.max(...lines.map(l => ctx.measureText(l.txt).width)) + 16;
      const boxH = lines.length * 14 + 10;
      let bx = activeCursorPx + 10;
      if (bx + maxW > pad.l + pw - 4) bx = activeCursorPx - maxW - 10;
      bx = Math.max(pad.l + 4, bx);
      const by = pad.t + 8;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
      ctx.strokeStyle = isPinnedCursor ? 'rgba(245, 158, 11, 0.65)' : 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, maxW, boxH, 6);
      ctx.fill();
      ctx.stroke();

      lines.forEach((l, idx) => {
        ctx.font = l.bold ? 'bold 10px "JetBrains Mono", monospace' : '10px "JetBrains Mono", monospace';
        ctx.fillStyle = l.color;
        ctx.textAlign = 'left';
        ctx.fillText(l.txt, bx + 8, by + 15 + idx * 14);
      });
    }
    ctx.restore();
  }

  ctx.restore(); // fin clip

  // Leyenda compacta arriba derecha (fuera del cursor)
  if ((result.curves || []).length > 0) {
    ctx.font = '10px Inter, sans-serif';
    let lx = pad.l + 6;
    const ly = 12;
    for (const c of result.curves) {
      const labelW = ctx.measureText(c.label).width;
      if (lx + 18 + labelW > cssW - 10) break;
      ctx.save();
      ctx.strokeStyle = c.color || '#00e5ff';
      ctx.lineWidth = 2;
      if (c.dash?.length) ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + 12, ly); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#cbd5e1';
      ctx.textAlign = 'left';
      ctx.fillText(c.label, lx + 16, ly + 3.5);
      lx += 24 + labelW;
    }
  }

  ctx.restore();
  return { bounds, plotRect: { l: pad.l, t: pad.t, w: pw, h: ph }, pxToX, xToPx };
}

// ============================================================================
// CONTROLADOR DE MODAL UI
// ============================================================================

export function initComponentChecker({ onNotify = () => {} } = {}) {
  const modal = document.getElementById('componentCheckerModal');
  if (!modal) {
    return {
      openForComponent: () => {},
      openForModel: () => {},
      openForSubckt: () => {},
      close: () => {}
    };
  }

  const titleEl = document.getElementById('ccTitle');
  const subtitleEl = document.getElementById('ccSubtitle');
  const statusBadgeEl = document.getElementById('ccStatusBadge');
  const modeTabsEl = document.getElementById('ccModeTabs');
  const scaleXSel = document.getElementById('ccScaleX');
  const scaleYSel = document.getElementById('ccScaleY');
  const rangeXMinInp = document.getElementById('ccRangeXMin');
  const rangeXMaxInp = document.getElementById('ccRangeXMax');
  const rangeXUnitEl = document.getElementById('ccRangeXUnit');
  const btnApplyRange = document.getElementById('btnCcApplyRange');
  const btnResetRange = document.getElementById('btnCcResetRange');
  const goToXInp = document.getElementById('ccGoToX');
  const btnGoToX = document.getElementById('btnCcGoToX');
  const btnClearCursor = document.getElementById('btnCcClearCursor');
  const scaleHintEl = document.getElementById('ccScaleHint');
  const canvas = document.getElementById('ccCanvas');
  const metricsEl = document.getElementById('ccMetrics');
  const warningsEl = document.getElementById('ccWarnings');
  const modelLineEl = document.getElementById('ccModelLine');
  const btnCopyModel = document.getElementById('btnCcCopyModel');
  const btnClose = document.getElementById('btnCloseComponentChecker');
  const btnDone = document.getElementById('btnDoneComponentChecker');

  const st = {
    spec: null,
    mode: null,
    result: null,
    scaleX: 'linear',
    scaleY: 'linear',
    customRange: null,
    pinnedX: null,
    hoverPx: null,
    lastGeom: null
  };

  const escapeHtml = (str) => String(str || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const updateClearCursorBtn = () => {
    if (!btnClearCursor) return;
    if (Number.isFinite(st.pinnedX)) btnClearCursor.classList.remove('hidden');
    else btnClearCursor.classList.add('hidden');
  };

  const redraw = () => {
    if (!st.result) return;
    const geom = drawCheckerPlot(canvas, st.result, st.scaleX, st.scaleY, {
      hoverPx: st.hoverPx,
      pinnedX: st.pinnedX,
      customRange: st.customRange
    });
    st.lastGeom = geom;
    const bounds = geom?.bounds;

    if (rangeXMinInp && rangeXMaxInp && bounds?.ok && !st.customRange) {
      rangeXMinInp.placeholder = formatCheckerXInput(bounds.xMin, st.result.xUnit);
      rangeXMaxInp.placeholder = formatCheckerXInput(bounds.xMax, st.result.xUnit);
    }

    if (scaleHintEl) {
      const notes = [];
      if (bounds && bounds.droppedLogPts > 0) {
        notes.push(`Log10: se omitieron ${bounds.droppedLogPts} punto(s) ≤ 0.`);
      }
      if (Number.isFinite(st.pinnedX) && bounds?.ok) {
        if (st.pinnedX < bounds.xMin || st.pinnedX > bounds.xMax) {
          notes.push(`Cursor X (${formatCheckerXInput(st.pinnedX, st.result.xUnit)} ${st.result.xUnit}) fuera del rango visible actual.`);
        }
      }
      if (notes.length > 0) {
        scaleHintEl.textContent = notes.join(' · ');
        scaleHintEl.classList.remove('hidden');
      } else {
        scaleHintEl.textContent = '';
        scaleHintEl.classList.add('hidden');
      }
    }
  };

  const renderResultUi = () => {
    const res = st.result;
    if (!res) return;
    titleEl.textContent = res.title;
    subtitleEl.textContent = res.subtitle;

    // Semáforo de estado
    const stMap = {
      ok: { txt: '✓ Modelo coherente', cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' },
      warn: { txt: '⚠ Revisar avisos', cls: 'bg-amber-500/15 border-amber-500/40 text-amber-300' },
      error: { txt: '✕ Posible error en modelo', cls: 'bg-red-500/15 border-red-500/40 text-red-300' }
    };
    const badge = stMap[res.audit?.status || 'ok'] || stMap.ok;
    statusBadgeEl.textContent = badge.txt;
    statusBadgeEl.className = `text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${badge.cls}`;

    // Pestañas de modo (ej. Directa / Inversa o Transferencia / Salida)
    modeTabsEl.innerHTML = '';
    if (res.modes.length > 1) {
      res.modes.forEach(m => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const active = m.id === st.mode;
        btn.className = `px-2.5 py-1 rounded-md text-[11px] font-medium transition ${
          active
            ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/50'
            : 'text-slate-300 hover:text-white hover:bg-slate-800 border border-transparent'
        }`;
        btn.textContent = m.label;
        btn.addEventListener('click', () => {
          if (m.id === st.mode) return;
          executeSpec(st.spec, m.id);
        });
        modeTabsEl.appendChild(btn);
      });
    } else if (res.modes.length === 1) {
      const span = document.createElement('span');
      span.className = 'px-2.5 py-1 rounded-md text-[11px] font-medium bg-cyan-500/15 text-cyan-200 border border-cyan-500/30';
      span.textContent = res.modes[0].label;
      modeTabsEl.appendChild(span);
    }

    // Sincronizar selectores de escala X/Y y unidad del rango X
    scaleXSel.value = st.scaleX;
    scaleYSel.value = st.scaleY;
    if (rangeXUnitEl) rangeXUnitEl.textContent = res.xUnit || '';
    if (rangeXMinInp && rangeXMaxInp) {
      if (st.customRange) {
        rangeXMinInp.value = formatCheckerXInput(st.customRange.xMin, res.xUnit);
        rangeXMaxInp.value = formatCheckerXInput(st.customRange.xMax, res.xUnit);
      } else {
        rangeXMinInp.value = '';
        rangeXMaxInp.value = '';
      }
    }
    if (goToXInp) {
      goToXInp.value = Number.isFinite(st.pinnedX) ? formatCheckerXInput(st.pinnedX, res.xUnit) : '';
      goToXInp.placeholder = res.xUnit === 'Hz' ? 'Ej: 100k' : (res.xUnit === '°C' ? 'Ej: 85' : 'Ej: 800m');
    }
    updateClearCursorBtn();

    // Métricas medidas
    metricsEl.innerHTML = '';
    (res.metrics || []).forEach(m => {
      const card = document.createElement('div');
      card.className = 'rounded-lg bg-[#070a10] border border-lab-border px-2.5 py-2';
      card.innerHTML = `
        <div class="text-[10px] text-slate-400 truncate">${escapeHtml(m.label)}</div>
        <div class="text-xs font-mono font-bold text-white mt-0.5 truncate" title="${escapeHtml(m.value)}">${escapeHtml(m.value)}</div>
      `;
      metricsEl.appendChild(card);
    });

    // Avisos de auditoría
    warningsEl.innerHTML = '';
    const issues = res.audit?.issues || [];
    if (issues.length === 0) {
      warningsEl.innerHTML = `
        <div class="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 text-[11px] text-emerald-200">
          ✓ Sin anomalías detectadas en los parámetros ni en la convergencia del solver.
        </div>
      `;
    } else {
      issues.forEach(iss => {
        const cls = iss.level === 'error'
          ? 'bg-red-500/15 border-red-500/40 text-red-200'
          : (iss.level === 'warn'
            ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
            : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-200');
        const icon = iss.level === 'error' ? '✕' : (iss.level === 'warn' ? '⚠' : 'ℹ');
        const div = document.createElement('div');
        div.className = `rounded-lg border px-3 py-1.5 text-[11px] leading-snug ${cls}`;
        div.textContent = `${icon} ${iss.msg}`;
        warningsEl.appendChild(div);
      });
    }

    // Línea .MODEL
    modelLineEl.textContent = res.modelLine || '—';

    requestAnimationFrame(redraw);
  };

  const executeSpec = (spec, forcedMode = null, { preserveView = false, xRange = null } = {}) => {
    try {
      const res = runComponentCheck(spec, {
        mode: forcedMode,
        xMin: xRange ? xRange.xMin : null,
        xMax: xRange ? xRange.xMax : null
      });
      st.spec = spec;
      st.mode = res.mode;
      st.result = res;
      if (!preserveView) {
        st.scaleX = res.defaultScaleX || 'linear';
        st.scaleY = res.defaultScaleY || 'linear';
        st.customRange = null;
        st.pinnedX = null;
      } else {
        st.customRange = xRange;
      }
      st.hoverPx = null;
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      renderResultUi();
    } catch (err) {
      onNotify(`No se pudo comprobar el componente: ${err.message}`, true);
    }
  };

  const applyManualRange = () => {
    if (!st.spec || !st.result) return;
    const rawMin = rangeXMinInp?.value.trim() || '';
    const rawMax = rangeXMaxInp?.value.trim() || '';
    if (!rawMin && !rawMax) {
      executeSpec(st.spec, st.mode, { preserveView: true, xRange: null });
      return;
    }
    const curBounds = st.lastGeom?.bounds;
    const vMin = rawMin ? parseCheckerXInput(rawMin, st.result.xUnit) : (curBounds?.xMin ?? NaN);
    const vMax = rawMax ? parseCheckerXInput(rawMax, st.result.xUnit) : (curBounds?.xMax ?? NaN);
    if (!Number.isFinite(vMin) || !Number.isFinite(vMax) || vMax <= vMin) {
      onNotify('Introduce un rango válido (X máx debe ser mayor que X mín).', true);
      return;
    }
    if (st.scaleX === 'log' && vMin <= 0) {
      onNotify('Con eje X en Log10, X mín debe ser mayor que 0.', true);
      return;
    }
    executeSpec(st.spec, st.mode, { preserveView: true, xRange: { xMin: vMin, xMax: vMax } });
  };

  const applyGoToX = () => {
    if (!st.result) return;
    const raw = goToXInp?.value.trim() || '';
    if (!raw) {
      st.pinnedX = null;
      updateClearCursorBtn();
      redraw();
      return;
    }
    const val = parseCheckerXInput(raw, st.result.xUnit);
    if (!Number.isFinite(val)) {
      onNotify('Valor X no válido (ej: 800m, 0.72, 100k).', true);
      return;
    }
    if (st.scaleX === 'log' && val <= 0) {
      onNotify('En escala X Log10 el valor debe ser mayor que 0.', true);
      return;
    }
    st.pinnedX = val;
    st.hoverPx = null;
    updateClearCursorBtn();
    redraw();
  };

  const close = () => {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    st.hoverPx = null;
  };

  scaleXSel.addEventListener('change', () => {
    st.scaleX = scaleXSel.value === 'log' ? 'log' : 'linear';
    redraw();
  });
  scaleYSel.addEventListener('change', () => {
    st.scaleY = scaleYSel.value === 'log' ? 'log' : 'linear';
    redraw();
  });

  btnApplyRange?.addEventListener('click', applyManualRange);
  btnResetRange?.addEventListener('click', () => {
    if (!st.spec) return;
    executeSpec(st.spec, st.mode, { preserveView: true, xRange: null });
  });
  [rangeXMinInp, rangeXMaxInp].forEach(inp => {
    inp?.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyManualRange();
      }
    });
  });

  btnGoToX?.addEventListener('click', applyGoToX);
  goToXInp?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyGoToX();
    }
  });
  btnClearCursor?.addEventListener('click', () => {
    st.pinnedX = null;
    if (goToXInp) goToXInp.value = '';
    updateClearCursorBtn();
    redraw();
  });

  canvas.addEventListener('mousemove', e => {
    const rect = canvas.getBoundingClientRect();
    st.hoverPx = e.clientX - rect.left;
    redraw();
  });
  canvas.addEventListener('mouseleave', () => {
    st.hoverPx = null;
    redraw();
  });
  canvas.addEventListener('click', e => {
    if (!st.result || !st.lastGeom?.pxToX) return;
    const rect = canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const pr = st.lastGeom.plotRect;
    if (cx < pr.l || cx > pr.l + pr.w) return;
    const xVal = st.lastGeom.pxToX(cx);
    if (!Number.isFinite(xVal)) return;
    st.pinnedX = xVal;
    if (goToXInp) goToXInp.value = formatCheckerXInput(xVal, st.result.xUnit);
    updateClearCursorBtn();
    redraw();
  });

  btnCopyModel?.addEventListener('click', () => {
    const txt = st.result?.modelLine || '';
    if (!txt) return;
    navigator.clipboard?.writeText(txt).then(
      () => onNotify('Definición del modelo copiada al portapapeles'),
      () => onNotify('No se pudo copiar al portapapeles', true)
    );
  });

  btnClose?.addEventListener('click', close);
  btnDone?.addEventListener('click', close);
  modal.addEventListener('click', e => {
    if (e.target === modal) close();
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) close();
  });
  window.addEventListener('resize', () => {
    if (!modal.classList.contains('hidden')) redraw();
  });

  return {
    openForComponent: (comp) => {
      const spec = specFromSchematicComponent(comp, APP.spiceModels, APP.spiceSubckts);
      if (!spec) {
        onNotify('Este tipo de componente no dispone de trazador de curvas.', true);
        return;
      }
      executeSpec(spec);
    },
    openForModel: (modObj) => {
      const spec = specFromLibraryModel(modObj);
      if (!spec) {
        onNotify(`El tipo ${modObj?.type || '?'} no dispone de comprobador rápido.`, true);
        return;
      }
      executeSpec(spec);
    },
    openForSubckt: (subObj) => {
      const spec = specFromLibrarySubckt(subObj, APP.spiceModels, APP.spiceSubckts);
      if (!spec) {
        onNotify(`El subcircuito ${subObj?.name || ''} no es un tipo discreto comprobable.`, true);
        return;
      }
      executeSpec(spec);
    },
    close
  };
}
