import test from 'node:test';
import assert from 'node:assert/strict';

import { APP } from '../js/state.js';
import { COMPONENT_DEFS } from '../js/components.js';
import { SCHEMATIC_SHORTCUTS } from '../js/utils.js';
import {
  WURTH_KINDS,
  WURTH_APPLICATIONS,
  getAllWurthCapacitors,
  getWurthCapByMpn,
  filterWurthCapacitors,
  getAvailableWurthPackages
} from '../js/wurth-caps.js';
import { PRESET_CIRCUITS } from '../js/presets.js';
import { updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { runCircuitAnalysis } from '../js/solver.js';

test('Catálogo Würth deduplicado contiene las 5 familias, aplicaciones, encapsulados y valores RLC sanos', () => {
  const all = getAllWurthCapacitors();
  assert.ok(all.length > 3000, `Se esperaban >3000 MPNs únicos, encontrados ${all.length}`);

  // Sin MPNs duplicados y todos con C, ESR, ESL, Rpar y SRF válidos
  const mpnSet = new Set();
  for (const item of all) {
    assert.ok(!mpnSet.has(item.mpn), `MPN duplicado: ${item.mpn}`);
    mpnSet.add(item.mpn);
    assert.ok(Number.isFinite(item.c) && item.c > 0);
    assert.ok(Number.isFinite(item.esr) && item.esr > 0);
    assert.ok(Number.isFinite(item.esl) && item.esl >= 5e-11 && item.esl <= 1e-4, `ESL fuera de rango en ${item.mpn}: ${item.esl}`);
    assert.ok(Number.isFinite(item.rpar) && item.rpar >= 1e3);
    assert.ok(Number.isFinite(item.srfHz) && item.srfHz > 0);
  }

  // Todas las familias (excepto ALL) tienen modelos
  for (const k of WURTH_KINDS.filter(x => x.id !== 'ALL')) {
    const list = filterWurthCapacitors({ kind: k.id });
    assert.ok(list.length > 0, `Familia vacía: ${k.id}`);
  }

  // Todas las aplicaciones (excepto ALL) tienen modelos
  for (const a of WURTH_APPLICATIONS.filter(x => x.id !== 'ALL')) {
    const list = filterWurthCapacitors({ app: a.id });
    assert.ok(list.length > 0, `Aplicación vacía: ${a.id}`);
  }
});

test('CWURTH tiene atajo CW, filtros encadenados y polaridad correcta por tecnología', () => {
  assert.equal(COMPONENT_DEFS.CWURTH.category, 'Pasivos');
  assert.equal(COMPONENT_DEFS.CWURTH.shortcut, 'CW');
  assert.equal(SCHEMATIC_SHORTCUTS.cw.target, 'CWURTH');

  // MLCC no polarizado, Electrolítico estándar polarizado, ASNP bipolar no polarizado
  const mlcc = getWurthCapByMpn('885012107004');
  assert.equal(mlcc.kind, 'MLCC');
  assert.equal(mlcc.pkg, 'SMD 0805');
  assert.equal(mlcc.polarized, false);

  const elec = getWurthCapByMpn('860010372001');
  assert.equal(elec.kind, 'ELEC');
  assert.equal(elec.pkg, 'THT Radial');
  assert.equal(elec.polarized, true);

  const asnp = filterWurthCapacitors({ kind: 'ELEC', app: 'audio_ac' });
  assert.ok(asnp.length > 0 && asnp.every(c => c.series === 'WCAP-ASNP' && c.polarized === false));

  // Filtro de encapsulados disponibles para High Ripple
  const hrPkgs = getAvailableWurthPackages({ kind: 'POLY', app: 'high_ripple' });
  assert.ok(hrPkgs.includes('SMD V-Chip') && hrPkgs.includes('THT Radial'));

  // Búsqueda por capacidad y MPN
  const byCap = filterWurthCapacitors({ kind: 'MLCC', pkg: 'SMD 0805', query: '10u' });
  assert.ok(byCap.some(c => c.mpn === '885012107004'));
  const byMpn = filterWurthCapacitors({ query: '860010372001' });
  assert.equal(byMpn.length, 1);
});

test('Preset wurth_mlcc_vs_elec simula 10µF MLCC vs Electrolítico en .AC mostrando ventaja >50 dB en SRF', () => {
  const preset = PRESET_CIRCUITS.wurth_mlcc_vs_elec;
  assert.ok(preset, 'Falta preset wurth_mlcc_vs_elec');
  assert.ok(Array.isArray(preset.notes) && preset.notes.length >= 2);

  APP.spiceModels = {};
  APP.spiceSubckts = {};
  APP.probes = JSON.parse(JSON.stringify(preset.probes));
  APP.wires = JSON.parse(JSON.stringify(preset.wires));
  APP.components = JSON.parse(JSON.stringify(preset.components));

  const nl = updateTopologyAndNetlist();
  assert.match(nl, /\.SUBCKT WCAP_885012107004 1 2/);
  assert.match(nl, /\.SUBCKT WCAP_860010372001 1 2/);

  const ckt = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(ckt, {
    simType: 'AC',
    acStart: preset.acStart,
    acStop: preset.acStop,
    acPoints: preset.acPoints
  });

  const x = res.simResult.xAxis;
  const pMlcc = APP.probes.find(p => p.label === 'Vout_MLCC_10u');
  const pElec = APP.probes.find(p => p.label === 'Vout_ELEC_10u');
  const trMlcc = res.simResult.traces[pMlcc.nodeName];
  const trElec = res.simResult.traces[pElec.nodeName];

  const sampleAt = (freqHz) => {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < x.length; i++) {
      const d = Math.abs(x[i] - freqHz);
      if (d < bd) { bd = d; bi = i; }
    }
    return { mlcc: trMlcc[bi], elec: trElec[bi] };
  };

  // A 1 kHz ambos tienen casi la misma atenuación (misma capacidad 10 µF)
  const at1k = sampleAt(1000);
  assert.ok(Math.abs(at1k.mlcc - at1k.elec) < 1.5);

  // En la SRF del MLCC (~2.57 MHz), el MLCC supera al electrolítico por >50 dB
  const atSrf = sampleAt(2.57e6);
  assert.ok(atSrf.mlcc < -65, `MLCC en SRF esperado <-65dB, fue ${atSrf.mlcc}`);
  assert.ok(atSrf.elec > -16 && atSrf.elec < -12, `Electrolítico en suelo ESR esperado ~-14dB, fue ${atSrf.elec}`);
  assert.ok(atSrf.elec - atSrf.mlcc > 50);

  // A 100 MHz ambos muestran comportamiento inductivo (menor atenuación que en su SRF)
  const at100M = sampleAt(100e6);
  assert.ok(at100M.mlcc > atSrf.mlcc + 25);
});
