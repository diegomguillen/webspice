// ============================================================================
// RENDERIZADO DE ESQUEMÁTICO Y SÍMBOLOS ELECTRÓNICOS EN CANVAS
// ============================================================================

import { GRID_SIZE, pointKey, isPointOnSegment, formatSI, getProbeBadgeBounds } from './utils.js';
import { APP, getAmbientTempC } from './state.js';
import { COMPONENT_DEFS, getSubcktLocalPins, getComponentWorldPins, computePcbTraceElectricals, computePcbViaElectricals } from './components.js';
import { resolveWurthCapFromProps } from './wurth-caps.js';
import { applyModelToComponent } from './spice-parser.js';

export const schemCanvas = document.getElementById('schematicCanvas');
export const schemCtx = schemCanvas.getContext('2d');

export function screenToWorld(sx, sy) {
  return {
    x: (sx - APP.camera.x) / APP.camera.zoom,
    y: (sy - APP.camera.y) / APP.camera.zoom
  };
}

export function snapToGrid(val) {
  return Math.round(val / GRID_SIZE) * GRID_SIZE;
}

export function drawComponentSymbol(ctx, comp, isSelected = false, isGhost = false) {
  const def = COMPONENT_DEFS[comp.type];
  if (!def) return;
  const strokeColor = isGhost ? 'rgba(0, 229, 255, 0.55)' : (isSelected ? '#00e5ff' : def.color);

  ctx.save();
  ctx.translate(comp.x, comp.y);
  ctx.scale(comp.flipX ? -1 : 1, comp.flipY ? -1 : 1);
  ctx.rotate(((comp.rotation || 0) * Math.PI) / 180);
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = strokeColor;
  ctx.lineWidth = isSelected ? 2.4 : 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (comp.type) {
    case 'GND':
      ctx.beginPath();
      ctx.moveTo(0, -20); ctx.lineTo(0, 0);
      ctx.moveTo(-14, 0); ctx.lineTo(14, 0);
      ctx.moveTo(-9, 6); ctx.lineTo(9, 6);
      ctx.moveTo(-4, 12); ctx.lineTo(4, 12);
      ctx.stroke();
      break;

    case 'V':
    case 'VAC':
    case 'VPULSE':
      ctx.beginPath();
      ctx.moveTo(0, -40); ctx.lineTo(0, -20);
      ctx.moveTo(0, 20); ctx.lineTo(0, 40);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fillStyle = '#0b0e14';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-4, -10); ctx.lineTo(4, -10);
      ctx.moveTo(0, -14); ctx.lineTo(0, -6);
      ctx.stroke();
      if (comp.type === 'VAC') {
        ctx.beginPath();
        ctx.moveTo(-9, 4);
        ctx.bezierCurveTo(-5, -3, -1, -3, 0, 4);
        ctx.bezierCurveTo(1, 11, 5, 11, 9, 4);
        ctx.stroke();
      } else if (comp.type === 'VPULSE') {
        ctx.beginPath();
        ctx.moveTo(-9, 8); ctx.lineTo(-4, 8); ctx.lineTo(-4, 0);
        ctx.lineTo(4, 0); ctx.lineTo(4, 8); ctx.lineTo(9, 8);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(-4, 10); ctx.lineTo(4, 10);
        ctx.stroke();
      }
      break;

    case 'V1P':
      ctx.beginPath();
      ctx.moveTo(0, 20); ctx.lineTo(0, 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -10, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#0b0e14';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-4, -10); ctx.lineTo(4, -10);
      ctx.moveTo(0, -14); ctx.lineTo(0, -6);
      ctx.stroke();
      break;

    case 'ELOAD':
      ctx.beginPath();
      ctx.moveTo(0, -40); ctx.lineTo(0, -18);
      ctx.moveTo(0, 18); ctx.lineTo(0, 40);
      ctx.stroke();
      ctx.fillStyle = strokeColor + '22';
      ctx.beginPath();
      ctx.roundRect(-16, -18, 32, 36, 4);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -10); ctx.lineTo(0, 10);
      ctx.moveTo(-5, 4); ctx.lineTo(0, 11); ctx.lineTo(5, 4);
      ctx.stroke();
      break;

    case 'ELOAD_CSV': {
      const hasCsv = Boolean(comp.props?.csvRaw && String(comp.props.csvRaw).trim());
      ctx.beginPath();
      ctx.moveTo(0, -40); ctx.lineTo(0, -18);
      ctx.moveTo(0, 18); ctx.lineTo(0, 40);
      ctx.stroke();
      ctx.save();
      if (!hasCsv) {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = isSelected ? '#00e5ff' : '#f59e0b';
      }
      ctx.fillStyle = strokeColor + '22';
      ctx.beginPath();
      ctx.roundRect(-18, -18, 36, 36, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      // Flecha de carga pasiva a la izquierda + perfil de onda a la derecha
      ctx.beginPath();
      ctx.moveTo(-9, -11); ctx.lineTo(-9, 6);
      ctx.moveTo(-13, 1); ctx.lineTo(-9, 7); ctx.lineTo(-5, 1);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-1, 2);
      ctx.lineTo(3, -6);
      ctx.lineTo(6, 1);
      ctx.lineTo(10, -4);
      ctx.lineTo(14, 2);
      ctx.stroke();
      ctx.save();
      ctx.font = '700 7px "JetBrains Mono", monospace';
      ctx.fillStyle = hasCsv ? '#fed7aa' : '#fbbf24';
      ctx.textAlign = 'center';
      ctx.fillText('CSV', 0, 15);
      ctx.restore();
      break;
    }

    case 'I':
      ctx.beginPath();
      ctx.moveTo(0, -40); ctx.lineTo(0, -20);
      ctx.moveTo(0, 20); ctx.lineTo(0, 40);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fillStyle = '#0b0e14';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -10); ctx.lineTo(0, 10);
      ctx.moveTo(-5, 4); ctx.lineTo(0, 11); ctx.lineTo(5, 4);
      ctx.stroke();
      break;

    case 'VCSV':
    case 'ICSV': {
      const hasCsv = Boolean(comp.props?.csvRaw && String(comp.props.csvRaw).trim());
      ctx.beginPath();
      ctx.moveTo(0, -40); ctx.lineTo(0, -20);
      ctx.moveTo(0, 20); ctx.lineTo(0, 40);
      ctx.stroke();
      ctx.save();
      if (!hasCsv) {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = isSelected ? '#00e5ff' : '#f59e0b';
      }
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fillStyle = '#0b0e14';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      if (comp.type === 'VCSV') {
        ctx.beginPath();
        ctx.moveTo(-3.5, -12); ctx.lineTo(3.5, -12);
        ctx.moveTo(0, -15.5); ctx.lineTo(0, -8.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-11, 4);
        ctx.lineTo(-6, 4);
        ctx.lineTo(-3, -4);
        ctx.lineTo(1, 6);
        ctx.lineTo(5, -2);
        ctx.lineTo(11, 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(-7, -11); ctx.lineTo(-7, 9);
        ctx.moveTo(-11, 4); ctx.lineTo(-7, 10); ctx.lineTo(-3, 4);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, 5);
        ctx.lineTo(3, -5);
        ctx.lineTo(6, 3);
        ctx.lineTo(10, -2);
        ctx.lineTo(13, 2);
        ctx.stroke();
      }
      ctx.save();
      ctx.font = '700 7px "JetBrains Mono", monospace';
      ctx.fillStyle = hasCsv ? '#94a3b8' : '#fbbf24';
      ctx.textAlign = 'center';
      ctx.fillText('CSV', 0, 16);
      ctx.restore();
      break;
    }

    case 'R':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-24, 0);
      ctx.lineTo(-20, -8); ctx.lineTo(-12, 8); ctx.lineTo(-4, -8);
      ctx.lineTo(4, 8); ctx.lineTo(12, -8); ctx.lineTo(20, 8);
      ctx.lineTo(24, 0); ctx.lineTo(40, 0);
      ctx.stroke();
      break;

    case 'NTC':
    case 'PTC':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-20, 0);
      ctx.moveTo(20, 0); ctx.lineTo(40, 0);
      ctx.stroke();
      ctx.fillStyle = strokeColor + '1f';
      ctx.beginPath();
      ctx.rect(-20, -8, 40, 16);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-22, 13); ctx.lineTo(-16, 13); ctx.lineTo(16, -13); ctx.lineTo(22, -13);
      ctx.stroke();
      ctx.font = 'bold 8px "JetBrains Mono", monospace';
      ctx.fillStyle = strokeColor;
      ctx.fillText(comp.type === 'NTC' ? '-t°' : '+t°', 12, 16);
      break;

    case 'PPTC':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-20, 0);
      ctx.moveTo(20, 0); ctx.lineTo(40, 0);
      ctx.stroke();
      ctx.fillStyle = strokeColor + '1f';
      ctx.beginPath();
      ctx.roundRect(-20, -9, 40, 18, 3);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-20, 0); ctx.lineTo(20, 0);
      ctx.moveTo(-16, 13); ctx.lineTo(-10, 13); ctx.lineTo(10, -13); ctx.lineTo(17, -13);
      ctx.stroke();
      ctx.font = 'bold 7px "JetBrains Mono", monospace';
      ctx.fillStyle = strokeColor;
      ctx.fillText('PTC', 6, 16);
      break;

    case 'C':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-5, 0);
      ctx.moveTo(5, 0); ctx.lineTo(40, 0);
      ctx.moveTo(-5, -14); ctx.lineTo(-5, 14);
      ctx.moveTo(5, -14); ctx.lineTo(5, 14);
      ctx.stroke();
      break;

    case 'CWURTH': {
      const wCap = resolveWurthCapFromProps(comp.props);
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-5, 0);
      ctx.moveTo(5, 0); ctx.lineTo(40, 0);
      // Placa izquierda (recta; polo + si es polarizado)
      ctx.moveTo(-5, -14); ctx.lineTo(-5, 14);
      if (wCap?.polarized) {
        // Placa derecha curvada (símbolo polarizado electrolítico/polímero/supercap)
        ctx.moveTo(8, -14);
        ctx.quadraticCurveTo(2, 0, 8, 14);
      } else {
        ctx.moveTo(5, -14); ctx.lineTo(5, 14);
      }
      ctx.stroke();
      if (wCap?.polarized) {
        ctx.beginPath();
        ctx.moveTo(-17, -10); ctx.lineTo(-11, -10);
        ctx.moveTo(-14, -13); ctx.lineTo(-14, -7);
        ctx.stroke();
      }
      // Pequeña marca W distintiva de Würth
      ctx.save();
      ctx.font = '800 8px "JetBrains Mono", monospace';
      ctx.fillStyle = isSelected ? '#00e5ff' : '#f43f5e';
      ctx.textAlign = 'center';
      ctx.fillText('W', 15, -9);
      ctx.restore();
      break;
    }

    case 'L':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-24, 0);
      for (let i = 0; i < 4; i++) {
        ctx.arc(-18 + i * 12, 0, 6, Math.PI, 0, false);
      }
      ctx.lineTo(40, 0);
      ctx.stroke();
      break;

    case 'TRACE':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-20, 0);
      ctx.moveTo(20, 0); ctx.lineTo(40, 0);
      ctx.stroke();
      ctx.fillStyle = strokeColor + '22';
      ctx.beginPath();
      ctx.rect(-20, -7, 40, 14);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-17, -4); ctx.lineTo(17, -4);
      ctx.moveTo(-17, 4); ctx.lineTo(17, 4);
      ctx.stroke();
      break;

    case 'VIA': {
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-14, 0);
      ctx.moveTo(14, 0); ctx.lineTo(40, 0);
      ctx.stroke();
      ctx.fillStyle = strokeColor + '2a';
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0b0e14';
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const viaCount = Math.max(1, Math.round(Number(comp.props?.count) || 1));
      if (viaCount > 1) {
        ctx.font = 'bold 8px "JetBrains Mono", monospace';
        ctx.fillStyle = strokeColor;
        ctx.fillText(`×${viaCount}`, 15, -10);
      }
      break;
    }

    case 'XFMR':
      ctx.beginPath();
      ctx.moveTo(-40, -20); ctx.lineTo(-16, -20);
      ctx.moveTo(-40, 20); ctx.lineTo(-16, 20);
      for (let i = 0; i < 4; i++) {
        ctx.moveTo(-16, -20 + i * 10);
        ctx.arc(-16, -15 + i * 10, 5, -Math.PI / 2, Math.PI / 2, false);
      }
      ctx.moveTo(40, -20); ctx.lineTo(16, -20);
      ctx.moveTo(40, 20); ctx.lineTo(16, 20);
      for (let i = 0; i < 4; i++) {
        ctx.moveTo(16, -20 + i * 10);
        ctx.arc(16, -15 + i * 10, 5, -Math.PI / 2, Math.PI / 2, true);
      }
      ctx.moveTo(-3, -22); ctx.lineTo(-3, 22);
      ctx.moveTo(3, -22); ctx.lineTo(3, 22);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-23, -14, 2, 0, Math.PI * 2);
      ctx.arc(23, -14, 2, 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.fill();
      break;

    case 'SW':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-14, 0);
      ctx.moveTo(14, 0); ctx.lineTo(40, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-14, 0, 3, 0, Math.PI * 2);
      ctx.arc(14, 0, 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      if (comp.props?.state === 'CLOSED') ctx.lineTo(12, 0);
      else ctx.lineTo(10, -13);
      ctx.stroke();
      break;

    case 'D':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-10, 0);
      ctx.moveTo(10, 0); ctx.lineTo(40, 0);
      ctx.moveTo(10, -12); ctx.lineTo(10, 12);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-10, -12); ctx.lineTo(10, 0); ctx.lineTo(-10, 12); ctx.closePath();
      ctx.fillStyle = strokeColor + '33';
      ctx.fill();
      ctx.stroke();
      break;

    case 'DZ':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-10, 0);
      ctx.moveTo(10, 0); ctx.lineTo(40, 0);
      ctx.moveTo(4, -15); ctx.lineTo(10, -11); ctx.lineTo(10, 11); ctx.lineTo(16, 15);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-10, -12); ctx.lineTo(10, 0); ctx.lineTo(-10, 12); ctx.closePath();
      ctx.fillStyle = strokeColor + '33';
      ctx.fill();
      ctx.stroke();
      break;

    case 'DS':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-10, 0);
      ctx.moveTo(10, 0); ctx.lineTo(40, 0);
      ctx.moveTo(5, -8); ctx.lineTo(5, -13); ctx.lineTo(10, -13);
      ctx.lineTo(10, 13); ctx.lineTo(15, 13); ctx.lineTo(15, 8);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-10, -12); ctx.lineTo(10, 0); ctx.lineTo(-10, 12); ctx.closePath();
      ctx.fillStyle = strokeColor + '33';
      ctx.fill();
      ctx.stroke();
      break;

    case 'TVS':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-15, 0);
      ctx.moveTo(15, 0); ctx.lineTo(40, 0);
      ctx.moveTo(-4, -14); ctx.lineTo(0, -10); ctx.lineTo(0, 10); ctx.lineTo(4, 14);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-15, -10); ctx.lineTo(0, 0); ctx.lineTo(-15, 10); ctx.closePath();
      ctx.fillStyle = strokeColor + '33';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(15, -10); ctx.lineTo(0, 0); ctx.lineTo(15, 10); ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;

    case 'NPN':
    case 'PNP':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-10, 0);
      ctx.moveTo(-10, -16); ctx.lineTo(-10, 16);
      ctx.moveTo(-10, -7); ctx.lineTo(20, -24); ctx.lineTo(20, -40);
      ctx.moveTo(-10, 7); ctx.lineTo(20, 24); ctx.lineTo(20, 40);
      ctx.stroke();
      ctx.beginPath();
      if (comp.type === 'NPN') {
        ctx.moveTo(14, 21); ctx.lineTo(6, 20); ctx.lineTo(10, 13);
      } else {
        ctx.moveTo(-4, -10); ctx.lineTo(4, -11); ctx.lineTo(0, -18);
      }
      ctx.fillStyle = strokeColor;
      ctx.fill();
      break;

    case 'NMOS':
    case 'PMOS':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-14, 0);
      ctx.moveTo(-14, -16); ctx.lineTo(-14, 16);
      ctx.moveTo(-8, -17); ctx.lineTo(-8, -7);
      ctx.moveTo(-8, -4); ctx.lineTo(-8, 4);
      ctx.moveTo(-8, 7); ctx.lineTo(-8, 17);
      if (comp.type === 'NMOS') {
        ctx.moveTo(-8, -12); ctx.lineTo(20, -12); ctx.lineTo(20, -40);
        ctx.moveTo(-8, 12); ctx.lineTo(20, 12); ctx.lineTo(20, 40);
        ctx.moveTo(-8, 0); ctx.lineTo(20, 0); ctx.lineTo(20, 12);
      } else {
        ctx.moveTo(-8, -12); ctx.lineTo(20, -12); ctx.lineTo(20, -40);
        ctx.moveTo(-8, 12); ctx.lineTo(20, 12); ctx.lineTo(20, 40);
        ctx.moveTo(-8, 0); ctx.lineTo(20, 0); ctx.lineTo(20, -12);
      }
      ctx.stroke();
      ctx.beginPath();
      if (comp.type === 'NMOS') {
        ctx.moveTo(-6, 0); ctx.lineTo(3, -4); ctx.lineTo(3, 4);
      } else {
        ctx.moveTo(6, 0); ctx.lineTo(-3, -4); ctx.lineTo(-3, 4);
      }
      ctx.fillStyle = strokeColor;
      ctx.fill();
      break;

    case 'OPAMP':
    case 'OPAMP5':
      ctx.beginPath();
      ctx.moveTo(-40, -20); ctx.lineTo(-22, -20);
      ctx.moveTo(-40, 20); ctx.lineTo(-22, 20);
      ctx.moveTo(22, 0); ctx.lineTo(40, 0);
      if (comp.type === 'OPAMP5') {
        ctx.moveTo(0, -40); ctx.lineTo(0, -15);
        ctx.moveTo(0, 40); ctx.lineTo(0, 15);
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-22, -30); ctx.lineTo(22, 0); ctx.lineTo(-22, 30); ctx.closePath();
      ctx.fillStyle = strokeColor + '22';
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-17, -14); ctx.lineTo(-11, -14);
      ctx.moveTo(-14, -17); ctx.lineTo(-14, -11);
      ctx.moveTo(-17, 14); ctx.lineTo(-11, 14);
      ctx.stroke();
      if (comp.type === 'OPAMP5') {
        ctx.font = 'bold 8px "JetBrains Mono", monospace';
        ctx.fillStyle = '#38bdf8';
        ctx.fillText('V+', 3, -27);
        ctx.fillStyle = '#94a3b8';
        ctx.fillText('V-', 3, 33);
      }
      break;

    case 'VREG':
      ctx.beginPath();
      ctx.moveTo(-40, 0); ctx.lineTo(-24, 0);
      ctx.moveTo(24, 0); ctx.lineTo(40, 0);
      ctx.moveTo(0, 20); ctx.lineTo(0, 40);
      ctx.stroke();
      ctx.fillStyle = strokeColor + '20';
      ctx.beginPath();
      ctx.roundRect(-24, -20, 48, 40, 5);
      ctx.fill();
      ctx.stroke();
      ctx.font = 'bold 8px "JetBrains Mono", monospace';
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('IN', -20, 3);
      ctx.fillStyle = '#34d399';
      ctx.fillText('OUT', 5, 3);
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('GND', -8, 16);
      break;

    case 'PORT':
      ctx.beginPath();
      ctx.moveTo(8, 0); ctx.lineTo(20, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-22, -9); ctx.lineTo(4, -9); ctx.lineTo(12, 0); ctx.lineTo(4, 9); ctx.lineTo(-22, 9); ctx.closePath();
      ctx.fillStyle = strokeColor + '28';
      ctx.fill();
      ctx.stroke();
      break;

    case 'SUBCKT': {
      const pins = getSubcktLocalPins(comp);
      const leftPins = pins.filter(p => p.x < 0);
      const rightPins = pins.filter(p => p.x > 0);
      const rows = Math.max(leftPins.length, rightPins.length, 1);
      const hh = Math.max(22, rows * 20);
      ctx.beginPath();
      for (const p of pins) {
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x < 0 ? -24 : 24, p.y);
      }
      ctx.stroke();
      ctx.fillStyle = strokeColor + '1c';
      ctx.strokeStyle = strokeColor;
      ctx.beginPath();
      ctx.roundRect(-24, -hh, 48, hh * 2, 5);
      ctx.fill();
      ctx.stroke();
      ctx.font = 'bold 8px "JetBrains Mono", monospace';
      ctx.fillStyle = '#cbd5e1';
      for (const p of pins) {
        ctx.textAlign = p.x < 0 ? 'left' : 'right';
        ctx.fillText(String(p.name).slice(0, 4), p.x < 0 ? -20 : 20, p.y + 3);
      }
      ctx.textAlign = 'left';
      break;
    }
  }

  ctx.restore();

  if (!isGhost) {
    const pins = getComponentWorldPins(comp);
    for (const p of pins) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#00e5ff';
      ctx.fill();
    }
  }

  if (comp.type !== 'GND') {
    ctx.save();
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillStyle = isSelected ? '#00e5ff' : '#e2e8f0';
    const isVert = (comp.rotation % 180) !== 0 || ['V', 'VAC', 'VPULSE', 'V1P', 'VCSV', 'I', 'ICSV', 'ELOAD', 'ELOAD_CSV', 'NPN', 'PNP', 'NMOS', 'PMOS'].includes(comp.type);
    const lx = isVert ? comp.x + 26 : ((comp.type === 'OPAMP5' || comp.type === 'VREG') ? comp.x + 14 : comp.x - 16);
    const ly = isVert ? comp.y - 6 : ((comp.type === 'OPAMP5' || comp.type === 'VREG') ? comp.y - 26 : comp.y - 18);
    ctx.fillText(comp.name, lx, ly);

    let valLabel = '';
    const pr = comp.props || {};
    if (['R', 'C'].includes(comp.type)) valLabel = pr.value;
    else if (comp.type === 'CWURTH') {
      const wCap = resolveWurthCapFromProps(pr);
      const shortSer = String(wCap.series || 'WCAP').replace(/^WCAP-/, '');
      valLabel = `${wCap.cLabel.replace(/\s+/g, '')} ${shortSer} (${wCap.mpn})`;
    }
    else if (comp.type === 'L') valLabel = `${String(pr.value || '').replace(/H$/i, '')}H (${pr.model})`;
    else if (comp.type === 'TRACE') {
      const eTr = computePcbTraceElectricals(pr, getAmbientTempC());
      valLabel = `${eTr.lengthMm}×${eTr.widthMm}mm (${formatSI(eTr.lH, 'H', 1)}, ${formatSI(eTr.rTemp, 'Ω', 1)})`;
    } else if (comp.type === 'VIA') {
      const eVia = computePcbViaElectricals(pr, getAmbientTempC());
      const nPrefix = eVia.count > 1 ? `×${eVia.count} ` : '';
      valLabel = `${nPrefix}Ø${eVia.drillMm}mm (${formatSI(eVia.lH, 'H', 1)})`;
    }
    else if (comp.type === 'XFMR') valLabel = `${pr.model} (K=${pr.k})`;
    else if (comp.type === 'V' || comp.type === 'V1P') valLabel = pr.wave === 'SIN' ? `${pr.sinAmp}V~` : pr.wave === 'PULSE' ? `PUL ${pr.pulseV2}V` : `${String(pr.dc || '').replace(/V$/i, '')}V`;
    else if (comp.type === 'ELOAD') {
      if (pr.mode === 'CC') valLabel = `CC ${pr.iSet}A`;
      else if (pr.mode === 'CR') valLabel = `CR ${pr.rSet}Ω`;
      else if (pr.mode === 'CP') valLabel = `CP ${pr.pSet}W`;
      else valLabel = `${pr.mode} (${pr.i0})`;
    }
    else if (comp.type === 'ELOAD_CSV') {
      const hasCsv = Boolean(pr.csvRaw && String(pr.csvRaw).trim());
      const tagMap = { CSV_CC: 'I(t)', CSV_CP: 'P(t)', CSV_CR: 'R(t)', CSV_IV: 'I(V)' };
      const tag = tagMap[pr.mode] || 'I(t)';
      if (hasCsv) {
        valLabel = pr.csvFile ? `${tag} ${pr.csvFile}` : `${tag} CSV`;
      } else {
        valLabel = pr.csvFile ? `⚠ Cargar: ${pr.csvFile}` : `⚠ ${tag} Sin CSV`;
      }
    }
    else if (comp.type === 'VAC') valLabel = `${String(pr.sinAmp || '').replace(/V$/i, '')}V @ ${String(pr.sinFreq || '').replace(/Hz$/i, '')}Hz`;
    else if (comp.type === 'VPULSE') valLabel = `PUL ${String(pr.pulseV2 || '').replace(/V$/i, '')}V @ ${String(pr.pulseFreq || '').replace(/Hz$/i, '')}Hz`;
    else if (comp.type === 'I') valLabel = `${String(pr.dc || '').replace(/A$/i, '')}A`;
    else if (comp.type === 'VCSV' || comp.type === 'ICSV') {
      const hasCsv = Boolean(pr.csvRaw && String(pr.csvRaw).trim());
      if (hasCsv) {
        valLabel = pr.csvFile ? `CSV: ${pr.csvFile}` : 'CSV cargado';
      } else {
        valLabel = pr.csvFile ? `⚠ Cargar: ${pr.csvFile}` : '⚠ Sin CSV';
      }
    }
    else if (['D', 'DS', 'NPN', 'PNP', 'NMOS', 'PMOS', 'OPAMP', 'OPAMP5', 'SUBCKT'].includes(comp.type)) valLabel = pr.model;
    else if (comp.type === 'VREG') valLabel = `${pr.model || '7805'} (${pr.vOut || '5'}V)`;
    else if (comp.type === 'NTC') valLabel = `${pr.model || 'NTC'} (${pr.r25 || '10k'})`;
    else if (comp.type === 'PTC') valLabel = `${pr.model || 'PTC'} (${pr.r25 || '1k'} @ ${pr.ts || '80'}°C)`;
    else if (comp.type === 'PPTC') valLabel = `${pr.model || 'PPTC'} (${pr.ih || '0.75'}A/${pr.it || '1.5'}A)`;
    else if (comp.type === 'DZ') valLabel = `${pr.model} (${pr.bv}V)`;
    else if (comp.type === 'TVS') valLabel = `${pr.model} (±${pr.bv}V)`;
    else if (comp.type === 'SW') valLabel = pr.state === 'CLOSED' ? 'ON' : 'OFF';

    if (valLabel) {
      ctx.font = '400 10px "JetBrains Mono", monospace';
      const missingCsv = (comp.type === 'VCSV' || comp.type === 'ICSV' || comp.type === 'ELOAD_CSV') && !(pr.csvRaw && String(pr.csvRaw).trim());
      ctx.fillStyle = missingCsv ? '#fbbf24' : '#94a3b8';
      const valX = (!isVert && ['TRACE', 'VIA'].includes(comp.type)) ? comp.x - 36 : lx;
      const valY = (!isVert && ['TRACE', 'VIA'].includes(comp.type)) ? comp.y + 22 : ly + 13;
      ctx.fillText(valLabel, valX, valY);
    }
    ctx.restore();
  }
}

