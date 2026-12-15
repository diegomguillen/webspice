// ============================================================================
// PARSER DE LIBRERÍAS SPICE (.MODEL / .SUBCKT) Y NETLISTS (.CIR)
// ============================================================================

import { parseSpiceValue } from './utils.js';
import { APP } from './state.js';
import { buildThermalPassiveElement } from './components.js';

export function analyzeSubcktPins(sub, globalModels = {}) {
  const EXPECTED_BY_TYPE = {
    NPN: ['C', 'B', 'E'],
    PNP: ['C', 'B', 'E'],
    NMOS: ['D', 'G', 'S'],
    PMOS: ['D', 'G', 'S'],
    D: ['A', 'K'],
    DZ: ['A', 'K'],
    DS: ['A', 'K'],
    TVS: ['A', 'K']
  };
  const expected = EXPECTED_BY_TYPE[sub.compatType] || null;
  const pins = sub.pins || [];
  const nodeRoles = {};

  const normalizeRole = (rawToken) => {
    const t = String(rawToken || '').trim().toUpperCase().replace(/[^A-Z0-9+_-]/g, '');
    if (!t) return null;
    if (['C', 'COL', 'COLLECTOR', 'COLECTOR'].includes(t) || /_C$/.test(t)) return 'C';
    if (['B', 'BASE'].includes(t) || /_B$/.test(t)) return 'B';
    if (['E', 'EMIT', 'EMITTER', 'EMISOR'].includes(t) || /_E$/.test(t)) return 'E';
    if (['D', 'DRAIN', 'DRENADOR'].includes(t) || /_D$/.test(t)) return 'D';
    if (['G', 'GATE', 'PUERTA'].includes(t) || /_G$/.test(t)) return 'G';
    if (['S', 'SRC', 'SOURCE', 'FUENTE'].includes(t) || /_S$/.test(t)) return 'S';
    if (['A', 'ANODE', 'ANODO', '+'].includes(t) || /_A$/.test(t)) return 'A';
    if (['K', 'CAT', 'CATHODE', 'CATODO', '-'].includes(t) || /_K$/.test(t)) return 'K';
    return null;
  };

  const assignRole = (node, role) => {
    if (!node || node === '0' || node.toUpperCase() === 'GND' || !role) return;
    if (!nodeRoles[node]) nodeRoles[node] = role;
  };

  const seriesPairs = [];
  for (const sl of (sub.lines || [])) {
    const toks = sl.trim().split(/\s+/);
    const kind = toks[0]?.[0]?.toUpperCase();
    if (kind === 'Q' && toks.length >= 5) {
      assignRole(toks[1], 'C');
      assignRole(toks[2], 'B');
      assignRole(toks[3], 'E');
    } else if ((kind === 'M' || kind === 'J') && toks.length >= 5) {
      assignRole(toks[1], 'D');
      assignRole(toks[2], 'G');
      assignRole(toks[3], 'S');
    } else if (kind === 'D' && toks.length >= 4) {
      assignRole(toks[1], 'A');
      assignRole(toks[2], 'K');
    } else if ((kind === 'R' || kind === 'L') && toks.length >= 4) {
      seriesPairs.push([toks[1], toks[2]]);
    }
  }

  for (const [n1, n2] of seriesPairs) {
    if (pins.includes(n1) && !nodeRoles[n1] && nodeRoles[n2]) nodeRoles[n1] = nodeRoles[n2];
    if (pins.includes(n2) && !nodeRoles[n2] && nodeRoles[n1]) nodeRoles[n2] = nodeRoles[n1];
  }

  const commentHints = {};
  for (const cLine of (sub.comments || [])) {
    const arrowMatches = cLine.matchAll(/(?:node|pin)?\s*([^\s:=->]+)\s*(?:->|=>|=|:)\s*([^\s,;]+)/gi);
    for (const m of arrowMatches) {
      const r = normalizeRole(m[2]);
      if (r && pins.includes(m[1])) commentHints[m[1]] = r;
    }
  }

  const pinInfo = pins.map((pin, idx) => {
    const role = normalizeRole(pin) || nodeRoles[pin] || commentHints[pin] || null;
    return {
      pin,
      role,
      expected: expected?.[idx] || null
    };
  });

  const pinSummary = pinInfo.map((p, idx) => {
    if (p.role && p.role.toUpperCase() !== p.pin.toUpperCase()) return `${p.pin}→${p.role}`;
    if (p.role) return p.role;
    return expected?.[idx] ? `${p.pin}(${expected[idx]}?)` : p.pin;
  }).join(' · ');

  let pinStatus = 'unknown';
  let pinWarning = null;
  if (expected) {
    const detectedRoles = pinInfo.map(p => p.role);
    const hasMismatch = expected.some((expRole, idx) => detectedRoles[idx] && detectedRoles[idx] !== expRole);
    if (hasMismatch) {
      pinStatus = 'mismatch';
      pinWarning = `Orden detectado [${detectedRoles.map((r, i) => r || pins[i]).join(', ')}] ≠ esperado [${expected.join(', ')}]`;
    } else if (pins.length > expected.length) {
      pinStatus = 'mismatch';
      const extra = pins.slice(expected.length).join(', ');
      pinWarning = `El .SUBCKT tiene ${pins.length} pines (el símbolo usa ${expected.length}: ${expected.join(', ')}); pin extra (${extra}) irá a GND`;
    } else if (pins.length < expected.length) {
      pinStatus = 'mismatch';
      pinWarning = `El .SUBCKT tiene solo ${pins.length} pin(es); el símbolo espera ${expected.length} (${expected.join(', ')})`;
    } else if (detectedRoles.every(Boolean)) {
      pinStatus = 'ok';
    }
  }

  return { pinInfo, expectedOrder: expected, pinSummary, pinStatus, pinWarning };
}

