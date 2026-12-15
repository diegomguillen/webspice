import test from 'node:test';
import assert from 'node:assert/strict';

import { APP, saveHistory } from '../js/state.js';
import {
  buildSharePayload,
  encodeSharePayload,
  decodeSharePayload,
  buildShareUrl
} from '../js/share-link.js';

test('buildSharePayload excluye notas de esquema y osciloscopio para no inflar enlaces Altium', async () => {
  const baseArgs = {
    view: 'both',
    sim: { type: 'TRAN', tranStop: '5m', tranStep: '10u' },
    components: [{ id: 'c1', type: 'R', name: 'R1', x: 0, y: 0, props: { value: '1k' } }],
    wires: [{ id: 'w1', x1: 0, y1: 0, x2: 40, y2: 0 }],
    probes: [{ id: 'p1', nodeName: 'N001', label: 'Vout', visible: true }],
    title: 'Prueba Altium',
    customLib: ''
  };

  const cleanPayload = buildSharePayload(baseArgs);
  const withNotesAttempt = buildSharePayload({
    ...baseArgs,
    notes: [{ id: 'n1', x: 20, y: 20, text: 'Nota muy larga de esquema '.repeat(20), visible: true }],
    scopeNotes: [{ id: 'sn1', traceKey: 'N001', xVal: 1e-3, text: 'Nota larga osciloscopio '.repeat(20), visible: true }],
    showNotes: true,
    showScopeNotes: true
  });

  assert.equal('notes' in withNotesAttempt, false);
  assert.equal('scopeNotes' in withNotesAttempt, false);
  assert.equal('showNotes' in withNotesAttempt, false);
  assert.equal('showScopeNotes' in withNotesAttempt, false);

  const tokClean = await encodeSharePayload(cleanPayload);
  const tokAttempt = await encodeSharePayload(withNotesAttempt);
  assert.equal(tokClean, tokAttempt);

  const urlClean = buildShareUrl('https://ejemplo.github.io/webspice/', tokClean);
  const urlAttempt = buildShareUrl('https://ejemplo.github.io/webspice/', tokAttempt);
  assert.equal(urlClean.length, urlAttempt.length);

  const decoded = await decodeSharePayload(tokAttempt);
  assert.equal(decoded.notes, undefined);
  assert.equal(decoded.scopeNotes, undefined);
});

test('APP.notes, APP.scopeNotes y saveHistory guardan notas y su estado de visibilidad', () => {
  APP.history = [];
  APP.components = [{ id: 'c1', type: 'R', name: 'R1', x: 0, y: 0, props: { value: '1k' } }];
  APP.wires = [];
  APP.probes = [{ id: 'p1', traceKey: 'N001', nodeName: 'N001', label: 'Vout', visible: true }];
  APP.notes = [{ id: 'note_1', x: 40, y: -40, text: 'Revisar R1', color: '#fde047', visible: true }];
  APP.scopeNotes = [{ id: 'snote_1', probeId: 'p1', traceKey: 'N001', xVal: 0.002, text: 'Pico en 2ms', color: '#00e5ff', visible: false }];
  APP.showNotes = true;
  APP.showScopeNotes = false;

  saveHistory();
  assert.equal(APP.history.length, 1);
  const snap = JSON.parse(APP.history[0]);
  assert.equal(snap.notes.length, 1);
  assert.equal(snap.notes[0].text, 'Revisar R1');
  assert.equal(snap.scopeNotes.length, 1);
  assert.equal(snap.scopeNotes[0].xVal, 0.002);
  assert.equal(snap.scopeNotes[0].visible, false);

  const jsonExport = JSON.parse(JSON.stringify({
    app: 'WebSPICE Lab',
    components: APP.components,
    wires: APP.wires,
    probes: APP.probes,
    notes: APP.notes,
    scopeNotes: APP.scopeNotes,
    showNotes: APP.showNotes,
    showScopeNotes: APP.showScopeNotes
  }));
  assert.equal(jsonExport.notes[0].text, 'Revisar R1');
  assert.equal(jsonExport.scopeNotes[0].traceKey, 'N001');
  assert.equal(jsonExport.showNotes, true);
  assert.equal(jsonExport.showScopeNotes, false);
});
