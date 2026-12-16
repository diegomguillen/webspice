// ============================================================================
// CODIFICACIÓN Y DECODIFICACIÓN DE ENLACES COMPARTIDOS (ALTIUM / GITHUB PAGES)
// ============================================================================

import { parseSpiceLibraryText, collectSubcktDependencies } from './spice-parser.js';

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = typeof btoa === 'function'
    ? btoa(bin)
    : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64u) {
  let b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

async function readAllStream(stream) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

const CSV_COMPONENT_TYPES = ['VCSV', 'ICSV', 'ELOAD_CSV'];

/**
 * Detecta componentes basados en CSV (VCSV / ICSV / ELOAD_CSV) presentes en una lista de componentes.
 */
export function findCsvSourcesInComponents(components = []) {
  const list = [];
  let withData = 0;
  let missingData = 0;
  for (const c of (components || [])) {
    if (!CSV_COMPONENT_TYPES.includes(c?.type)) continue;
    const hasData = Boolean(c.props?.csvRaw && String(c.props.csvRaw).trim());
    if (hasData) withData++;
    else missingData++;
    list.push({
      id: c.id,
      name: c.name,
      type: c.type,
      csvFile: c.props?.csvFile || '',
      hasData,
      omittedInShare: Boolean(c.props?.csvOmittedInShare)
    });
  }
  return { total: list.length, withData, missingData, list };
}

/**
 * Elimina los datos crudos del CSV (`csvRaw`) de los componentes VCSV/ICSV/ELOAD_CSV antes de codificar
 * un enlace compartido, manteniendo sus parámetros y el nombre de archivo de referencia.
 */
export function sanitizeComponentsForShare(components = []) {
  return (components || []).map(c => {
    if (!CSV_COMPONENT_TYPES.includes(c?.type)) return c;
    const props = { ...(c.props || {}) };
    const hadData = Boolean(props.csvRaw && String(props.csvRaw).trim());
    delete props.csvRaw;
    if (hadData || props.csvOmittedInShare) {
      props.csvOmittedInShare = true;
    }
    return { ...c, props };
  });
}

/**
 * Construye el payload compartible para enlaces Altium excluyendo notas de esquema y osciloscopio,
 * así como los datos crudos de fuentes CSV (VCSV / ICSV).
 */
export function buildSharePayload({ view, sim, components, wires, probes, title, customLib }) {
  const payload = {
    v: 1,
    view,
    sim,
    components: sanitizeComponentsForShare(components),
    wires,
    probes
  };
  if (title) payload.title = title;
  if (customLib) payload.lib = customLib;
  return payload;
}

/**
 * Serializa y comprime un payload JSON a un token compacto Base64URL (`z.` deflate-raw o `j.` JSON).
 */
export async function encodeSharePayload(payload) {
  const json = JSON.stringify(payload);
  const rawBytes = new TextEncoder().encode(json);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      writer.write(rawBytes);
      writer.close();
      const compressed = await readAllStream(cs.readable);
      if (compressed.length < rawBytes.length) {
        return 'z.' + bytesToBase64Url(compressed);
      }
    } catch {
      // Fallback limpio a JSON sin comprimir
    }
  }
  return 'j.' + bytesToBase64Url(rawBytes);
}

/**
 * Decodifica un token (`z.` o `j.`) al objeto payload original.
 */
export async function decodeSharePayload(token) {
  if (!token || typeof token !== 'string') {
    throw new Error('Token de enlace vacío');
  }
  const dotIdx = token.indexOf('.');
  const prefix = dotIdx >= 0 ? token.slice(0, dotIdx) : 'j';
  const body = dotIdx >= 0 ? token.slice(dotIdx + 1) : token;
  const bytes = base64UrlToBytes(body);

  let jsonBytes;
  if (prefix === 'z') {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('El navegador no soporta DecompressionStream');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    jsonBytes = await readAllStream(ds.readable);
  } else {
    jsonBytes = bytes;
  }
  const jsonStr = new TextDecoder().decode(jsonBytes);
  return JSON.parse(jsonStr);
}

/**
 * Extrae únicamente los .MODEL / .SUBCKT personalizados usados por el circuito actual
 * que no coincidan exactamente con la librería por defecto.
 */
export function extractUsedCustomLibraryText(components, spiceModels, spiceSubckts, defaultLibraryText) {
  const defParsed = parseSpiceLibraryText(defaultLibraryText || '');
  const usedNames = new Set();
  for (const c of components || []) {
    if (c.props?.model) usedNames.add(c.props.model);
  }
  const expandedSubNames = collectSubcktDependencies(Array.from(usedNames), spiceSubckts);
  for (const sName of expandedSubNames) usedNames.add(sName);
  const blocks = [];
  for (const name of usedNames) {
    const sub = spiceSubckts?.[name];
    if (sub?.raw) {
      const defSub = defParsed.subckts[name];
      if (!defSub || defSub.raw.trim() !== sub.raw.trim()) {
        blocks.push(sub.raw.trim());
      }
      continue;
    }
    const mod = spiceModels?.[name];
    if (mod?.raw) {
      const defMod = defParsed.models[name];
      if (!defMod || defMod.raw.trim() !== mod.raw.trim()) {
        blocks.push(mod.raw.trim());
      }
    }
  }
  return blocks.join('\n');
}

export function buildShareUrl(baseUrl, token) {
  const cleanBase = String(baseUrl || '').split('#')[0].split('?')[0].trim();
  return `${cleanBase}#c=${token}`;
}

export function parseShareLocation({ hash = '', search = '' } = {}) {
  const h = String(hash || '');
  if (h.startsWith('#')) {
    const params = new URLSearchParams(h.slice(1));
    const cTok = params.get('c');
    if (cTok) return { kind: 'circuit', token: cTok };
  }
  const s = String(search || '');
  if (s) {
    const qParams = new URLSearchParams(s.startsWith('?') ? s.slice(1) : s);
    const preset = qParams.get('preset');
    if (preset) {
      return {
        kind: 'preset',
        preset,
        view: qParams.get('view') || null,
        title: qParams.get('title') || ''
      };
    }
  }
  return null;
}