export function parseSpiceLibraryText(text) {
  const models = {};
  const subckts = {};
  if (!text) return { models, subckts };

  const rawLines = text.split(/\r?\n/);
  const joinedLines = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';')) continue;
    if (trimmed.startsWith('*')) {
      if (/^\*\s*@others\b/i.test(trimmed)) joinedLines.push('__OTHERS_MARKER__');
      else joinedLines.push(`__COMMENT__${trimmed}`);
      continue;
    }
    const noComment = trimmed.split(/[;$]/)[0].trim();
    if (!noComment) continue;
    if (noComment.startsWith('+') && joinedLines.length > 0) {
      for (let ji = joinedLines.length - 1; ji >= 0; ji--) {
        if (!joinedLines[ji].startsWith('__COMMENT__') && joinedLines[ji] !== '__OTHERS_MARKER__') {
          joinedLines[ji] += ' ' + noComment.slice(1).trim();
          break;
        }
      }
    } else {
      joinedLines.push(noComment);
    }
  }

  const parseModelLine = (line) => {
    let m = line.match(/^\.MODEL\s+([^\s(]+)\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)/i);
    if (!m) m = line.match(/^\.MODEL\s+([^\s(]+)\s+([A-Za-z0-9_]+)\s+(.*)$/i);
    if (!m) return null;
    const name = m[1].trim();
    const type = m[2].trim().toUpperCase();
    const body = m[3].trim().replace(/\s*=\s*/g, '=');
    const params = {};
    for (const pair of body.split(/[\s,]+/)) {
      const eq = pair.indexOf('=');
      if (eq > 0) params[pair.slice(0, eq).trim().toUpperCase()] = pair.slice(eq + 1).trim();
    }
    return { name, type, params, raw: line };
  };

  let currentSub = null;
  let nextIsOthers = false;
  let recentComments = [];
  for (const line of joinedLines) {
    if (line === '__OTHERS_MARKER__') {
      nextIsOthers = true;
      continue;
    }
    if (line.startsWith('__COMMENT__')) {
      const cText = line.slice('__COMMENT__'.length);
      if (currentSub) currentSub.comments.push(cText);
      else recentComments.push(cText);
      if (recentComments.length > 30) recentComments.shift();
      continue;
    }
    const subStart = line.match(/^\.SUBCKT\s+([^\s]+)\s+(.+)$/i);
    if (subStart) {
      currentSub = {
        name: subStart[1].trim(),
        pins: subStart[2].trim().split(/\s+/),
        lines: [],
        models: {},
        comments: [...recentComments],
        rawLines: nextIsOthers ? ['* @others', line] : [line],
        isOthers: nextIsOthers
      };
      nextIsOthers = false;
      recentComments = [];
      continue;
    }
    if (currentSub) {
      currentSub.rawLines.push(line);
      if (/^\.ENDS\b/i.test(line)) {
        let compatType = null;
        for (const sl of currentSub.lines) {
          const kind = sl[0].toUpperCase();
          if (kind === 'Q') {
            const toks = sl.split(/\s+/);
            const mObj = currentSub.models[toks[4]] || models[toks[4]];
            compatType = mObj?.type === 'PNP' ? 'PNP' : 'NPN';
            break;
          } else if (kind === 'M') {
            const toks = sl.split(/\s+/);
            const mObj = currentSub.models[toks[5]] || models[toks[5]];
            compatType = mObj?.type === 'PMOS' ? 'PMOS' : 'NMOS';
            break;
          } else if (kind === 'D') {
            compatType = 'D';
            break;
          }
        }
        currentSub.compatType = compatType;
        Object.assign(currentSub, analyzeSubcktPins(currentSub, models));
        currentSub.raw = currentSub.rawLines.join('\n');
        subckts[currentSub.name] = currentSub;
        currentSub = null;
        continue;
      }
      if (/^\.MODEL\b/i.test(line)) {
        const mod = parseModelLine(line);
        if (mod) currentSub.models[mod.name] = mod;
      } else {
        currentSub.lines.push(line);
      }
      continue;
    }

    if (/^\.MODEL\b/i.test(line)) {
      const mod = parseModelLine(line);
      if (mod) models[mod.name] = mod;
      recentComments = [];
    }
  }
  return { models, subckts };
}

