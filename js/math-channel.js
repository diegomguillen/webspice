// ============================================================================
// CANALES MATEMÁTICOS PARA OSCILOSCOPIO (PARSER Y EVALUADOR SEGURO SIN EVAL)
// ============================================================================

import { SI_MULTIPLIERS } from './utils.js';

const MATH_FUNCTIONS = new Set(['abs', 'sqrt', 'ddt', 'integ', 'avg']);

function findTraceIgnoreCase(traces, key) {
  if (!traces || !key) return null;
  if (Object.prototype.hasOwnProperty.call(traces, key)) return traces[key];
  const target = key.toLowerCase();
  for (const k of Object.keys(traces)) {
    if (k.toLowerCase() === target) return traces[k];
  }
  return null;
}

function tokenizeMathExpr(expr) {
  const tokens = [];
  const src = String(expr || '');
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if ('+-*/^(),'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i++;
      continue;
    }

    // Número con notación científica opcional y sufijo SI opcional (sin colisionar con identificadores)
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(src[i + 1] || ''))) {
      const rest = src.slice(i);
      const numMatch = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
      if (numMatch) {
        let val = parseFloat(numMatch[0]);
        let consumed = numMatch[0].length;
        const afterNum = rest.slice(consumed);
        const siMatch = afterNum.match(/^([Mm][Ee][Gg]|[fpnuµmkMGtT])(?![A-Za-z0-9_(])/);
        if (siMatch) {
          const pref = siMatch[1];
          const mult = pref.toLowerCase() === 'meg' ? 1e6 : SI_MULTIPLIERS[pref];
          if (mult !== undefined) {
            val *= mult;
            consumed += pref.length;
          }
        }
        tokens.push({ type: 'num', value: val, pos: i });
        i += consumed;
        continue;
      }
    }

    // Referencia explícita de señal: V(n), V(a,b), I(comp), P(comp), T(comp)
    const sigRest = src.slice(i);
    const sigMatch = sigRest.match(/^([VIPTvipt])\s*\(\s*([^()]+?)\s*\)/);
    if (sigMatch) {
      const kind = sigMatch[1].toUpperCase();
      const inner = sigMatch[2].trim();
      tokens.push({ type: 'sig', kind, inner, pos: i });
      i += sigMatch[0].length;
      continue;
    }

    // Identificador (función, constante o alias de sonda/nodo)
    const idMatch = sigRest.match(/^[A-Za-z_][A-Za-z0-9_.\-]*/);
    if (idMatch) {
      const name = idMatch[0];
      tokens.push({ type: 'ident', value: name, pos: i });
      i += name.length;
      continue;
    }

    throw new Error(`Carácter no reconocido "${ch}" en la posición ${i + 1}`);
  }

  return tokens;
}

function parseTokensToAst(tokens) {
  let idx = 0;
  const peek = () => tokens[idx] || null;
  const consume = () => tokens[idx++];

  function parseExpr() {
    let node = parseTerm();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      node = { type: 'bin', op, left: node, right };
    }
    return node;
  }

  function parseTerm() {
    let node = parseUnary();
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = parseUnary();
      node = { type: 'bin', op, left: node, right };
    }
    return node;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const arg = parseUnary();
      return op === '+' ? arg : { type: 'neg', arg };
    }
    return parsePower();
  }

  function parsePower() {
    const base = parsePrimary();
    if (peek()?.type === 'op' && peek().value === '^') {
      consume();
      const exp = parseUnary();
      return { type: 'bin', op: '^', left: base, right: exp };
    }
    return base;
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new Error('Expresión incompleta');

    if (tok.type === 'num') {
      consume();
      return { type: 'num', value: tok.value };
    }

    if (tok.type === 'sig') {
      consume();
      return { type: 'sig', kind: tok.kind, inner: tok.inner };
    }

    if (tok.type === 'ident') {
      consume();
      const next = peek();
      if (next?.type === 'op' && next.value === '(') {
        const fn = tok.value.toLowerCase();
        if (!MATH_FUNCTIONS.has(fn)) {
          throw new Error(`Función desconocida "${tok.value}"`);
        }
        consume(); // '('
        const arg = parseExpr();
        const close = peek();
        if (!close || close.type !== 'op' || close.value !== ')') {
          throw new Error(`Falta ")" en ${tok.value}(...)`);
        }
        consume(); // ')'
        return { type: 'call', fn, arg };
      }
      return { type: 'ref', name: tok.value };
    }

    if (tok.type === 'op' && tok.value === '(') {
      consume();
      const inner = parseExpr();
      const close = peek();
      if (!close || close.type !== 'op' || close.value !== ')') {
        throw new Error('Falta paréntesis de cierre ")"');
      }
      consume();
      return inner;
    }

    throw new Error(`Token inesperado "${tok.value}"`);
  }

  const ast = parseExpr();
  if (idx < tokens.length) {
    throw new Error(`Token inesperado "${tokens[idx].value}"`);
  }
  return ast;
}