export function renderSchematic() {
  const rect = schemCanvas.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;
  schemCtx.clearRect(0, 0, w, h);

  schemCtx.save();
  schemCtx.translate(APP.camera.x, APP.camera.y);
  schemCtx.scale(APP.camera.zoom, APP.camera.zoom);

  const startX = Math.floor((-APP.camera.x / APP.camera.zoom) / GRID_SIZE) * GRID_SIZE;
  const endX = startX + w / APP.camera.zoom + GRID_SIZE * 2;
  const startY = Math.floor((-APP.camera.y / APP.camera.zoom) / GRID_SIZE) * GRID_SIZE;
  const endY = startY + h / APP.camera.zoom + GRID_SIZE * 2;

  schemCtx.strokeStyle = 'rgba(35, 45, 66, 0.45)';
  schemCtx.lineWidth = 1 / APP.camera.zoom;
  schemCtx.beginPath();
  for (let gx = startX; gx <= endX; gx += GRID_SIZE) {
    schemCtx.moveTo(gx, startY);
    schemCtx.lineTo(gx, endY);
  }
  for (let gy = startY; gy <= endY; gy += GRID_SIZE) {
    schemCtx.moveTo(startX, gy);
    schemCtx.lineTo(endX, gy);
  }
  schemCtx.stroke();

  for (const wire of APP.wires) {
    const isSel = APP.selectedType === 'wire' && APP.selectedId === wire.id;
    schemCtx.strokeStyle = isSel ? '#00e5ff' : '#10b981';
    schemCtx.lineWidth = isSel ? 3 : 2;
    schemCtx.beginPath();
    schemCtx.moveTo(wire.x1, wire.y1);
    schemCtx.lineTo(wire.x2, wire.y2);
    schemCtx.stroke();
  }

  const pointDegree = {};
  const incPt = (x, y) => {
    const k = pointKey(x, y);
    pointDegree[k] = (pointDegree[k] || 0) + 1;
  };
  for (const w of APP.wires) {
    incPt(w.x1, w.y1);
    incPt(w.x2, w.y2);
  }
  for (const c of APP.components) {
    for (const p of getComponentWorldPins(c)) incPt(p.x, p.y);
  }
  for (const k of Object.keys(pointDegree)) {
    const [px, py] = k.split(',').map(Number);
    for (const w of APP.wires) {
      if ((px !== w.x1 || py !== w.y1) && (px !== w.x2 || py !== w.y2) && isPointOnSegment(px, py, w.x1, w.y1, w.x2, w.y2)) {
        pointDegree[k] += 2;
      }
    }
  }
  schemCtx.fillStyle = '#10b981';
  for (const [k, deg] of Object.entries(pointDegree)) {
    if (deg >= 3) {
      const [px, py] = k.split(',').map(Number);
      schemCtx.beginPath();
      schemCtx.arc(px, py, 3.6, 0, Math.PI * 2);
      schemCtx.fill();
    }
  }

  if (APP.tool === 'wire' && APP.wireStart && APP.wirePreviewEnd) {
    schemCtx.strokeStyle = 'rgba(16, 185, 129, 0.7)';
    schemCtx.setLineDash([5, 4]);
    schemCtx.lineWidth = 2;
    schemCtx.beginPath();
    schemCtx.moveTo(APP.wireStart.x, APP.wireStart.y);
    schemCtx.lineTo(APP.wirePreviewEnd.x, APP.wireStart.y);
    schemCtx.lineTo(APP.wirePreviewEnd.x, APP.wirePreviewEnd.y);
    schemCtx.stroke();
    schemCtx.setLineDash([]);
  }

  for (const comp of APP.components) {
    const isSel = APP.selectedType === 'comp' && APP.selectedId === comp.id;
    drawComponentSymbol(schemCtx, comp, isSel, false);
  }

  if (APP.tool === 'place' && APP.placeType) {
    const ghostComp = {
      type: APP.placeType,
      x: APP.mouseWorld.x,
      y: APP.mouseWorld.y,
      rotation: APP.placeRotation,
      flipX: APP.placeFlipX,
      flipY: APP.placeFlipY,
      name: '',
      props: JSON.parse(JSON.stringify(COMPONENT_DEFS[APP.placeType].defaultProps))
    };
    if (APP.placeModel) {
      applyModelToComponent(ghostComp, APP.placeModel);
      if (APP.placeType === 'SUBCKT' && APP.spiceSubckts[APP.placeModel]) {
        ghostComp.props.pins = [...APP.spiceSubckts[APP.placeModel].pins];
      }
    }
    drawComponentSymbol(schemCtx, ghostComp, false, true);
  }

  if (APP.showNotes !== false && Array.isArray(APP.notes)) {
    for (const note of APP.notes) {
      if (note.visible === false) continue;
      const isSelNote = APP.selectedType === 'note' && APP.selectedId === note.id;
      const bounds = getSchematicNoteBounds(note, schemCtx);
      const col = note.color || '#fde047';
      schemCtx.save();
      schemCtx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      schemCtx.strokeStyle = isSelNote ? '#ffffff' : col;
      schemCtx.lineWidth = isSelNote ? 2 : 1.2;
      schemCtx.beginPath();
      schemCtx.roundRect(bounds.x, bounds.y, bounds.w, bounds.h, 6);
      schemCtx.fill();
      schemCtx.stroke();

      schemCtx.fillStyle = col;
      schemCtx.beginPath();
      schemCtx.roundRect(bounds.x, bounds.y, 4, bounds.h, [6, 0, 0, 6]);
      schemCtx.fill();

      schemCtx.font = '500 11px "Inter", system-ui, sans-serif';
      schemCtx.fillStyle = '#f8fafc';
      bounds.lines.forEach((line, idx) => {
        schemCtx.fillText(line, bounds.x + 11, bounds.y + 17 + idx * bounds.lineH, bounds.w - 16);
      });
      schemCtx.restore();
    }
  }

  for (const pr of APP.probes) {
    if (pr.kind === 'M') continue;
    const isSelProbe = APP.selectedType === 'probe' && APP.selectedId === pr.id;
    const b = getProbeBadgeBounds(pr, schemCtx);
    const dx = b.x - pr.x;
    const dy = b.y - pr.y;
    const movedAway = Math.hypot(dx - 6, dy + 22) > 6;

    schemCtx.save();
    schemCtx.globalAlpha = pr.visible ? 1 : 0.35;

    if (movedAway) {
      const cx = Math.max(b.x, Math.min(pr.x, b.x + b.w));
      const cy = Math.max(b.y, Math.min(pr.y, b.y + b.h));
      schemCtx.strokeStyle = pr.color;
      schemCtx.lineWidth = 1;
      schemCtx.setLineDash([3, 3]);
      schemCtx.beginPath();
      schemCtx.moveTo(pr.x, pr.y);
      schemCtx.lineTo(cx, cy);
      schemCtx.stroke();
      schemCtx.setLineDash([]);
    }

    schemCtx.translate(pr.x, pr.y);
    schemCtx.fillStyle = pr.color;
    schemCtx.strokeStyle = isSelProbe ? '#ffffff' : '#06090f';
    schemCtx.lineWidth = isSelProbe ? 2.5 : 1.5;
    schemCtx.beginPath();
    schemCtx.arc(0, 0, isSelProbe ? 6.5 : 5, 0, Math.PI * 2);
    schemCtx.fill();
    schemCtx.stroke();

    schemCtx.font = 'bold 10px "JetBrains Mono", monospace';
    schemCtx.fillStyle = 'rgba(11, 14, 20, 0.9)';
    schemCtx.strokeStyle = isSelProbe ? '#ffffff' : pr.color;
    schemCtx.lineWidth = isSelProbe ? 1.6 : 1.2;
    schemCtx.beginPath();
    schemCtx.roundRect(dx, dy, b.w, b.h, 4);
    schemCtx.fill();
    schemCtx.stroke();
    schemCtx.fillStyle = pr.color;
    schemCtx.fillText(b.text, dx + 5, dy + 11);
    schemCtx.restore();
  }

  if (APP.hoveredProbe) {
    const hp = APP.hoveredProbe;
    schemCtx.save();
    schemCtx.translate(hp.x, hp.y);
    const invZ = 1 / Math.max(0.5, APP.camera.zoom);
    schemCtx.scale(invZ, invZ);
    schemCtx.font = 'bold 11px "JetBrains Mono", monospace';
    const tw = schemCtx.measureText(hp.text).width + 14;
    schemCtx.fillStyle = 'rgba(11, 14, 20, 0.95)';
    schemCtx.strokeStyle = hp.color || '#f59e0b';
    schemCtx.lineWidth = 1.4;
    schemCtx.beginPath();
    schemCtx.roundRect(12, -26, tw, 20, 5);
    schemCtx.fill();
    schemCtx.stroke();
    schemCtx.fillStyle = hp.color || '#fcd34d';
    schemCtx.fillText(hp.text, 19, -12);
    schemCtx.restore();
  } else if (APP.hoveredNet) {
    const hn = APP.hoveredNet;
    const netText = hn.nodeName === '0' ? 'Net: 0 (GND)' : `Net: ${hn.nodeName}`;
    const vVal = APP.lastOpVoltages[hn.nodeName];
    const valText = vVal !== undefined ? ` · ${formatSI(vVal, 'V', 3)}` : '';
    const label = `${netText}${valText}`;
    schemCtx.save();
    schemCtx.translate(hn.x, hn.y);
    const invZ = 1 / Math.max(0.5, APP.camera.zoom);
    schemCtx.scale(invZ, invZ);
    schemCtx.font = 'bold 11px "JetBrains Mono", monospace';
    const tw = schemCtx.measureText(label).width + 14;
    schemCtx.fillStyle = 'rgba(11, 14, 20, 0.94)';
    schemCtx.strokeStyle = hn.nodeName === '0' ? '#10b981' : '#00e5ff';
    schemCtx.lineWidth = 1.2;
    schemCtx.beginPath();
    schemCtx.roundRect(12, -26, tw, 20, 5);
    schemCtx.fill();
    schemCtx.stroke();
    schemCtx.fillStyle = hn.nodeName === '0' ? '#34d399' : '#67e8f9';
    schemCtx.fillText(label, 19, -12);
    schemCtx.restore();
  }

  schemCtx.restore();
}