export function applyModelToComponent(comp, modelName) {
  const sub = APP.spiceSubckts[modelName];
  if (sub) {
    comp.props.model = modelName;
    comp.props.isSubckt = true;
    const innerMod = Object.values(sub.models)[0];
    if (innerMod) {
      const p = innerMod.params;
      if (comp.type === 'NPN' || comp.type === 'PNP') {
        if (p.BF) comp.props.bf = p.BF;
        if (p.IS) comp.props.is = p.IS;
        if (p.VAF) comp.props.vaf = p.VAF;
      } else if (comp.type === 'NMOS' || comp.type === 'PMOS') {
        if (p.VTO) comp.props.vto = p.VTO;
        if (p.KP) comp.props.kp = p.KP;
        if (p.LAMBDA) comp.props.lambda = p.LAMBDA;
      } else if (['D', 'DZ', 'DS', 'TVS'].includes(comp.type)) {
        if (p.IS) comp.props.is = p.IS;
        if (p.N) comp.props.n = p.N;
        if (p.BV) comp.props.bv = p.BV;
        if (p.RS) comp.props.rs = p.RS;
      }
    }
    return;
  }
  comp.props.isSubckt = false;
  const mod = APP.spiceModels[modelName];
  comp.props.model = modelName;
  if (!mod) return;
  const p = mod.params;
  if (['D', 'DZ', 'DS', 'TVS'].includes(comp.type)) {
    if (p.IS) comp.props.is = p.IS;
    if (p.N) comp.props.n = p.N;
    if (p.BV) comp.props.bv = p.BV;
    if (p.IBV) comp.props.ibv = p.IBV;
    if (p.RS) comp.props.rs = p.RS;
    if (p.DIR) comp.props.dir = p.DIR;
  } else if (comp.type === 'NPN' || comp.type === 'PNP') {
    if (p.BF) comp.props.bf = p.BF;
    if (p.IS) comp.props.is = p.IS;
    if (p.VAF) comp.props.vaf = p.VAF;
  } else if (comp.type === 'NMOS' || comp.type === 'PMOS') {
    if (p.VTO) comp.props.vto = p.VTO;
    if (p.KP) comp.props.kp = p.KP;
    if (p.LAMBDA) comp.props.lambda = p.LAMBDA;
    if (p.W) comp.props.w = p.W;
    if (p.L) comp.props.l = p.L;
  } else if (comp.type === 'C') {
    if (p.C) comp.props.value = p.C;
    if (p.ESR !== undefined) comp.props.esr = p.ESR;
  } else if (comp.type === 'L') {
    if (p.L) comp.props.value = p.L;
    if (p.ESR) comp.props.esr = p.ESR;
    if (p.ISAT) comp.props.isat = p.ISAT;
  } else if (comp.type === 'XFMR') {
    if (p.LP) comp.props.lp = p.LP;
    if (p.LS) comp.props.ls = p.LS;
    if (p.K) comp.props.k = p.K;
    if (p.RP) comp.props.rp = p.RP;
    if (p.RS) comp.props.rs = p.RS;
  } else if (comp.type === 'OPAMP') {
    if (p.GAIN) comp.props.gain = p.GAIN;
    if (p.VSAT) comp.props.vSat = p.VSAT;
  } else if (comp.type === 'OPAMP5') {
    if (p.GAIN !== undefined) comp.props.gain = p.GAIN;
    if (p.GBW !== undefined) comp.props.gbw = p.GBW;
    if (p.SR !== undefined) comp.props.sr = p.SR;
    if (p.VOS !== undefined) comp.props.vos = p.VOS;
    if (p.IBIAS !== undefined) comp.props.ibias = p.IBIAS;
    if (p.VOHDROP !== undefined) comp.props.vohDrop = p.VOHDROP;
    if (p.VOLDROP !== undefined) comp.props.volDrop = p.VOLDROP;
    if (p.VCMMAXDROP !== undefined) comp.props.vcmMaxDrop = p.VCMMAXDROP;
    if (p.VCMMINDROP !== undefined) comp.props.vcmMinDrop = p.VCMMINDROP;
    if (p.ROUT !== undefined) comp.props.rout = p.ROUT;
  } else if (comp.type === 'VREG') {
    if (p.VOUT !== undefined) comp.props.vOut = p.VOUT;
    if (p.VDROP !== undefined) comp.props.vDrop = p.VDROP;
    if (p.ROUT !== undefined) comp.props.rOut = p.ROUT;
    if (p.IQ !== undefined) comp.props.iq = p.IQ;
    if (p.PSRR !== undefined) comp.props.psrrDb = p.PSRR;
    if (p.FPSRR !== undefined) comp.props.fPsrr = p.FPSRR;
    if (p.IPEAK !== undefined) comp.props.iPeak = p.IPEAK;
    if (p.ISC !== undefined) comp.props.iSc = p.ISC;
    if (p.TCVO !== undefined) comp.props.tcVo = p.TCVO;
    if (p.TJMAX !== undefined) comp.props.tjMax = p.TJMAX;
    if (p.TSHUTDOWN !== undefined) {
      const flag = String(p.TSHUTDOWN).trim().toLowerCase();
      comp.props.thermalShutdown = !['0', 'off', 'false', 'no'].includes(flag);
    }
  } else if (comp.type === 'NTC') {
    if (p.R25 !== undefined) comp.props.r25 = p.R25;
    if (p.BETA !== undefined) comp.props.beta = p.BETA;
  } else if (comp.type === 'PTC') {
    if (p.R25 !== undefined) comp.props.r25 = p.R25;
    if (p.TS !== undefined) comp.props.ts = p.TS;
    if (p.KS !== undefined) comp.props.ks = p.KS;
    if (p.RMAX !== undefined) comp.props.rMax = p.RMAX;
  } else if (comp.type === 'PPTC') {
    if (p.IH !== undefined) comp.props.ih = p.IH;
    if (p.IT !== undefined) comp.props.it = p.IT;
    if (p.VMAX !== undefined) comp.props.vMax = p.VMAX;
    if (p.PD !== undefined) comp.props.pd = p.PD;
    if (p.RMIN !== undefined) comp.props.rMin = p.RMIN;
    if (p.R1MAX !== undefined) comp.props.r1Max = p.R1MAX;
    if (p.RMODE !== undefined) comp.props.rMode = p.RMODE.toUpperCase();
    if (p.ITEST !== undefined) comp.props.iTest = p.ITEST;
    if (p.TTRIPTEST !== undefined) comp.props.tTripTest = p.TTRIPTEST;
    if (p.PEXP !== undefined) comp.props.pExp = p.PEXP;
    if (p.TTRIP !== undefined) comp.props.tTrip = p.TTRIP;
    if (p.DERATE85 !== undefined) comp.props.derate85 = p.DERATE85;
  }
  if (p.RTHJA !== undefined) {
    comp.props.rthJa = p.RTHJA;
    comp.props.pkg = 'CUSTOM';
  }
  if (p.TAUTH !== undefined) {
    comp.props.tauTh = p.TAUTH;
  }
}