function resolveSignalSeries(kind, inner, simResult, len) {
  const traces = simResult.traces || {};
  if (kind === 'V') {
    if (inner.includes(',')) {
      const parts = inner.split(',').map(s => s.trim());
      if (parts.length !== 2 || !parts[0] || !parts[1]) {
        throw new Error(`Referencia diferencial inválida: V(${inner})`);
      }
      const a = resolveSignalSeries('V', parts[0], simResult, len);
      const b = resolveSignalSeries('V', parts[1], simResult, len);
      return a.map((v, k) => v - b[k]);
    }
    if (inner === '0' || inner.toUpperCase() === 'GND') {
      return new Array(len).fill(0);
    }
    const found = findTraceIgnoreCase(traces, inner) || findTraceIgnoreCase(traces, `V(${inner})`);
    if (!found) {
      throw new Error(`Nodo no encontrado en simulación: V(${inner})`);
    }
    return found;
  }

  const key = `${kind}(${inner})`;
  const found = findTraceIgnoreCase(traces, key);
  if (!found) {
    throw new Error(`Señal no encontrada en simulación: ${key}`);
  }
  return found;
}

function resolveBareReference(name, simResult, probes, visitedIds) {
  const lower = name.toLowerCase();
  const len = simResult.xAxis.length;
  if (lower === 'pi') return new Array(len).fill(Math.PI);
  if (lower === 'e') return new Array(len).fill(Math.E);

  if (Array.isArray(probes)) {
    const matchProbe = probes.find(p => p && p.label && p.label.toLowerCase() === lower);
    if (matchProbe) {
      if (matchProbe.kind === 'M') {
        if (visitedIds.has(matchProbe.id)) {
          throw new Error(`Referencia circular en "${matchProbe.label}"`);
        }
        const nextVisited = new Set(visitedIds);
        nextVisited.add(matchProbe.id);
        const sub = evaluateMathExpression(matchProbe.expr || '', simResult, probes, nextVisited);
        if (sub.error) throw new Error(sub.error);
        return sub.values;
      }
      const tKey = matchProbe.traceKey || matchProbe.nodeName;
      const arr = findTraceIgnoreCase(simResult.traces, tKey);
      if (arr) return arr;
    }
  }

  const direct = findTraceIgnoreCase(simResult.traces, name);
  if (direct) return direct;

  throw new Error(`Referencia desconocida: "${name}"`);
}

