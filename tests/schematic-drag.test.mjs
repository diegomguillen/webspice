import test from 'node:test';
import assert from 'node:assert/strict';

import { APP } from '../js/state.js';
import { getComponentWorldPins, COMPONENT_DEFS } from '../js/components.js';
import { computeRubberBandWires, computeDragWireUpdate, updateTopologyAndNetlist, buildCircuitElementsFromSchematic } from '../js/topology.js';
import { getProbeBadgeBounds, SCHEMATIC_SHORTCUTS, createShortcutMatcher } from '../js/utils.js';
import { runCircuitAnalysis } from '../js/solver.js';

test('Rubber-band wires: alargar horizontal, doblar en L en diagonal y conservar conectividad eléctrica', () => {
  const v1 = { id: 'c1', type: 'V', name: 'V1', x: -120, y: 0, rotation: 0, props: { wave: 'DC', dc: '10', acMag: '0' } };
  const r1 = { id: 'c2', type: 'R', name: 'R1', x: 0, y: -40, rotation: 0, props: { value: '1k' } };
  const g1 = { id: 'c3', type: 'GND', name: 'GND', x: -120, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'c4', type: 'GND', name: 'GND', x: 80, y: 0, rotation: 0, props: {} };

  const startPins = getComponentWorldPins(r1); // (-40, -40) y (40, -40)
  const startWires = [
    { id: 'w1', x1: -120, y1: -40, x2: -40, y2: -40 },
    { id: 'w2', x1: 40, y1: -40, x2: 80, y2: -40 },
    { id: 'w3', x1: 80, y1: -40, x2: 80, y2: -20 }
  ];

  // 1. Arrastre horizontal (+20 px): w1 se alarga a -20 y w2 se acorta a 60..80 (sin cables extra)
  const wHoriz = computeRubberBandWires({
    compId: r1.id, startPins, startWires, components: [v1, r1, g1, g2], probes: [], dx: 20, dy: 0
  });
  assert.equal(wHoriz.length, 3);
  assert.ok(wHoriz.some(w => w.x1 === -120 && w.x2 === -20 && w.y1 === -40 && w.y2 === -40));
  assert.ok(wHoriz.some(w => w.x1 === 60 && w.x2 === 80 && w.y1 === -40 && w.y2 === -40));

  // 2. Arrastre diagonal (+40, +60): R1 en (40, 20) sigue conectado a V1 y GND sin desconectarse
  const wDiag = computeRubberBandWires({
    compId: r1.id, startPins, startWires, components: [v1, r1, g1, g2], probes: [], dx: 40, dy: 60
  });
  const r1Moved = { ...r1, x: 40, y: 20 };
  APP.spiceModels = {};
  APP.spiceSubckts = {};
  APP.probes = [];
  APP.components = [v1, r1Moved, g1, g2];
  APP.wires = wDiag;
  updateTopologyAndNetlist();
  const ckt = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(ckt, { simType: 'OP', ambientTempC: 27 });
  const iR1 = Math.abs(res.simResult.traces['I(R1)'][0]);
  assert.ok(Math.abs(iR1 - 0.01) < 1e-6, `Tras mover R1 en diagonal debe seguir circulando 10mA, dio ${iR1}`);
});

test('Rubber-band wires: preserva uniones en T y crea cable al separar pines en contacto directo', () => {
  const v1 = { id: 'c1', type: 'V', name: 'V1', x: -100, y: 0, rotation: 0, props: { wave: 'DC', dc: '5', acMag: '0' } };
  const r1 = { id: 'c2', type: 'R', name: 'R1', x: 0, y: 0, rotation: 90, props: { value: '1k' } };
  // GND unido directamente al pin inferior de R1 (0, 40) sin cable previo, y pin superior (0, -40) en unión T sobre w1
  const g1 = { id: 'c3', type: 'GND', name: 'GND1', x: -100, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'c4', type: 'GND', name: 'GND2', x: 0, y: 60, rotation: 0, props: {} };
  const startPins = getComponentWorldPins(r1);
  const startWires = [{ id: 'w1', x1: -100, y1: -40, x2: 100, y2: -40 }];

  const movedWires = computeRubberBandWires({
    compId: r1.id, startPins, startWires, components: [v1, r1, g1, g2], probes: [], dx: 40, dy: 40
  });
  const r1Moved = { ...r1, x: 40, y: 40 };
  APP.spiceModels = {};
  APP.spiceSubckts = {};
  APP.probes = [];
  APP.components = [v1, r1Moved, g1, g2];
  APP.wires = movedWires;
  updateTopologyAndNetlist();
  const ckt = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(ckt, { simType: 'OP', ambientTempC: 27 });
  const iR1 = Math.abs(res.simResult.traces['I(R1)'][0]);
  assert.ok(Math.abs(iR1 - 0.005) < 1e-6, `Debe conservar unión T superior y crear cable a GND2: I(R1)=${iR1}`);
});