export { getProbeBadgeBounds };

export function getSchematicNoteBounds(note, ctx = schemCtx) {
  const lines = String(note.text || 'Nota').split(/\r?\n/);
  let maxW = 64;
  if (ctx) {
    ctx.save();
    ctx.font = '500 11px "Inter", system-ui, sans-serif';
    for (const line of lines) {
      const lw = ctx.measureText(line || ' ').width;
      if (lw > maxW) maxW = lw;
    }
    ctx.restore();
  } else {
    for (const line of lines) {
      maxW = Math.max(maxW, (line.length || 1) * 6.8);
    }
  }
  const w = Math.min(280, maxW + 20);
  const lineH = 15;
  const h = Math.max(26, lines.length * lineH + 12);
  return { x: note.x, y: note.y, w, h, lines, lineH };
}

export function fitSchematicToView() {
  const rect = schemCanvas.getBoundingClientRect();
  if (APP.components.length === 0) {
    APP.camera = { x: rect.width / 2, y: rect.height / 2, zoom: 1 };
    renderSchematic();
    return;
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of APP.components) {
    minX = Math.min(minX, c.x - 50);
    maxX = Math.max(maxX, c.x + 50);
    minY = Math.min(minY, c.y - 50);
    maxY = Math.max(maxY, c.y + 50);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const spanX = Math.max(160, maxX - minX);
  const spanY = Math.max(160, maxY - minY);
  const zoom = Math.max(0.5, Math.min(1.45, Math.min((rect.width * 0.78) / spanX, (rect.height * 0.78) / spanY)));
  APP.camera.zoom = zoom;
  APP.camera.x = rect.width / 2 - cx * zoom;
  APP.camera.y = rect.height / 2 - cy * zoom;
  document.getElementById('hudZoom').textContent = `Zoom: ${Math.round(zoom * 100)}%`;
  renderSchematic();
}