function evalAstNode(node, simResult, probes, visitedIds) {
  const xArr = simResult.xAxis;
  const len = xArr.length;

  if (node.type === 'num') {
    return new Array(len).fill(node.value);
  }

  if (node.type === 'sig') {
    return resolveSignalSeries(node.kind, node.inner, simResult, len);
  }

  if (node.type === 'ref') {
    return resolveBareReference(node.name, simResult, probes, visitedIds);
  }

  if (node.type === 'neg') {
    const a = evalAstNode(node.arg, simResult, probes, visitedIds);
    return a.map(v => (v === 0 ? 0 : -v));
  }

  if (node.type === 'bin') {
    const a = evalAstNode(node.left, simResult, probes, visitedIds);
    const b = evalAstNode(node.right, simResult, probes, visitedIds);
    const out = new Array(len);
    for (let i = 0; i < len; i++) {
      const x = a[i];
      const y = b[i];
      let val = 0;
      switch (node.op) {
        case '+': val = x + y; break;
        case '-': val = x - y; break;
        case '*': val = x * y; break;
        case '/': val = y === 0 ? NaN : x / y; break;
        case '^': val = Math.pow(x, y); break;
      }
      out[i] = val === 0 ? 0 : val;
    }
    return out;
  }

  if (node.type === 'call') {
    const u = evalAstNode(node.arg, simResult, probes, visitedIds);
    const out = new Array(len);
    if (node.fn === 'abs') {
      for (let i = 0; i < len; i++) out[i] = Math.abs(u[i]);
      return out;
    }
    if (node.fn === 'sqrt') {
      for (let i = 0; i < len; i++) out[i] = u[i] >= 0 ? Math.sqrt(u[i]) : NaN;
      return out;
    }
    if (node.fn === 'ddt') {
      if (len === 0) return out;
      if (len === 1) {
        out[0] = 0;
        return out;
      }
      const dx0 = xArr[1] - xArr[0];
      out[0] = Math.abs(dx0) > 1e-30 ? (u[1] - u[0]) / dx0 : 0;
      for (let i = 1; i < len; i++) {
        const dx = xArr[i] - xArr[i - 1];
        out[i] = Math.abs(dx) > 1e-30 ? (u[i] - u[i - 1]) / dx : 0;
      }
      return out;
    }
    if (node.fn === 'integ') {
      if (len === 0) return out;
      out[0] = 0;
      for (let i = 1; i < len; i++) {
        const dx = xArr[i] - xArr[i - 1];
        out[i] = out[i - 1] + 0.5 * (u[i] + u[i - 1]) * dx;
      }
      return out;
    }
    if (node.fn === 'avg') {
      if (len === 0) return out;
      out[0] = u[0];
      let area = 0;
      let sampleSum = u[0];
      for (let i = 1; i < len; i++) {
        const dx = xArr[i] - xArr[i - 1];
        area += 0.5 * (u[i] + u[i - 1]) * dx;
        sampleSum += u[i];
        const span = xArr[i] - xArr[0];
        out[i] = Math.abs(span) > 1e-30 ? area / span : sampleSum / (i + 1);
      }
      return out;
    }
  }

  throw new Error('Nodo AST no soportado');
}

/**
 * Parsea y evalúa de forma segura una expresión matemática sobre las trazas simuladas.
 * @returns {{ values: number[], error: string|null }}
 */
export function evaluateMathExpression(expr, simResult, probes = [], visitedIds = new Set()) {
  const raw = String(expr || '').trim();
  if (!raw) {
    return { values: [], error: 'Escribe una expresión matemática' };
  }
  if (!simResult || !Array.isArray(simResult.xAxis) || simResult.xAxis.length === 0 || !simResult.traces) {
    return { values: [], error: 'Ejecuta una simulación para evaluar la expresión' };
  }
  try {
    const tokens = tokenizeMathExpr(raw);
    const ast = parseTokensToAst(tokens);
    const values = evalAstNode(ast, simResult, probes, visitedIds);
    return { values, error: null };
  } catch (err) {
    return { values: [], error: err?.message || 'Error en expresión matemática' };
  }
}

/**
 * Recalcula todos los canales matemáticos (`kind === 'M'`) sobre `simResult.traces`.
 */
export function evaluateMathProbes(simResult, probes = []) {
  if (!Array.isArray(probes)) return;
  for (const pr of probes) {
    if (!pr || pr.kind !== 'M') continue;
    const tKey = pr.traceKey || pr.id;
    pr.traceKey = tKey;
    if (!simResult || !simResult.traces) {
      pr._mathError = null;
      continue;
    }
    const res = evaluateMathExpression(pr.expr || '', simResult, probes, new Set([pr.id]));
    pr._mathError = res.error;
    if (!res.error) {
      simResult.traces[tKey] = res.values;
    } else {
      delete simResult.traces[tKey];
    }
  }
}

/**
 * Devuelve una lista de tokens de señales disponibles para insertar en fórmulas.
 */
export function getAvailableSignalTokens(nodeMap = {}, probes = [], simResult = null) {
  const tokens = [];
  const seen = new Set();
  const add = (tok) => {
    if (!tok || seen.has(tok)) return;
    seen.add(tok);
    tokens.push(tok);
  };

  if (Array.isArray(probes)) {
    for (const pr of probes) {
      if (!pr || pr.kind === 'M') continue;
      const tk = pr.traceKey || pr.nodeName;
      if (!tk) continue;
      add(pr.kind === 'V' || !pr.kind ? `V(${tk})` : tk);
    }
  }

  const nodes = Array.from(new Set(Object.values(nodeMap || {}))).filter(n => n && n !== '0').sort();
  for (const n of nodes) add(`V(${n})`);

  if (simResult?.traces) {
    for (const k of Object.keys(simResult.traces)) {
      if (k === '0' || k.startsWith('MATH_')) continue;
      if (/^[IPT]\(.+\)$/i.test(k)) add(k);
      else add(`V(${k})`);
    }
  }

  return tokens;
}