test('Sondas: getProbeBadgeBounds respeta desplazamiento libre labelDx/labelDy sin perder anclaje', () => {
  const prDefault = { id: 'p1', x: 100, y: -40, label: 'V_Carga', nodeName: 'N002' };
  const bDef = getProbeBadgeBounds(prDefault, null);
  assert.equal(bDef.x, 106);
  assert.equal(bDef.y, -62);

  const prMoved = { ...prDefault, labelDx: -50, labelDy: 25 };
  const bMov = getProbeBadgeBounds(prMoved, null);
  assert.equal(bMov.x, 50);
  assert.equal(bMov.y, -15);
});

test('Atajos de teclado: 1, 2 y 3 letras en mayúsculas/minúsculas y desambiguación n/npn', async () => {
  const fired = [];
  const matcher = createShortcutMatcher(SCHEMATIC_SHORTCUTS, {
    onMatch: (b, k) => fired.push({ kind: b.kind, target: b.target, key: k }),
    prefixWaitMs: 35,
    chordWaitMs: 120
  });

  // 1 letra inmediatos (mayúsculas y minúsculas)
  matcher.feed('W');
  matcher.feed('s');
  matcher.feed('g');
  matcher.feed('R');
  matcher.feed('L');
  assert.deepEqual(fired.map(x => `${x.kind}:${x.target}`), [
    'tool:wire', 'tool:select', 'place:GND', 'place:R', 'place:L'
  ]);

  // 2 letras: dr, dz, ds, dt, mn, mp, pi, vi, cw (mezclando mayús/minús)
  fired.length = 0;
  for (const seq of [['D', 'r'], ['d', 'Z'], ['D', 'S'], ['d', 't'], ['m', 'N'], ['M', 'p'], ['P', 'i'], ['v', 'I'], ['c', 'W']]) {
    seq.forEach(k => matcher.feed(k));
  }
  assert.deepEqual(fired.map(x => x.target), ['D', 'DZ', 'DS', 'TVS', 'NMOS', 'PMOS', 'TRACE', 'VIA', 'CWURTH']);

  // 3 letras: npn y pnp sin disparar nota/sonda intermedias
  fired.length = 0;
  ['N', 'p', 'N'].forEach(k => matcher.feed(k));
  ['p', 'N', 'p'].forEach(k => matcher.feed(k));
  assert.deepEqual(fired.map(x => x.target), ['NPN', 'PNP']);

  // 1 letra con prefijo compartido: 'n' -> note y 'P' -> probe tras timeout corto
  fired.length = 0;
  matcher.feed('n');
  assert.equal(fired.length, 0);
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(fired.map(x => `${x.kind}:${x.target}`), ['tool:note']);

  fired.length = 0;
  matcher.feed('P');
  assert.equal(fired.length, 0);
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(fired.map(x => `${x.kind}:${x.target}`), ['tool:probe']);

  fired.length = 0;
  matcher.feed('c');
  assert.equal(fired.length, 0);
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(fired.map(x => `${x.kind}:${x.target}`), ['place:C']);

  // Verificar etiquetas en paleta lateral de COMPONENT_DEFS
  assert.equal(COMPONENT_DEFS.GND.shortcut, 'G');
  assert.equal(COMPONENT_DEFS.D.shortcut, 'DR');
  assert.equal(COMPONENT_DEFS.DZ.shortcut, 'DZ');
  assert.equal(COMPONENT_DEFS.DS.shortcut, 'DS');
  assert.equal(COMPONENT_DEFS.TVS.shortcut, 'DT');
  assert.equal(COMPONENT_DEFS.R.shortcut, 'R');
  assert.equal(COMPONENT_DEFS.C.shortcut, 'C');
  assert.equal(COMPONENT_DEFS.L.shortcut, 'L');
  assert.equal(COMPONENT_DEFS.NPN.shortcut, 'NPN');
  assert.equal(COMPONENT_DEFS.PNP.shortcut, 'PNP');
  assert.equal(COMPONENT_DEFS.NMOS.shortcut, 'MN');
  assert.equal(COMPONENT_DEFS.PMOS.shortcut, 'MP');
  assert.equal(COMPONENT_DEFS.TRACE.shortcut, 'PI');
  assert.equal(COMPONENT_DEFS.VIA.shortcut, 'VI');
});