export function parseNetlistTextToCircuit(text, extraModels = {}, extraSubckts = {}, paramOverrides = {}) {
  const { models, subckts } = parseSpiceLibraryText(text);
  const allModels = { ...APP.spiceModels, ...extraModels, ...models };
  const allSubckts = { ...APP.spiceSubckts, ...extraSubckts, ...subckts };

  const rawLines = text.split(/\r?\n/);
  const lines = [];
  let inSubckt = false;
  for (const raw of rawLines) {
    const t = raw.trim();
    if (!t || t.startsWith('*') || t.startsWith(';')) continue;
    if (/^\.SUBCKT\b/i.test(t)) { inSubckt = true; continue; }
    if (/^\.ENDS\b/i.test(t)) { inSubckt = false; continue; }
    if (inSubckt) continue;
    const noComment = t.split(/[;$]/)[0].trim();
    if (!noComment) continue;
    if (noComment.startsWith('+') && lines.length > 0) {
      lines[lines.length - 1] += ' ' + noComment.slice(1).trim();
    } else {
      lines.push(noComment);
    }
  }

  const nodeNamesSet = new Set();
  const parsedItems = [];
  const icMap = {};
  const paramMap = {};
  let simDirective = null;
  let stepParam = null;
  let tempList = null;

  const regNode = n => {
    const up = String(n);
    if (up !== '0' && up.toUpperCase() !== 'GND') nodeNamesSet.add(up);
  };

  const substituteParams = str => str.replace(/\{\s*([^}]+)\s*\}/g, (m, inner) => {
    const key = inner.trim().toLowerCase();
    if (paramOverrides[key] !== undefined) return paramOverrides[key];
    if (paramMap[key] !== undefined) return paramMap[key];
    return m;
  });

  for (const rawLine of lines) {
    const line = substituteParams(rawLine);
    const upper = line.toUpperCase();
    if (upper.startsWith('.MODEL') || upper.startsWith('.END') || upper.startsWith('.OPTIONS')) continue;
    if (upper.startsWith('.PARAM')) {
      const matches = line.slice(6).matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([^\s]+)/g);
      for (const m of matches) paramMap[m[1].toLowerCase()] = m[2];
      continue;
    }
    if (upper.startsWith('.STEP')) {
      const m = line.match(/\.STEP\s+PARAM\s+([^\s]+)\s+LIST\s+(.+)/i);
      if (m) {
        stepParam = { name: m[1].trim(), values: m[2].trim().split(/\s+/) };
      }
      continue;
    }
    if (upper.startsWith('.TEMP')) {
      tempList = line.slice(5).trim().split(/\s+/).map(v => parseSpiceValue(v)).filter(v => !isNaN(v));
      continue;
    }
    if (upper.startsWith('.IC')) {
      const matches = line.matchAll(/V\s*\(\s*([^\s)]+)\s*\)\s*=\s*([^\s]+)/gi);
      for (const m of matches) {
        icMap[m[1].trim()] = parseSpiceValue(m[2].trim());
        regNode(m[1].trim());
      }
      continue;
    }
    if (upper.startsWith('.TRAN')) {
      const parts = line.split(/\s+/);
      simDirective = { type: 'TRAN', step: parts[1] || '10u', stop: parts[2] || '5m', uic: /\bUIC\b/i.test(line) };
      continue;
    }
    if (upper.startsWith('.AC')) {
      const parts = line.split(/\s+/);
      simDirective = { type: 'AC', points: parts[2] || '30', start: parts[3] || '10', stop: parts[4] || '1Meg' };
      continue;
    }
    if (upper.startsWith('.DC')) {
      const parts = line.split(/\s+/);
      simDirective = { type: 'DC', source: parts[1] || 'V1', start: parts[2] || '0', stop: parts[3] || '5', step: parts[4] || '0.05' };
      continue;
    }
    if (upper.startsWith('.OP')) {
      simDirective = { type: 'OP' };
      continue;
    }

    const tokens = line.split(/\s+/);
    const name = tokens[0];
    const kind = name[0].toUpperCase();
    if (kind === 'X' && tokens.length >= 3) {
      parsedItems.push({ kind, name, tokens, raw: line });
      for (let i = 1; i < tokens.length - 1; i++) regNode(tokens[i]);
    } else if ((kind === 'E' || kind === 'G' || kind === 'S') && tokens.length >= 6) {
      parsedItems.push({ kind, name, tokens, raw: line });
      for (let i = 1; i <= 4; i++) regNode(tokens[i]);
      const vRefs = line.matchAll(/V\s*\(\s*([^\s,)]+)(?:\s*,\s*([^\s)]+))?\s*\)/gi);
      for (const vr of vRefs) {
        regNode(vr[1]);
        if (vr[2]) regNode(vr[2]);
      }
    } else if ((kind === 'F' || kind === 'H') && tokens.length >= 5) {
      parsedItems.push({ kind, name, tokens, raw: line });
      regNode(tokens[1]);
      regNode(tokens[2]);
    } else if (kind === 'K' && tokens.length >= 4) {
      parsedItems.push({ kind, name, tokens, raw: line });
    } else if (kind === 'T' && tokens.length >= 5) {
      parsedItems.push({ kind, name, tokens, raw: line });
      for (let i = 1; i <= 4; i++) regNode(tokens[i]);
    } else if (kind === 'B' && tokens.length >= 4) {
      parsedItems.push({ kind, name, tokens, raw: line });
      regNode(tokens[1]);
      regNode(tokens[2]);
      const vRefs = line.matchAll(/V\s*\(\s*([^\s,)]+)(?:\s*,\s*([^\s)]+))?\s*\)/gi);
      for (const vr of vRefs) {
        regNode(vr[1]);
        if (vr[2]) regNode(vr[2]);
      }
    } else if (['R', 'C', 'L', 'V', 'I', 'D', 'Q', 'M', 'U', 'J'].includes(kind) && tokens.length >= 4) {
      parsedItems.push({ kind, name, tokens, raw: line });
      const nodeCount = (kind === 'U' && tokens.length >= 7) ? 5 : ((kind === 'Q' || kind === 'M' || kind === 'U' || kind === 'J') ? 3 : 2);
      for (let i = 1; i <= nodeCount; i++) regNode(tokens[i]);
    }
  }

  const nodeNames = Array.from(nodeNamesSet).sort();
  const nodeIdx = { '0': -1, 'GND': -1, 'gnd': -1 };
  nodeNames.forEach((n, idx) => { nodeIdx[n] = idx; });
  const ensureNode = n => {
    const str = String(n);
    if (str === '0' || str.toUpperCase() === 'GND') return -1;
    if (nodeIdx[str] === undefined) {
      nodeIdx[str] = nodeNames.length;
      nodeNames.push(str);
    }
    return nodeIdx[str];
  };

  const elements = [];
  const rawCouplings = [];
  let branchCount = 0;

  const compileBehavioralExpr = (exprStr, resolveNode) => {
    const refNodes = new Set();
    let jsExpr = exprStr.trim().replace(/^\{|\}$/g, '');
    jsExpr = jsExpr.replace(/V\s*\(\s*([^\s,)]+)\s*(?:,\s*([^\s)]+)\s*)?\)/gi, (_, nA, nB) => {
      const idxA = resolveNode(nA.trim());
      if (idxA >= 0) refNodes.add(idxA);
      if (nB) {
        const idxB = resolveNode(nB.trim());
        if (idxB >= 0) refNodes.add(idxB);
        return `(_v(${idxA}) - _v(${idxB}))`;
      }
      return `_v(${idxA})`;
    });
    jsExpr = jsExpr.replace(/(?<![a-zA-Z0-9_])(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?:Meg|meg|[fpnumkKMGT]))(?![a-zA-Z0-9_])/g, (_, num) => String(parseSpiceValue(num)));
    jsExpr = jsExpr.replace(/\b(abs|tanh|sin|cos|exp|sqrt|min|max|pow)\s*\(/gi, (_, fn) => `Math.${fn.toLowerCase()}(`);
    const evalFn = new Function('_v', `return (${jsExpr});`);
    return { evalFn, refNodes: Array.from(refNodes) };
  };

  const pushPrimitive = (kind, name, tokens, raw, resolveNode, modMap) => {
    const prevCount = elements.length;
    if (kind === 'R') {
      const mod = modMap[tokens[3]];
      if (mod && ['NTC', 'PTC', 'PPTC'].includes(mod.type)) {
        const rmMatch = raw.match(/\bRMODE\s*=\s*([^\s]+)/i);
        const rthM = raw.match(/\bRTHJA\s*=\s*([^\s]+)/i);
        const tauM = raw.match(/\bTAUTH\s*=\s*([^\s]+)/i);
        const params = {
          ...mod.params,
          ...(rmMatch ? { RMODE: rmMatch[1] } : {}),
          ...(rthM ? { RTHJA: rthM[1] } : {}),
          ...(tauM ? { TAUTH: tauM[1] } : {})
        };
        elements.push(buildThermalPassiveElement(mod.type, name, resolveNode(tokens[1]), resolveNode(tokens[2]), params, parseSpiceValue));
      } else {
        const tc1M = raw.match(/\bTC1\s*=\s*([^\s]+)/i);
        const tc2M = raw.match(/\bTC2\s*=\s*([^\s]+)/i);
        elements.push({
          type: 'R', name, n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]),
          val: Math.max(1e-6, parseSpiceValue(tokens[3])),
          tc1: tc1M ? parseSpiceValue(tc1M[1]) : 0,
          tc2: tc2M ? parseSpiceValue(tc2M[1]) : 0
        });
      }
    } else if (kind === 'C') {
      const icMatch = raw.match(/\bIC\s*=\s*([^\s]+)/i);
      const icVal = icMatch ? parseSpiceValue(icMatch[1]) : null;
      const mod = modMap[tokens[3]];
      const mp = mod?.params || {};
      const capVal = mod ? parseSpiceValue(mp.C || '100n') : parseSpiceValue(tokens[3]);
      const esrMatch = raw.match(/\bESR\s*=\s*([^\s]+)/i);
      const esrVal = Math.max(0, esrMatch ? parseSpiceValue(esrMatch[1]) : parseSpiceValue(mp.ESR || '0'));
      elements.push({ type: 'C', name, n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]), val: Math.max(1e-15, capVal), esr: esrVal, vPrev: icVal ?? 0, iPrev: 0, ic: icVal });
    } else if (kind === 'E') {
      const valM = raw.match(/\bVALUE\s*=\s*(.+)$/i);
      if (valM) {
        const compiled = compileBehavioralExpr(valM[1], resolveNode);
        elements.push({
          type: 'BEHAV_V', name,
          nOutP: resolveNode(tokens[1]), nOutM: resolveNode(tokens[2]),
          branch: branchCount++,
          ...compiled
        });
      } else {
        elements.push({
          type: 'VCVS', name,
          nOutP: resolveNode(tokens[1]), nOutM: resolveNode(tokens[2]),
          nCtrlP: resolveNode(tokens[3]), nCtrlM: resolveNode(tokens[4]),
          gain: parseSpiceValue(tokens[5]),
          branch: branchCount++
        });
      }
    } else if (kind === 'G') {
      elements.push({
        type: 'VCCS', name,
        nOutP: resolveNode(tokens[1]), nOutM: resolveNode(tokens[2]),
        nCtrlP: resolveNode(tokens[3]), nCtrlM: resolveNode(tokens[4]),
        gain: parseSpiceValue(tokens[5])
      });
    } else if (kind === 'F') {
      const fMod = modMap[tokens[3]];
      if (fMod?.type === 'PPTC') {
        const rmMatch = raw.match(/\bRMODE\s*=\s*([^\s]+)/i);
        elements.push(buildThermalPassiveElement('PPTC', name, resolveNode(tokens[1]), resolveNode(tokens[2]), {
          ...fMod.params,
          ...(rmMatch ? { RMODE: rmMatch[1] } : {})
        }, parseSpiceValue));
      } else {
        elements.push({
          type: 'CCCS', name,
          n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]),
          senseName: tokens[3],
          gain: parseSpiceValue(tokens[4])
        });
      }
    } else if (kind === 'H') {
      elements.push({
        type: 'CCVS', name,
        nOutP: resolveNode(tokens[1]), nOutM: resolveNode(tokens[2]),
        senseName: tokens[3],
        gain: parseSpiceValue(tokens[4]),
        branch: branchCount++
      });
    } else if (kind === 'K') {
      rawCouplings.push({ l1: tokens[1], l2: tokens[2], k: Math.max(-0.999999, Math.min(0.999999, parseFloat(tokens[3]) || 0)) });
    } else if (kind === 'T') {
      const z0M = raw.match(/\bZ0\s*=\s*([^\s]+)/i);
      const tdM = raw.match(/\bTD\s*=\s*([^\s]+)/i);
      elements.push({
        type: 'TLINE', name,
        n1p: resolveNode(tokens[1]), n1m: resolveNode(tokens[2]),
        n2p: resolveNode(tokens[3]), n2m: resolveNode(tokens[4]),
        z0: Math.max(1e-3, parseSpiceValue(z0M ? z0M[1] : '50')),
        td: Math.max(1e-12, parseSpiceValue(tdM ? tdM[1] : '10n')),
        b1: branchCount++,
        b2: branchCount++,
        history: []
      });
    } else if (kind === 'B') {
      const tanhM = raw.match(/=\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*\*\s*tanh\s*\(\s*([+-]?\d*\.?\d+(?:[eE][+-]?\d+)?)\s*\*\s*\(\s*V\s*\(\s*([^\s)]+)\s*\)\s*-\s*V\s*\(\s*([^\s)]+)\s*\)\s*\)\s*\)/i);
      if (tanhM) {
        const vSat = Math.abs(parseSpiceValue(tanhM[1]));
        const kSlope = parseSpiceValue(tanhM[2]);
        elements.push({
          type: 'OPAMP', name,
          nP: resolveNode(tanhM[3]), nM: resolveNode(tanhM[4]), nOut: resolveNode(tokens[1]),
          branch: branchCount++,
          gain: vSat * kSlope,
          vSat
        });
      } else {
        const bMatch = raw.match(/\b([VI])\s*=\s*(.+)$/i);
        if (bMatch) {
          const isVoltage = bMatch[1].toUpperCase() === 'V';
          const compiled = compileBehavioralExpr(bMatch[2], resolveNode);
          if (isVoltage) {
            elements.push({
              type: 'BEHAV_V', name,
              nOutP: resolveNode(tokens[1]), nOutM: resolveNode(tokens[2]),
              branch: branchCount++,
              ...compiled
            });
          } else {
            elements.push({
              type: 'BEHAV_I', name,
              n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]),
              ...compiled
            });
          }
        }
      }
    } else if (kind === 'L') {
      elements.push({ type: 'L', name, n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]), val: Math.max(1e-12, parseSpiceValue(tokens[3])), esr: 0.1, isat: 10, branch: branchCount++, iPrev: 0, vPrev: 0 });
    } else if (kind === 'V' || kind === 'I') {
      const rest = tokens.slice(3).join(' ');
      let wave = 'DC', dc = 0, acMag = 0, acPhase = 0, sinOffset = 0, sinAmp = 5, sinFreq = 1000, pulseV1 = 0, pulseV2 = 5, pulseTd = 0, pulseTr = null, pulseTf = null, pulseFreq = 1000, pulseDuty = 0.5, pwlPoints = null;
      const sinM = rest.match(/SIN\s*\(([^)]+)\)/i);
      const pulM = rest.match(/PULSE\s*\(([^)]+)\)/i);
      const pwlM = rest.match(/PWL\s*\(([^)]+)\)/i);
      const dcM = rest.match(/(?:^|\s)DC\s+([^\s]+)/i);
      const acM = rest.match(/(?:^|\s)AC\s+([^\s]+)(?:\s+([^\s]+))?/i);
      if (sinM) {
        wave = 'SIN';
        const sp = sinM[1].trim().split(/[\s,]+/);
        sinOffset = parseSpiceValue(sp[0] || 0);
        sinAmp = parseSpiceValue(sp[1] || 5);
        sinFreq = parseSpiceValue(sp[2] || '1k');
        dc = sinOffset;
      } else if (pulM) {
        wave = 'PULSE';
        const pp = pulM[1].trim().split(/[\s,]+/);
        pulseV1 = parseSpiceValue(pp[0] || 0);
        pulseV2 = parseSpiceValue(pp[1] || 5);
        pulseTd = parseSpiceValue(pp[2] || 0);
        pulseTr = pp[3] ? parseSpiceValue(pp[3]) : null;
        pulseTf = pp[4] ? parseSpiceValue(pp[4]) : null;
        const pw = parseSpiceValue(pp[5] || '0.5m');
        const per = parseSpiceValue(pp[6] || '1m');
        pulseFreq = per > 0 ? 1 / per : 1000;
        pulseDuty = per > 0 ? Math.max(0.01, Math.min(0.99, pw / per)) : 0.5;
        dc = pulseV1;
      } else if (pwlM) {
        wave = 'PWL';
        const ptsRaw = pwlM[1].trim().split(/[\s,]+/);
        pwlPoints = [];
        for (let idx = 0; idx + 1 < ptsRaw.length; idx += 2) {
          pwlPoints.push({ t: parseSpiceValue(ptsRaw[idx]), v: parseSpiceValue(ptsRaw[idx + 1]) });
        }
        dc = pwlPoints[0]?.v ?? 0;
      } else if (dcM) {
        dc = parseSpiceValue(dcM[1]);
      } else if (tokens[3] && !isNaN(parseSpiceValue(tokens[3]))) {
        dc = parseSpiceValue(tokens[3]);
      }
      if (acM) {
        acMag = parseSpiceValue(acM[1] || 0);
        acPhase = parseFloat(acM[2] || 0) * Math.PI / 180;
      }
      if (kind === 'V') {
        elements.push({ type: 'V', name, n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]), branch: branchCount++, wave, dc, acMag, acPhase, sinOffset, sinAmp, sinFreq, pulseV1, pulseV2, pulseTd, pulseTr, pulseTf, pulseFreq, pulseDuty, pwlPoints });
      } else {
        elements.push({ type: 'I', name, n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]), wave, dc, acMag, acPhase, sinOffset, sinAmp, sinFreq, pulseV1, pulseV2, pulseTd, pulseTr, pulseTf, pulseFreq, pulseDuty, pwlPoints });
      }
    } else if (kind === 'D') {
      const mod = modMap[tokens[3]];
      const mp = mod?.params || {};
      const subType = mod?.type || 'D';
      elements.push({
        type: 'D', subType, name, n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]),
        is: parseSpiceValue(mp.IS || '1e-14'), n: parseFloat(mp.N) || 1.0,
        eg: parseFloat(mp.EG) || 1.11, xti: Number.isFinite(parseFloat(mp.XTI)) ? parseFloat(mp.XTI) : 3,
        bv: Math.abs(parseSpiceValue(mp.BV || '100')), ibv: parseSpiceValue(mp.IBV || '1m'),
        rs: Math.max(0, parseSpiceValue(mp.RS || '0.05')), dir: mp.DIR || (subType === 'TVS' ? 'BI' : 'UNI')
      });
    } else if (kind === 'Q') {
      const mod = modMap[tokens[4]];
      const mp = mod?.params || {};
      elements.push({
        type: mod?.type === 'PNP' ? 'PNP' : 'NPN', name,
        nC: resolveNode(tokens[1]), nB: resolveNode(tokens[2]), nE: resolveNode(tokens[3]),
        bf: parseFloat(mp.BF) || 150, br: parseFloat(mp.BR) || 1,
        nf: parseFloat(mp.NF) || 1, nr: parseFloat(mp.NR) || 1,
        is: parseSpiceValue(mp.IS || '1e-14'), vaf: parseSpiceValue(mp.VAF || '100')
      });
    } else if (kind === 'M') {
      const mod = modMap[tokens[5]];
      const mp = mod?.params || {};
      const mosType = mod?.type === 'PMOS' ? 'PMOS' : 'NMOS';
      const wMatch = raw.match(/\bW\s*=\s*([^\s]+)/i);
      const lMatch = raw.match(/\bL\s*=\s*([^\s]+)/i);
      const wVal = Math.max(1e-6, parseSpiceValue(wMatch ? wMatch[1] : (mp.W || '1')));
      const lVal = Math.max(1e-6, parseSpiceValue(lMatch ? lMatch[1] : (mp.L || '1')));
      const kp = Math.max(1e-6, parseSpiceValue(mp.KP || '0.5'));
      elements.push({
        type: mosType, name, nD: resolveNode(tokens[1]), nG: resolveNode(tokens[2]), nS: resolveNode(tokens[3]),
        vto: parseSpiceValue(mp.VTO || (mosType === 'NMOS' ? '2.0' : '-2.0')),
        kp, lambda: Math.max(0, parseSpiceValue(mp.LAMBDA || '0.01')), beta: kp * (wVal / lVal)
      });
    } else if (kind === 'J') {
      const mod = modMap[tokens[4]];
      const mp = mod?.params || {};
      const jType = mod?.type === 'PJF' ? 'PJF' : 'NJF';
      elements.push({
        type: jType, name,
        nD: resolveNode(tokens[1]), nG: resolveNode(tokens[2]), nS: resolveNode(tokens[3]),
        vto: parseSpiceValue(mp.VTO || '-2.0'),
        beta: Math.max(1e-9, parseSpiceValue(mp.BETA || '1e-4')),
        lambda: Math.max(0, parseSpiceValue(mp.LAMBDA || '0'))
      });
    } else if (kind === 'S') {
      const mod = modMap[tokens[5]];
      const mp = mod?.params || {};
      elements.push({
        type: 'SW', name,
        n1: resolveNode(tokens[1]), n2: resolveNode(tokens[2]),
        nCtrlP: resolveNode(tokens[3]), nCtrlM: resolveNode(tokens[4]),
        ron: Math.max(1e-4, parseSpiceValue(mp.RON || '1')),
        roff: Math.max(1, parseSpiceValue(mp.ROFF || '1e6')),
        vt: parseSpiceValue(mp.VT || '0'),
        vh: Math.abs(parseSpiceValue(mp.VH || '0')),
        state: false
      });
    } else if (kind === 'U') {
      const posTokens = tokens.filter((tk, idx) => idx === 0 || !tk.includes('='));
      const mod3Pin = modMap[posTokens[4]];
      const isVreg = mod3Pin?.type === 'VREG';
      const is5Pin = !isVreg && (posTokens.length >= 7 || modMap[posTokens[6]]?.type === 'OPAMP5');
      if (is5Pin) {
        const mod = modMap[posTokens[6]];
        const mp = mod?.params || {};
        const parseNum = (v, fb) => { const x = parseSpiceValue(v); return Number.isFinite(x) ? x : fb; };
        elements.push({
          type: 'OPAMP5', name,
          nP: resolveNode(tokens[1]), nM: resolveNode(tokens[2]),
          nVp: resolveNode(tokens[3]), nVm: resolveNode(tokens[4]), nOut: resolveNode(tokens[5]),
          branch: branchCount++,
          gain: Math.max(10, parseNum(mp.GAIN ?? '100k', 100000)),
          gbw: Math.max(100, parseNum(mp.GBW ?? '1Meg', 1e6)),
          sr: Math.max(0, parseNum(mp.SR ?? '0.3Meg', 0.3e6)),
          vos: parseNum(mp.VOS ?? '2m', 2e-3),
          ibias: Math.max(0, parseNum(mp.IBIAS ?? '45n', 45e-9)),
          vohDrop: parseNum(mp.VOHDROP ?? '1.5', 1.5),
          volDrop: parseNum(mp.VOLDROP ?? '0.02', 0.02),
          vcmMaxDrop: parseNum(mp.VCMMAXDROP ?? '1.5', 1.5),
          vcmMinDrop: parseNum(mp.VCMMINDROP ?? '0', 0),
          rout: Math.max(0.1, parseNum(mp.ROUT ?? '50', 50)),
          iq: 5e-4,
          vPrev: 0
        });
      } else if (isVreg) {
        const mp = mod3Pin?.params || {};
        const parseNum = (v, fb) => { const x = parseSpiceValue(v); return Number.isFinite(x) ? x : fb; };
        const tsInline = raw.match(/\bTSHUTDOWN\s*=\s*([^\s]+)/i);
        const tsRaw = tsInline ? tsInline[1] : (mp.TSHUTDOWN ?? '1');
        const thermalShutdown = !['0', 'off', 'false', 'no'].includes(String(tsRaw).trim().toLowerCase());
        elements.push({
          type: 'VREG', name,
          nIn: resolveNode(tokens[1]), nGnd: resolveNode(tokens[2]), nOut: resolveNode(tokens[3]),
          branch: branchCount++,
          vOut: Math.max(0.1, parseNum(mp.VOUT ?? '5.0', 5.0)),
          vDrop: Math.max(0.01, parseNum(mp.VDROP ?? '2.0', 2.0)),
          rOut: Math.max(1e-4, parseNum(mp.ROUT ?? '5m', 0.005)),
          iq: Math.max(0, parseNum(mp.IQ ?? '3.2m', 0.0032)),
          psrrDb: Math.max(0, parseNum(mp.PSRR ?? '83', 83)),
          fPsrr: Math.max(1, parseNum(mp.FPSRR ?? '1k', 1000)),
          iPeak: Math.max(0.01, parseNum(mp.IPEAK ?? '2.2', 2.2)),
          iSc: Math.max(0.005, parseNum(mp.ISC ?? '0.6', 0.6)),
          tcVo: parseNum(mp.TCVO ?? '-0.3m', -3e-4),
          tjMax: parseNum(mp.TJMAX ?? '150', 150),
          thermalShutdown,
          tJunction: 27
        });
      } else {
        const mod = modMap[tokens[4]];
        const mp = mod?.params || {};
        elements.push({
          type: 'OPAMP', name, nP: resolveNode(tokens[1]), nM: resolveNode(tokens[2]), nOut: resolveNode(tokens[3]),
          branch: branchCount++, gain: parseSpiceValue(mp.GAIN || '100k'), vSat: parseSpiceValue(mp.VSAT || '13.5')
        });
      }
    }

    if (elements.length > prevCount) {
      const rthInline = raw.match(/\bRTHJA\s*=\s*([^\s]+)/i);
      const tauInline = raw.match(/\bTAUTH\s*=\s*([^\s]+)/i);
      const modMatch = tokens.length >= 4 ? modMap[tokens[tokens.length - 1]] || modMap[tokens[3]] : null;
      const mp = modMatch?.params || {};
      const rthRaw = rthInline ? rthInline[1] : mp.RTHJA;
      const tauRaw = tauInline ? tauInline[1] : mp.TAUTH;
      const rthVal = rthRaw !== undefined ? parseSpiceValue(rthRaw) : NaN;
      const tauVal = tauRaw !== undefined ? parseSpiceValue(tauRaw) : NaN;
      for (let ei = prevCount; ei < elements.length; ei++) {
        if (Number.isFinite(rthVal) && rthVal >= 0) elements[ei].rthJa = rthVal;
        if (Number.isFinite(tauVal) && tauVal >= 0) elements[ei].tauTh = tauVal;
      }
    }
  };

  for (const item of parsedItems) {
    if (item.kind === 'X') {
      const subName = item.tokens[item.tokens.length - 1];
      const sub = allSubckts[subName];
      if (!sub) continue;
      const extPinNodes = item.tokens.slice(1, -1).map(ensureNode);
      const pinMap = {};
      sub.pins.forEach((pName, i) => { pinMap[pName] = extPinNodes[i] !== undefined ? extPinNodes[i] : -1; });
      const resolveSubNode = nStr => {
        if (nStr === '0' || nStr.toUpperCase() === 'GND') return -1;
        if (pinMap[nStr] !== undefined) return pinMap[nStr];
        return ensureNode(`${item.name}_${nStr}`);
      };
      const prevLen = elements.length;
      const subMods = { ...allModels, ...sub.models };
      for (const sl of sub.lines) {
        const toks = sl.split(/\s+/);
        pushPrimitive(toks[0][0].toUpperCase(), `${item.name}_${toks[0]}`, toks, sl, resolveSubNode, subMods);
      }
      for (let ei = prevLen; ei < elements.length; ei++) elements[ei].subcktOwner = item.name;
    } else {
      pushPrimitive(item.kind, item.name, item.tokens, item.raw, ensureNode, allModels);
    }
  }

  const couplings = rawCouplings.map(c => {
    const el1 = elements.find(e => e.type === 'L' && e.name.toLowerCase() === c.l1.toLowerCase());
    const el2 = elements.find(e => e.type === 'L' && e.name.toLowerCase() === c.l2.toLowerCase());
    if (!el1 || !el2) return null;
    return { el1, el2, k: c.k, m: c.k * Math.sqrt(el1.val * el2.val) };
  }).filter(Boolean);

  if (simDirective && stepParam) simDirective.stepParam = stepParam;
  if (simDirective && tempList) simDirective.tempList = tempList;

  return { circuit: { nodeNames, nodeIdx, elements, couplings, numNodes: nodeNames.length, numBranches: branchCount, icMap, uic: Boolean(simDirective?.uic) }, simDirective };
}