test('Arrastre de wires: cable conectado mantiene pines/uniones T, estira perpendiculares y cable suelto se traslada', () => {
  // 1. Cable conectado horizontal con pin de V1 en un extremo, unión T interior de R1 y esquina vertical w2 al otro extremo
  const v1 = { id: 'c1', type: 'V', name: 'V1', x: -120, y: 0, rotation: 0, props: { wave: 'DC', dc: '10', acMag: '0' } };
  const r1 = { id: 'c2', type: 'R', name: 'R1', x: 0, y: 0, rotation: 90, props: { value: '1k' } };
  const g1 = { id: 'c3', type: 'GND', name: 'GND1', x: -120, y: 60, rotation: 0, props: {} };
  const g2 = { id: 'c4', type: 'GND', name: 'GND2', x: 0, y: 60, rotation: 0, props: {} };
  const c1 = { id: 'c5', type: 'C', name: 'C1', x: 120, y: 40, rotation: 90, props: { value: '100n' } };
  const g3 = { id: 'c6', type: 'GND', name: 'GND3', x: 120, y: 100, rotation: 0, props: {} };
  const startWires = [
    { id: 'w1', x1: -120, y1: -40, x2: 120, y2: -40 },
    { id: 'w2', x1: 120, y1: -40, x2: 120, y2: 0 }
  ];

  // Arrastrar w1 hacia arriba dy = -40 (y = -80): w2 se estira a -80..0, y se añaden puentes en V1 (-120) y R1 (0)
  const { wires: movedWires, effDx, effDy } = computeDragWireUpdate({
    wireId: 'w1', startWires, components: [v1, r1, g1, g2, c1, g3], dx: 20, dy: -40
  });
  assert.equal(effDx, 0);
  assert.equal(effDy, -40);
  assert.ok(movedWires.some(w => w.id === 'w1' && w.y1 === -80 && w.y2 === -80));
  assert.ok(movedWires.some(w => w.id === 'w2' && w.x1 === 120 && w.y1 === -80 && w.y2 === 0));

  APP.spiceModels = {};
  APP.spiceSubckts = {};
  APP.probes = [];
  APP.components = [v1, r1, g1, g2, c1, g3];
  APP.wires = movedWires;
  updateTopologyAndNetlist();
  const ckt = buildCircuitElementsFromSchematic();
  const res = runCircuitAnalysis(ckt, { simType: 'OP', ambientTempC: 27 });
  assert.ok(Math.abs(Math.abs(res.simResult.traces['I(R1)'][0]) - 0.01) < 1e-6);

  // 2. Cable suelto sin conexiones se traslada libremente en X e Y
  const floatRes = computeDragWireUpdate({
    wireId: 'wf', startWires: [{ id: 'wf', x1: 20, y1: 20, x2: 80, y2: 20 }], components: [], dx: 40, dy: -20
  });
  assert.equal(floatRes.wires[0].x1, 60);
  assert.equal(floatRes.wires[0].y1, 0);
  assert.equal(floatRes.wires[0].x2, 120);
  assert.equal(floatRes.wires[0].y2, 0);
});
