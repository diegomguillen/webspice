// ============================================================================
// CIRCUITOS DE EJEMPLO PRECARGADOS
// ============================================================================

export const PRESET_CIRCUITS = {
  rc_lowpass: {
    simType: 'TRAN',
    tranStop: '5m',
    tranStep: '10u',
    components: [
      { id: 'c1', type: 'VPULSE', name: 'V1', x: -120, y: 0, rotation: 0, props: { wave: 'PULSE', dc: '0', acMag: '1', pulseV1: '0', pulseV2: '5', pulseFreq: '500', pulseDuty: '50' } },
      { id: 'c2', type: 'R', name: 'R1', x: -20, y: -40, rotation: 0, props: { value: '1k' } },
      { id: 'c3', type: 'C', name: 'C1', x: 60, y: 0, rotation: 90, props: { value: '220n' } },
      { id: 'c4', type: 'GND', name: 'GND', x: -120, y: 60, rotation: 0, props: {} },
      { id: 'c5', type: 'GND', name: 'GND', x: 60, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -120, y1: -40, x2: -60, y2: -40 },
      { id: 'w2', x1: 20, y1: -40, x2: 60, y2: -40 }
    ],
    probes: [
      { id: 'p1', x: -80, y: -40, nodeName: 'N001', color: '#00e5ff', label: 'Vin', visible: true },
      { id: 'p2', x: 40, y: -40, nodeName: 'N002', color: '#f59e0b', label: 'Vout_RC', visible: true }
    ]
  },

  voltage_divider: {
    simType: 'OP',
    components: [
      { id: 'c1', type: 'V', name: 'V1', x: -100, y: 0, rotation: 0, props: { wave: 'DC', dc: '12', acMag: '0' } },
      { id: 'c2', type: 'R', name: 'R1', x: 20, y: -40, rotation: 90, props: { value: '2k' } },
      { id: 'c3', type: 'R', name: 'R2', x: 20, y: 40, rotation: 90, props: { value: '1k' } },
      { id: 'c4', type: 'GND', name: 'GND', x: -100, y: 60, rotation: 0, props: {} },
      { id: 'c5', type: 'GND', name: 'GND', x: 20, y: 100, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -100, y1: -40, x2: -100, y2: -80 },
      { id: 'w2', x1: -100, y1: -80, x2: 20, y2: -80 }
    ],
    probes: [
      { id: 'p1', x: -100, y: -80, nodeName: 'N001', color: '#00e5ff', label: 'Vcc_12V', visible: true },
      { id: 'p2', x: 20, y: 0, nodeName: 'N002', color: '#10b981', label: 'Vdiv_4V', visible: true }
    ]
  },

  rectifier_half: {
    simType: 'TRAN',
    tranStop: '40m',
    tranStep: '100u',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vac', x: -140, y: 0, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '10', sinFreq: '60' } },
      { id: 'c2', type: 'D', name: 'D1', x: -40, y: -40, rotation: 0, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c3', type: 'C', name: 'Cfilt', x: 40, y: 0, rotation: 90, props: { value: '47u' } },
      { id: 'c4', type: 'R', name: 'Rload', x: 120, y: 0, rotation: 90, props: { value: '1k' } },
      { id: 'c5', type: 'GND', name: 'GND', x: -140, y: 60, rotation: 0, props: {} },
      { id: 'c6', type: 'GND', name: 'GND', x: 40, y: 60, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND', x: 120, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -140, y1: -40, x2: -80, y2: -40 },
      { id: 'w2', x1: 0, y1: -40, x2: 120, y2: -40 }
    ],
    probes: [
      { id: 'p1', x: -100, y: -40, nodeName: 'N001', color: '#00e5ff', label: 'Vac', visible: true },
      { id: 'p2', x: 80, y: -40, nodeName: 'N002', color: '#f59e0b', label: 'Vdc_Rect', visible: true }
    ]
  },

  rectifier_bridge: {
    simType: 'TRAN',
    tranStop: '40m',
    tranStep: '100u',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vac', x: -160, y: 0, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '12', sinFreq: '60' } },
      { id: 'c2', type: 'DS', name: 'D1', x: -40, y: -40, rotation: -90, props: { model: '1N5819', is: '31.7u', n: '1.08', bv: '40', rs: '0.04' } },
      { id: 'c3', type: 'DS', name: 'D2', x: 40, y: -40, rotation: -90, props: { model: '1N5819', is: '31.7u', n: '1.08', bv: '40', rs: '0.04' } },
      { id: 'c4', type: 'DS', name: 'D3', x: -40, y: 40, rotation: -90, props: { model: '1N5819', is: '31.7u', n: '1.08', bv: '40', rs: '0.04' } },
      { id: 'c5', type: 'DS', name: 'D4', x: 40, y: 40, rotation: -90, props: { model: '1N5819', is: '31.7u', n: '1.08', bv: '40', rs: '0.04' } },
      { id: 'c6', type: 'R', name: 'Rload', x: 120, y: 0, rotation: 90, props: { value: '470' } },
      { id: 'c7', type: 'C', name: 'C1', x: 180, y: 0, rotation: 90, props: { value: '100u' } },
      { id: 'c8', type: 'GND', name: 'GND', x: -40, y: 100, rotation: 0, props: {} },
      { id: 'c9', type: 'GND', name: 'GND', x: 120, y: 100, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -160, y1: -40, x2: -100, y2: -40 },
      { id: 'w2', x1: -100, y1: -40, x2: -100, y2: 0 },
      { id: 'w3', x1: -100, y1: 0, x2: -40, y2: 0 },
      { id: 'w4', x1: -160, y1: 40, x2: -120, y2: 40 },
      { id: 'w5', x1: -120, y1: 40, x2: -120, y2: 120 },
      { id: 'w6', x1: -120, y1: 120, x2: 0, y2: 120 },
      { id: 'w7', x1: 0, y1: 120, x2: 0, y2: 0 },
      { id: 'w8', x1: 0, y1: 0, x2: 40, y2: 0 },
      { id: 'w9', x1: -40, y1: -80, x2: 180, y2: -80 },
      { id: 'w10', x1: 120, y1: -80, x2: 120, y2: -40 },
      { id: 'w11', x1: 180, y1: -80, x2: 180, y2: -40 },
      { id: 'w12', x1: -40, y1: 80, x2: 180, y2: 80 },
      { id: 'w13', x1: 120, y1: 40, x2: 120, y2: 80 },
      { id: 'w14', x1: 180, y1: 40, x2: 180, y2: 80 }
    ],
    probes: [
      { id: 'p1', x: -160, y: -40, nodeName: 'N001', color: '#00e5ff', label: 'Vac+', visible: true },
      { id: 'p2', x: 120, y: -80, nodeName: 'N003', color: '#10b981', label: 'Vout_Puente', visible: true }
    ]
  },

  buck_converter: {
    simType: 'TRAN',
    tranStop: '2m',
    tranStep: '2u',
    components: [
      { id: 'c1', type: 'VPULSE', name: 'Vpwm', x: -180, y: 20, rotation: 0, props: { wave: 'PULSE', dc: '0', acMag: '1', pulseV1: '0', pulseV2: '18', pulseFreq: '10k', pulseDuty: '50' } },
      { id: 'c2', type: 'NMOS', name: 'M1', x: -80, y: -20, rotation: 0, props: { model: 'IRF540N', vto: '3.6', kp: '18.5', lambda: '0.012', w: '1', l: '1' } },
      { id: 'c3', type: 'V', name: 'Vin', x: -140, y: -120, rotation: 0, props: { wave: 'DC', dc: '12', acMag: '0' } },
      { id: 'c4', type: 'DS', name: 'Dfree', x: 0, y: 40, rotation: -90, props: { model: '1N5819', is: '31.7u', n: '1.08', bv: '40', rs: '0.04' } },
      { id: 'c5', type: 'L', name: 'L1', x: 60, y: 0, rotation: 0, props: { model: 'IND_1mH_CHOKE', value: '1m', esr: '0.2', isat: '5.0' } },
      { id: 'c6', type: 'C', name: 'Cout', x: 140, y: 40, rotation: 90, props: { value: '47u' } },
      { id: 'c7', type: 'R', name: 'Rload', x: 200, y: 40, rotation: 90, props: { value: '20' } },
      { id: 'c8', type: 'GND', name: 'GND', x: -180, y: 80, rotation: 0, props: {} },
      { id: 'c9', type: 'GND', name: 'GND', x: -140, y: -60, rotation: 0, props: {} },
      { id: 'c10', type: 'GND', name: 'GND', x: 0, y: 100, rotation: 0, props: {} },
      { id: 'c11', type: 'GND', name: 'GND', x: 140, y: 100, rotation: 0, props: {} },
      { id: 'c12', type: 'GND', name: 'GND', x: 200, y: 100, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -180, y1: -20, x2: -120, y2: -20 },
      { id: 'w2', x1: -140, y1: -160, x2: -60, y2: -160 },
      { id: 'w2b', x1: -60, y1: -160, x2: -60, y2: -60 },
      { id: 'w3', x1: -60, y1: 20, x2: 0, y2: 20 },
      { id: 'w4', x1: 0, y1: 20, x2: 0, y2: 0 },
      { id: 'w5', x1: 0, y1: 0, x2: 20, y2: 0 },
      { id: 'w6', x1: 100, y1: 0, x2: 200, y2: 0 }
    ],
    probes: [
      { id: 'p1', x: 0, y: 0, nodeName: 'N003', color: '#00e5ff', label: 'Vsw', visible: true },
      { id: 'p2', x: 140, y: 0, nodeName: 'N004', color: '#10b981', label: 'Vout_Buck', visible: true }
    ]
  },

  xfmr_isolator: {
    simType: 'TRAN',
    tranStop: '40m',
    tranStep: '100u',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vac', x: -140, y: 0, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '10', sinFreq: '50' } },
      { id: 'c2', type: 'R', name: 'Rp', x: -60, y: -40, rotation: 0, props: { value: '10' } },
      { id: 'c3', type: 'XFMR', name: 'T1', x: 20, y: -20, rotation: 0, props: { model: 'XFMR_1_1', lp: '50m', ls: '50m', k: '0.995', rp: '0.5', rs: '0.5' } },
      { id: 'c4', type: 'R', name: 'Rload', x: 120, y: -20, rotation: 90, props: { value: '1k' } },
      { id: 'c5', type: 'GND', name: 'GND', x: -140, y: 60, rotation: 0, props: {} },
      { id: 'c6', type: 'GND', name: 'GND', x: -20, y: 20, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND', x: 60, y: 20, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -140, y1: -40, x2: -100, y2: -40 },
      { id: 'w2', x1: 60, y1: -40, x2: 120, y2: -40 },
      { id: 'w3', x1: 120, y1: -40, x2: 120, y2: -60 },
      { id: 'w4', x1: 60, y1: 0, x2: 60, y2: 20 },
      { id: 'w5', x1: 60, y1: 20, x2: 120, y2: 20 }
    ],
    probes: [
      { id: 'p1', x: -120, y: -40, nodeName: 'N001', color: '#00e5ff', label: 'Vprim', visible: true },
      { id: 'p2', x: 100, y: -40, nodeName: 'N003', color: '#e879f9', label: 'Vsec_Aislado', visible: true }
    ]
  },

  rlc_series: {
    simType: 'AC',
    acStart: '100',
    acStop: '100k',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vin', x: -140, y: 0, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '1', sinFreq: '1k' } },
      { id: 'c2', type: 'R', name: 'R1', x: -60, y: -40, rotation: 0, props: { value: '50' } },
      { id: 'c3', type: 'L', name: 'L1', x: 40, y: -40, rotation: 0, props: { model: 'IND_10mH_FILT', value: '10m', esr: '0.5', isat: '2.0' } },
      { id: 'c4', type: 'C', name: 'C1', x: 120, y: 0, rotation: 90, props: { value: '100n' } },
      { id: 'c5', type: 'GND', name: 'GND', x: -140, y: 60, rotation: 0, props: {} },
      { id: 'c6', type: 'GND', name: 'GND', x: 120, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -140, y1: -40, x2: -100, y2: -40 },
      { id: 'w2', x1: -20, y1: -40, x2: 0, y2: -40 },
      { id: 'w3', x1: 80, y1: -40, x2: 120, y2: -40 }
    ],
    probes: [
      { id: 'p1', x: 100, y: -40, nodeName: 'N003', color: '#00e5ff', label: 'Vcap_Bode', visible: true }
    ]
  },

  opamp_inv: {
    simType: 'TRAN',
    tranStop: '4m',
    tranStep: '10u',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vin', x: -180, y: 20, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '1', sinFreq: '1k' } },
      { id: 'c2', type: 'R', name: 'Rin', x: -100, y: -20, rotation: 0, props: { value: '1k' } },
      { id: 'c3', type: 'OPAMP', name: 'U1', x: 0, y: -40, rotation: 0, props: { model: 'TL072', gain: '200k', vSat: '13.5' } },
      { id: 'c4', type: 'R', name: 'Rf', x: 0, y: -120, rotation: 0, props: { value: '4.7k' } },
      { id: 'c5', type: 'GND', name: 'GND', x: -180, y: 80, rotation: 0, props: {} },
      { id: 'c6', type: 'GND', name: 'GND', x: -60, y: -40, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -180, y1: -20, x2: -140, y2: -20 },
      { id: 'w2', x1: -60, y1: -20, x2: -40, y2: -20 },
      { id: 'w3', x1: -60, y1: -20, x2: -60, y2: -120 },
      { id: 'w4', x1: -60, y1: -120, x2: -40, y2: -120 },
      { id: 'w5', x1: 40, y1: -120, x2: 60, y2: -120 },
      { id: 'w6', x1: 60, y1: -120, x2: 60, y2: -40 },
      { id: 'w7', x1: 40, y1: -40, x2: 60, y2: -40 },
      { id: 'w8', x1: -60, y1: -60, x2: -40, y2: -60 }
    ],
    probes: [
      { id: 'p1', x: -160, y: -20, nodeName: 'N001', color: '#00e5ff', label: 'Vin_1V', visible: true },
      { id: 'p2', x: 60, y: -40, nodeName: 'N003', color: '#f59e0b', label: 'Vout_-4.7V', visible: true }
    ]
  },

  bjt_ce: {
    simType: 'TRAN',
    tranStop: '4m',
    tranStep: '10u',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vin', x: -160, y: 20, rotation: 0, props: { wave: 'SIN', dc: '1.5', acMag: '1', sinOffset: '1.5', sinAmp: '0.2', sinFreq: '1k' } },
      { id: 'c2', type: 'R', name: 'Rb', x: -80, y: -20, rotation: 0, props: { value: '10k' } },
      { id: 'c3', type: 'NPN', name: 'Q1', x: 0, y: -20, rotation: 0, props: { model: '2N2222', bf: '200', is: '14.34f', vaf: '74' } },
      { id: 'c4', type: 'R', name: 'Rc', x: 20, y: -100, rotation: 90, props: { value: '1k' } },
      { id: 'c5', type: 'V', name: 'Vcc', x: 120, y: -60, rotation: 0, props: { wave: 'DC', dc: '12', acMag: '0' } },
      { id: 'c6', type: 'GND', name: 'GND', x: -160, y: 80, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND', x: 20, y: 40, rotation: 0, props: {} },
      { id: 'c8', type: 'GND', name: 'GND', x: 120, y: 0, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -160, y1: -20, x2: -120, y2: -20 },
      { id: 'w2', x1: 20, y1: -140, x2: 120, y2: -140 },
      { id: 'w3', x1: 120, y1: -140, x2: 120, y2: -100 }
    ],
    probes: [
      { id: 'p1', x: -140, y: -20, nodeName: 'N001', color: '#00e5ff', label: 'Vbase_in', visible: true },
      { id: 'p2', x: 20, y: -60, nodeName: 'N003', color: '#c084fc', label: 'Vcol_out', visible: true }
    ]
  },

  diode_iv: {
    simType: 'DC',
    dcSource: 'V1',
    dcStart: '-6',
    dcStop: '1.2',
    dcStep: '0.02',
    components: [
      { id: 'c1', type: 'V', name: 'V1', x: -120, y: 0, rotation: 0, props: { wave: 'DC', dc: '1', acMag: '0' } },
      { id: 'c2', type: 'R', name: 'R1', x: -40, y: -40, rotation: 0, props: { value: '100' } },
      { id: 'c3', type: 'DZ', name: 'D1', x: 40, y: 0, rotation: -90, props: { model: '1N4733A', is: '10f', n: '1.15', bv: '5.1', ibv: '1m', rs: '1.2' } },
      { id: 'c4', type: 'GND', name: 'GND', x: -120, y: 60, rotation: 0, props: {} },
      { id: 'c5', type: 'GND', name: 'GND', x: 40, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -120, y1: -40, x2: -80, y2: -40 },
      { id: 'w2', x1: 0, y1: -40, x2: 40, y2: -40 }
    ],
    probes: [
      { id: 'p1', x: -80, y: -40, nodeName: 'N001', color: '#00e5ff', label: 'Vsrc', visible: true },
      { id: 'p2', x: 20, y: -40, nodeName: 'N002', color: '#fb7185', label: 'Vdiodo', visible: true }
    ]
  },

  zener_regulator: {
    simType: 'TRAN',
    tranStop: '40m',
    tranStep: '100u',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vin', x: -140, y: 0, rotation: 0, props: { wave: 'SIN', dc: '10', acMag: '1', sinOffset: '10', sinAmp: '3', sinFreq: '50' } },
      { id: 'c2', type: 'R', name: 'Rs', x: -40, y: -40, rotation: 0, props: { value: '220' } },
      { id: 'c3', type: 'DZ', name: 'DZ1', x: 40, y: 0, rotation: -90, props: { model: '1N4733A', is: '10f', n: '1.15', bv: '5.1', ibv: '1m', rs: '1.2' } },
      { id: 'c4', type: 'R', name: 'Rload', x: 120, y: 0, rotation: 90, props: { value: '1k' } },
      { id: 'c5', type: 'GND', name: 'GND', x: -140, y: 60, rotation: 0, props: {} },
      { id: 'c6', type: 'GND', name: 'GND', x: 40, y: 60, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND', x: 120, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -140, y1: -40, x2: -80, y2: -40 },
      { id: 'w2', x1: 0, y1: -40, x2: 120, y2: -40 }
    ],
    probes: [
      { id: 'p1', x: -100, y: -40, nodeName: 'N001', color: '#00e5ff', label: 'Vin_Rizado', visible: true },
      { id: 'p2', x: 80, y: -40, nodeName: 'N002', color: '#10b981', label: 'Vz_5V1', visible: true }
    ]
  },

  tvs_clamp: {
    simType: 'TRAN',
    tranStop: '4m',
    tranStep: '10u',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vsurge', x: -140, y: 0, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '18', sinFreq: '500' } },
      { id: 'c2', type: 'R', name: 'Rline', x: -40, y: -40, rotation: 0, props: { value: '47' } },
      { id: 'c3', type: 'TVS', name: 'D_TVS', x: 40, y: 0, rotation: 90, props: { model: '1.5KE6.8CA', dir: 'BI', is: '10f', n: '1.2', bv: '6.8', ibv: '1m', rs: '0.05' } },
      { id: 'c4', type: 'R', name: 'Rprot', x: 120, y: 0, rotation: 90, props: { value: '10k' } },
      { id: 'c5', type: 'GND', name: 'GND', x: -140, y: 60, rotation: 0, props: {} },
      { id: 'c6', type: 'GND', name: 'GND', x: 40, y: 60, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND', x: 120, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -140, y1: -40, x2: -80, y2: -40 },
      { id: 'w2', x1: 0, y1: -40, x2: 120, y2: -40 }
    ],
    probes: [
      { id: 'p1', x: -100, y: -40, nodeName: 'N001', color: '#00e5ff', label: 'Pico_18V', visible: true },
      { id: 'p2', x: 80, y: -40, nodeName: 'N002', color: '#e11d48', label: 'V_TVS_Clamp', visible: true }
    ]
  },

  mosfet_switch: {
    simType: 'TRAN',
    tranStop: '4m',
    tranStep: '10u',
    components: [
      { id: 'c1', type: 'VPULSE', name: 'Vgate', x: -160, y: 20, rotation: 0, props: { wave: 'PULSE', dc: '0', acMag: '1', pulseV1: '0', pulseV2: '5', pulseFreq: '1k', pulseDuty: '50' } },
      { id: 'c2', type: 'R', name: 'Rg', x: -80, y: -20, rotation: 0, props: { value: '100' } },
      { id: 'c3', type: 'NMOS', name: 'M1', x: 0, y: -20, rotation: 0, props: { model: '2N7000', vto: '2.1', kp: '0.12', lambda: '0.01', w: '1', l: '1' } },
      { id: 'c4', type: 'R', name: 'Rd', x: 20, y: -100, rotation: 90, props: { value: '1k' } },
      { id: 'c5', type: 'V', name: 'Vdd', x: 120, y: -60, rotation: 0, props: { wave: 'DC', dc: '12', acMag: '0' } },
      { id: 'c6', type: 'GND', name: 'GND', x: -160, y: 80, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND', x: 20, y: 40, rotation: 0, props: {} },
      { id: 'c8', type: 'GND', name: 'GND', x: 120, y: 0, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -160, y1: -20, x2: -120, y2: -20 },
      { id: 'w2', x1: 20, y1: -140, x2: 120, y2: -140 },
      { id: 'w3', x1: 120, y1: -140, x2: 120, y2: -100 }
    ],
    probes: [
      { id: 'p1', x: -140, y: -20, nodeName: 'N001', color: '#00e5ff', label: 'Vgate', visible: true },
      { id: 'p2', x: 20, y: -60, nodeName: 'N003', color: '#f59e0b', label: 'Vdrain', visible: true }
    ]
  },

  current_sense_lm358: {
    simType: 'TRAN',
    tranStop: '4m',
    tranStep: '5u',
    components: [
      { id: 'c1', type: 'VPULSE', name: 'Vload', x: -220, y: 0, rotation: 0, props: { wave: 'PULSE', dc: '0', acMag: '0', pulseV1: '0', pulseV2: '12', pulseFreq: '500', pulseDuty: '50' } },
      { id: 'c2', type: 'R', name: 'Rload', x: -160, y: -40, rotation: 0, props: { value: '12' } },
      { id: 'c3', type: 'R', name: 'Rshunt', x: -120, y: 0, rotation: 90, props: { value: '0.1' } },
      { id: 'c4', type: 'OPAMP5', name: 'U1', x: 20, y: -20, rotation: 0, props: { model: 'LM358', gain: '100k', gbw: '1Meg', sr: '0.3Meg', vos: '2m', ibias: '45n', vohDrop: '1.5', volDrop: '0.02', vcmMaxDrop: '1.5', vcmMinDrop: '0', rout: '50' } },
      { id: 'c5', type: 'V1P', name: 'Vcc', x: 20, y: -100, rotation: 0, props: { wave: 'DC', dc: '5', acMag: '0' } },
      { id: 'c6', type: 'R', name: 'Rg', x: -60, y: 40, rotation: 90, props: { value: '1k' } },
      { id: 'c7', type: 'R', name: 'Rf', x: 20, y: 100, rotation: 0, props: { value: '20k' } },
      { id: 'c8', type: 'R', name: 'Rmon', x: 120, y: 20, rotation: 90, props: { value: '10k' } },
      { id: 'c9', type: 'GND', name: 'GND', x: -220, y: 60, rotation: 0, props: {} },
      { id: 'c10', type: 'GND', name: 'GND', x: -120, y: 60, rotation: 0, props: {} },
      { id: 'c11', type: 'GND', name: 'GND', x: -60, y: 100, rotation: 0, props: {} },
      { id: 'c12', type: 'GND', name: 'GND', x: 20, y: 60, rotation: 0, props: {} },
      { id: 'c13', type: 'GND', name: 'GND', x: 120, y: 80, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -220, y1: -40, x2: -200, y2: -40 },
      { id: 'w2', x1: -120, y1: -40, x2: -20, y2: -40 },
      { id: 'w3', x1: 20, y1: -80, x2: 20, y2: -60 },
      { id: 'w4', x1: 20, y1: 20, x2: 20, y2: 40 },
      { id: 'w5', x1: -60, y1: 0, x2: -20, y2: 0 },
      { id: 'w6', x1: -20, y1: 0, x2: -20, y2: 100 },
      { id: 'w7', x1: 60, y1: -20, x2: 120, y2: -20 },
      { id: 'w8', x1: 60, y1: -20, x2: 60, y2: 100 }
    ],
    probes: [
      { id: 'p1', x: -80, y: -40, kind: 'V', unit: 'V', nodeName: 'N002', color: '#00e5ff', label: 'V_Shunt', visible: true },
      { id: 'p2', x: 100, y: -20, kind: 'V', unit: 'V', nodeName: 'N005', color: '#10b981', label: 'Vout_LM358', visible: true },
      { id: 'p3', x: -120, y: -16, kind: 'I', unit: 'A', traceKey: 'I(Rshunt)', nodeName: 'Rshunt', compName: 'Rshunt', color: '#f59e0b', label: 'I(Rshunt)', visible: true }
    ]
  },

  regulador_7805_psrr: {
    simType: 'TRAN',
    tranStop: '25m',
    tranStep: '50u',
    acStart: '10',
    acStop: '1Meg',
    acPoints: '20',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vac', x: -140, y: 0, rotation: 0, props: { wave: 'SIN', dc: '10', acMag: '1', sinOffset: '10', sinAmp: '2.5', sinFreq: '120' } },
      { id: 'c2', type: 'VREG', name: 'U1', x: -20, y: -40, rotation: 0, props: { model: 'MC7805C', vOut: '5.0', vDrop: '2.0', rOut: '5m', iq: '3.2m', psrrDb: '83', fPsrr: '1k', iPeak: '2.2', iSc: '0.6', tcVo: '-0.3m', tjMax: '150', thermalShutdown: true, pkg: 'TO_220_AIR', rthJa: '65', tauTh: '0' } },
      { id: 'c3', type: 'C', name: 'Cout', x: 60, y: 0, rotation: 90, props: { value: '100n', esr: '0.05' } },
      { id: 'c4', type: 'R', name: 'Rload', x: 140, y: 0, rotation: 90, props: { value: '100' } },
      { id: 'c5', type: 'GND', name: 'GND', x: -140, y: 60, rotation: 0, props: {} },
      { id: 'c6', type: 'GND', name: 'GND', x: -20, y: 40, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND', x: 60, y: 60, rotation: 0, props: {} },
      { id: 'c8', type: 'GND', name: 'GND', x: 140, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -140, y1: -40, x2: -60, y2: -40 },
      { id: 'w2', x1: -20, y1: 0, x2: -20, y2: 20 },
      { id: 'w3', x1: 20, y1: -40, x2: 140, y2: -40 }
    ],
    probes: [
      { id: 'p1', x: -100, y: -40, kind: 'V', unit: 'V', nodeName: 'N001', color: '#00e5ff', label: 'Vin_Rizado', visible: true },
      { id: 'p2', x: 100, y: -40, kind: 'V', unit: 'V', nodeName: 'N002', color: '#10b981', label: 'Vout_5V', visible: true },
      { id: 'p3', x: -20, y: -60, kind: 'P', unit: 'W', traceKey: 'P(U1)', nodeName: 'U1', compName: 'U1', color: '#f43f5e', label: 'P(U1)', visible: true }
    ]
  },

  tl431_shunt_regulator: {
    simType: 'TRAN',
    tranStop: '20m',
    tranStep: '50u',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vin', x: -180, y: 0, rotation: 0, props: { wave: 'SIN', dc: '10', acMag: '1', sinOffset: '10', sinAmp: '2', sinFreq: '100' } },
      { id: 'c2', type: 'R', name: 'Rs', x: -100, y: -40, rotation: 0, props: { value: '330' } },
      { id: 'c3', type: 'SUBCKT', name: 'U1', x: 20, y: 0, rotation: 0, props: { model: 'TL431', pins: ['1', '2', '3'] } },
      { id: 'c4', type: 'R', name: 'Rtop', x: 120, y: 0, rotation: 90, props: { value: '10k' } },
      { id: 'c5', type: 'R', name: 'Rbot', x: 120, y: 80, rotation: 90, props: { value: '10k' } },
      { id: 'c6', type: 'R', name: 'Rload', x: 200, y: 40, rotation: 90, props: { value: '1k' } },
      { id: 'c7', type: 'GND', name: 'GND1', x: -180, y: 60, rotation: 0, props: {} },
      { id: 'c8', type: 'GND', name: 'GND2', x: -20, y: 40, rotation: 0, props: {} },
      { id: 'c9', type: 'GND', name: 'GND3', x: 120, y: 140, rotation: 0, props: {} },
      { id: 'c10', type: 'GND', name: 'GND4', x: 200, y: 100, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -180, y1: -40, x2: -140, y2: -40 },
      { id: 'w2', x1: -60, y1: -40, x2: 200, y2: -40 },
      { id: 'w3', x1: 60, y1: 0, x2: 60, y2: -40 },
      { id: 'w4', x1: 200, y1: -40, x2: 200, y2: 0 },
      { id: 'w5', x1: -20, y1: -20, x2: -60, y2: -20 },
      { id: 'w6', x1: -60, y1: -20, x2: -60, y2: 60 },
      { id: 'w7', x1: -60, y1: 60, x2: 80, y2: 60 },
      { id: 'w8', x1: 80, y1: 60, x2: 80, y2: 40 },
      { id: 'w9', x1: 80, y1: 40, x2: 120, y2: 40 }
    ],
    probes: [
      { id: 'p1', x: -160, y: -40, kind: 'V', unit: 'V', nodeName: 'N001', color: '#00e5ff', label: 'Vin_8a12V', visible: true },
      { id: 'p2', x: 160, y: -40, kind: 'V', unit: 'V', nodeName: 'N002', color: '#10b981', label: 'Vout_5V', visible: true },
      { id: 'p3', x: 80, y: 40, kind: 'V', unit: 'V', nodeName: 'N003', color: '#f59e0b', label: 'Vref_2V5', visible: true }
    ]
  },

  el357_optocoupler: {
    simType: 'TRAN',
    tranStop: '3m',
    tranStep: '10u',
    components: [
      { id: 'c1', type: 'VPULSE', name: 'Vctrl', x: -200, y: 0, rotation: 0, props: { wave: 'PULSE', dc: '0', acMag: '0', pulseV1: '0', pulseV2: '5', pulseFreq: '1k', pulseDuty: '50' } },
      { id: 'c2', type: 'R', name: 'R_LED', x: -120, y: -40, rotation: 0, props: { value: '220' } },
      { id: 'c3', type: 'SUBCKT', name: 'X1', x: 0, y: 0, rotation: 0, props: { model: 'EL357', pins: ['1', '2', '3', '4'], subcktParams: { CTR_VAL: '100' } } },
      { id: 'c4', type: 'R', name: 'R_pullup', x: 160, y: -40, rotation: 90, props: { value: '1k' } },
      { id: 'c5', type: 'V1P', name: 'Vcc', x: 160, y: -100, rotation: 0, props: { wave: 'DC', dc: '12', acMag: '0' } },
      { id: 'c6', type: 'GND', name: 'GND1', x: -200, y: 60, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND2', x: -40, y: 40, rotation: 0, props: {} },
      { id: 'c8', type: 'GND', name: 'GND3', x: 40, y: 40, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -200, y1: -40, x2: -160, y2: -40 },
      { id: 'w2', x1: -80, y1: -40, x2: -40, y2: -40 },
      { id: 'w3', x1: -40, y1: -40, x2: -40, y2: -20 },
      { id: 'w4', x1: 40, y1: -20, x2: 160, y2: -20 },
      { id: 'w5', x1: 160, y1: -20, x2: 160, y2: 0 }
    ],
    probes: [
      { id: 'p1', x: -180, y: -40, kind: 'V', unit: 'V', nodeName: 'N001', color: '#00e5ff', label: 'V_Ctrl_5V', visible: true },
      { id: 'p2', x: 100, y: -20, kind: 'V', unit: 'V', nodeName: 'N003', color: '#10b981', label: 'Vout_12V', visible: true },
      { id: 'p3', x: -120, y: -40, kind: 'I', unit: 'A', traceKey: 'I(R_LED)', nodeName: 'R_LED', compName: 'R_LED', color: '#f59e0b', label: 'I(R_LED)', visible: true }
    ]
  },

  coil_flyback_diode: {
    simType: 'TRAN',
    tranStop: '8m',
    tranStep: '10u',
    components: [
      { id: 'c1', type: 'VPULSE', name: 'Vctrl', x: -200, y: 40, rotation: 0, props: { wave: 'PULSE', dc: '0', acMag: '0', pulseV1: '0', pulseV2: '5', pulseFreq: '250', pulseDuty: '50' } },
      { id: 'c2', type: 'R', name: 'Rb', x: -120, y: 0, rotation: 0, props: { value: '470' } },
      { id: 'c3', type: 'NPN', name: 'Q1', x: -40, y: 0, rotation: 0, props: { model: '2N2222', bf: '200', is: '14.34f', vaf: '74' } },
      { id: 'c4', type: 'L', name: 'L1', x: -20, y: -120, rotation: 90, props: { model: 'IND_10mH_FILT', value: '10m', esr: '20', isat: '5.0' } },
      { id: 'c5', type: 'V1P', name: 'Vcc', x: -20, y: -220, rotation: 0, props: { wave: 'DC', dc: '12', acMag: '0' } },
      { id: 'c6', type: 'SW', name: 'S_Diodo', x: 40, y: -160, rotation: 0, props: { state: 'CLOSED', rOn: '0.01', rOff: '300' } },
      { id: 'c7', type: 'D', name: 'D1', x: 80, y: -100, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c8', type: 'GND', name: 'GND', x: -200, y: 100, rotation: 0, props: {} },
      { id: 'c9', type: 'GND', name: 'GND', x: -20, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -200, y1: 0, x2: -160, y2: 0 },
      { id: 'w2', x1: -20, y1: -200, x2: -20, y2: -160 },
      { id: 'w3', x1: -20, y1: -160, x2: 0, y2: -160 },
      { id: 'w4', x1: 80, y1: -160, x2: 80, y2: -140 },
      { id: 'w5', x1: -20, y1: -80, x2: -20, y2: -60 },
      { id: 'w6', x1: -20, y1: -60, x2: -20, y2: -40 },
      { id: 'w7', x1: -20, y1: -60, x2: 80, y2: -60 }
    ],
    probes: [
      { id: 'p1', x: -20, y: -60, kind: 'V', unit: 'V', nodeName: 'N003', color: '#00e5ff', label: 'V_Colector', visible: true },
      { id: 'p2', x: -20, y: -120, kind: 'I', unit: 'A', traceKey: 'I(L1)', nodeName: 'L1', compName: 'L1', color: '#f59e0b', label: 'I(L1)', visible: true },
      { id: 'p3', x: 80, y: -100, kind: 'I', unit: 'A', traceKey: 'I(D1)', nodeName: 'D1', compName: 'D1', color: '#10b981', label: 'I(D1)', visible: true }
    ]
  },

  pptc_overload_protection: {
    simType: 'TRAN',
    tranStop: '1.0',
    tranStep: '5m',
    components: [
      { id: 'c1', type: 'V', name: 'V1', x: -160, y: 0, rotation: 0, props: { wave: 'DC', dc: '12', acMag: '0' } },
      { id: 'c2', type: 'PPTC', name: 'F1', x: -60, y: -40, rotation: 0, props: { model: '0ZCF0075FF2C', ih: '0.75', it: '1.50', vMax: '33', pd: '1.5', rMin: '0.180', r1Max: '1.000', rMode: 'NOM', iTest: '8.0', tTripTest: '0.3', pExp: '2.0', tTrip: '125', derate85: '0.43', rthJa: '68', tauTh: '' } },
      { id: 'c3', type: 'R', name: 'Rload', x: 0, y: 0, rotation: 90, props: { value: '22' } },
      { id: 'c4', type: 'SW', name: 'S_Falta', x: 60, y: -40, rotation: 0, props: { state: 'CLOSED', rOn: '0.01', rOff: '100Meg' } },
      { id: 'c5', type: 'R', name: 'Rshort', x: 100, y: 0, rotation: 90, props: { value: '0.95' } },
      { id: 'c6', type: 'GND', name: 'GND', x: -160, y: 60, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND', x: 0, y: 60, rotation: 0, props: {} },
      { id: 'c8', type: 'GND', name: 'GND', x: 100, y: 60, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -160, y1: -40, x2: -100, y2: -40 },
      { id: 'w2', x1: -20, y1: -40, x2: 20, y2: -40 }
    ],
    probes: [
      { id: 'p1', x: 0, y: -40, kind: 'V', unit: 'V', nodeName: 'N002', color: '#00e5ff', label: 'V_Carga', visible: true },
      { id: 'p2', x: -60, y: -40, kind: 'I', unit: 'A', traceKey: 'I(F1)', nodeName: 'F1', compName: 'F1', color: '#f59e0b', label: 'I(F1)', visible: true },
      { id: 'p3', x: -60, y: -40, kind: 'P', unit: 'W', traceKey: 'P(F1)', nodeName: 'F1', compName: 'F1', color: '#a855f7', label: 'P(F1)', visible: false },
      { id: 'p4', x: -60, y: -40, kind: 'T', unit: '°C', traceKey: 'T(F1)', nodeName: 'F1', compName: 'F1', color: '#ef4444', label: 'T(F1)', visible: false }
    ]
  },

  mcu_gpio_esd: {
    simType: 'TRAN',
    tranStop: '25u',
    tranStep: '100n',
    components: [
      { id: 'c1', type: 'VPULSE', name: 'V_ESD', x: -240, y: 0, rotation: 0, props: { wave: 'PULSE', dc: '0', acMag: '0', pulseV1: '0', pulseV2: '500', pulseFreq: '10k', pulseDuty: '5' } },
      { id: 'c2', type: 'R', name: 'R_esd', x: -160, y: -40, rotation: 0, props: { value: '330' } },
      { id: 'c3', type: 'TVS', name: 'D_TVS', x: -80, y: 0, rotation: 90, props: { model: 'SMBJ5.0CA', dir: 'BI', is: '10f', n: '1.2', bv: '5.0', ibv: '1m', rs: '0.06' } },
      { id: 'c4', type: 'R', name: 'R_ser', x: 0, y: -40, rotation: 0, props: { value: '1k' } },
      { id: 'c5', type: 'DS', name: 'D_hi', x: 80, y: -80, rotation: -90, props: { model: 'BAT54', is: '9.5u', n: '1.05', bv: '30', rs: '0.85' } },
      { id: 'c6', type: 'DS', name: 'D_lo', x: 80, y: 0, rotation: -90, props: { model: 'BAT54', is: '9.5u', n: '1.05', bv: '30', rs: '0.85' } },
      { id: 'c7', type: 'C', name: 'C_esd', x: 140, y: 0, rotation: 90, props: { value: '1n', esr: '0.1' } },
      { id: 'c8', type: 'R', name: 'R_gpio', x: 200, y: 0, rotation: 90, props: { value: '100k' } },
      { id: 'c9', type: 'V', name: 'VDD_3V3', x: 260, y: -80, rotation: 0, props: { wave: 'DC', dc: '3.3', acMag: '0' } },
      { id: 'c10', type: 'GND', name: 'GND', x: -240, y: 60, rotation: 0, props: {} },
      { id: 'c11', type: 'GND', name: 'GND', x: -80, y: 60, rotation: 0, props: {} },
      { id: 'c12', type: 'GND', name: 'GND', x: 80, y: 60, rotation: 0, props: {} },
      { id: 'c13', type: 'GND', name: 'GND', x: 140, y: 60, rotation: 0, props: {} },
      { id: 'c14', type: 'GND', name: 'GND', x: 200, y: 60, rotation: 0, props: {} },
      { id: 'c15', type: 'GND', name: 'GND', x: 260, y: -20, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -240, y1: -40, x2: -200, y2: -40 },
      { id: 'w2', x1: -120, y1: -40, x2: -40, y2: -40 },
      { id: 'w3', x1: 40, y1: -40, x2: 200, y2: -40 },
      { id: 'w4', x1: 80, y1: -120, x2: 260, y2: -120 }
    ],
    probes: [
      { id: 'p1', x: -220, y: -40, kind: 'V', unit: 'V', nodeName: 'N001', color: '#38bdf8', label: 'V_ESD_500V', labelDx: -10, labelDy: -30, visible: false },
      { id: 'p2', x: -80, y: -40, kind: 'V', unit: 'V', nodeName: 'N002', color: '#f43f5e', label: 'V_TVS', labelDx: -20, labelDy: -30, visible: true },
      { id: 'p3', x: 200, y: -40, kind: 'V', unit: 'V', nodeName: 'N003', color: '#10b981', label: 'V_GPIO_MCU', labelDx: 6, labelDy: -26, visible: true },
      { id: 'p4', x: -80, y: 0, kind: 'I', unit: 'A', traceKey: 'I(D_TVS)', nodeName: 'D_TVS', compName: 'D_TVS', color: '#f59e0b', label: 'I(D_TVS)', labelDx: -64, labelDy: 6, visible: true }
    ]
  },

  pcb_bypass_decoupling: {
    simType: 'TRAN',
    tranStop: '1.5u',
    tranStep: '2n',
    tranMethod: 'BE',
    components: [
      { id: 'c1', type: 'V', name: 'V_5V', x: -320, y: 0, rotation: 0, props: { wave: 'DC', dc: '5', acMag: '0' } },
      { id: 'c2', type: 'TRACE', name: 'TR_Pista', x: -220, y: -40, rotation: 0, props: { lengthMm: '50', widthMm: '0.3', copperUm: '35', planeHeightMm: '0' } },
      { id: 'c3', type: 'VIA', name: 'VIA_Vcc', x: -80, y: -40, rotation: 0, props: { drillMm: '0.3', pcbThicknessMm: '1.6', platingUm: '20', count: '1' } },
      { id: 'c4', type: 'SW', name: 'S_Bypass', x: 20, y: 0, rotation: 90, props: { state: 'CLOSED', rOn: '0.01', rOff: '100Meg' } },
      { id: 'c5', type: 'C', name: 'C_bypass', x: 20, y: 80, rotation: 90, props: { value: '470n', esr: '0.015' } },
      { id: 'c6', type: 'R', name: 'R_IC', x: 200, y: 0, rotation: 90, props: { value: '12' } },
      { id: 'c7', type: 'NMOS', name: 'Q_IC', x: 180, y: 80, rotation: 0, props: { model: '2N7000', vto: '1.8', kp: '2.5', lambda: '0.01', w: '1', l: '1' } },
      { id: 'c8', type: 'VPULSE', name: 'V_clk', x: 100, y: 120, rotation: 0, props: { wave: 'PULSE', dc: '0', acMag: '0', pulseV1: '0', pulseV2: '5', pulseFreq: '2Meg', pulseDuty: '25' } },
      { id: 'c9', type: 'GND', name: 'GND1', x: -320, y: 60, rotation: 0, props: {} },
      { id: 'c10', type: 'GND', name: 'GND2', x: 20, y: 140, rotation: 0, props: {} },
      { id: 'c11', type: 'GND', name: 'GND3', x: 200, y: 140, rotation: 0, props: {} },
      { id: 'c12', type: 'GND', name: 'GND4', x: 100, y: 180, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -320, y1: -40, x2: -260, y2: -40 },
      { id: 'w2', x1: -180, y1: -40, x2: -120, y2: -40 },
      { id: 'w3', x1: -40, y1: -40, x2: 200, y2: -40 },
      { id: 'w4', x1: 100, y1: 80, x2: 140, y2: 80 }
    ],
    probes: [
      { id: 'p1', x: -290, y: -40, kind: 'V', unit: 'V', nodeName: 'N001', color: '#38bdf8', label: 'V_5V_Fuente', labelDx: -30, labelDy: -34, visible: true },
      { id: 'p2', x: 110, y: -40, kind: 'V', unit: 'V', nodeName: 'N004', color: '#10b981', label: 'VCC_IC', labelDx: -18, labelDy: -34, visible: true },
      { id: 'p3', x: 20, y: 80, kind: 'I', unit: 'A', traceKey: 'I(C_bypass)', nodeName: 'C_bypass', compName: 'C_bypass', color: '#f59e0b', label: 'I(C_bypass)', labelDx: 14, labelDy: -8, visible: true },
      { id: 'p4', x: 200, y: 0, kind: 'I', unit: 'A', traceKey: 'I(R_IC)', nodeName: 'R_IC', compName: 'R_IC', color: '#a855f7', label: 'I(R_IC)', labelDx: 14, labelDy: -8, visible: true }
    ],
    notes: [
      { id: 'n_bypass', x: -300, y: 120, text: 'Cambia S_Bypass (CLOSED ↔ OPEN) en Propiedades\npara ver el colapso/rebote de VCC_IC sin desacoplo.' }
    ]
  },

  rectifier_230vac_ntc: {
    simType: 'TRAN',
    tranStop: '150m',
    tranStep: '200u',
    tranMethod: 'BE',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vac_230V', x: -360, y: 0, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '325', sinFreq: '50' } },
      { id: 'c2', type: 'R', name: 'R_red', x: -280, y: -40, rotation: 0, props: { value: '0.5' } },
      { id: 'c3', type: 'NTC', name: 'RT_NTC', x: -160, y: -40, rotation: 0, props: { model: 'NTC_5D15_INRUSH', r25: '15', beta: '2800', rthJa: '45', tauTh: '20' } },
      { id: 'c4', type: 'SW', name: 'S_Bypass', x: -160, y: -120, rotation: 0, props: { state: 'OPEN', rOn: '0.01', rOff: '100Meg' } },
      { id: 'c5', type: 'D', name: 'D1', x: -40, y: -40, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c6', type: 'D', name: 'D2', x: 40, y: -40, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c7', type: 'D', name: 'D3', x: -40, y: 40, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c8', type: 'D', name: 'D4', x: 40, y: 40, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c9', type: 'C', name: 'C_bulk', x: 140, y: 0, rotation: 90, props: { value: '470u', esr: '0.2', pkg: 'EL_12X20' } },
      { id: 'c10', type: 'R', name: 'R_load', x: 240, y: 0, rotation: 90, props: { value: '470' } },
      { id: 'c11', type: 'GND', name: 'GND1', x: -40, y: 100, rotation: 0, props: {} },
      { id: 'c12', type: 'GND', name: 'GND2', x: 140, y: 100, rotation: 0, props: {} },
      { id: 'c13', type: 'GND', name: 'GND3', x: 240, y: 100, rotation: 0, props: {} },
      { id: 'c14', type: 'R', name: 'R_ref', x: -260, y: 180, rotation: 90, props: { value: '1Meg' } },
      { id: 'c15', type: 'GND', name: 'GND4', x: -260, y: 240, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -360, y1: -40, x2: -320, y2: -40 },
      { id: 'w2', x1: -240, y1: -40, x2: -200, y2: -40 },
      { id: 'w3', x1: -200, y1: -40, x2: -200, y2: -120 },
      { id: 'w4', x1: -120, y1: -40, x2: -120, y2: -120 },
      { id: 'w5', x1: -120, y1: -40, x2: -100, y2: -40 },
      { id: 'w6', x1: -100, y1: -40, x2: -100, y2: 0 },
      { id: 'w7', x1: -100, y1: 0, x2: -40, y2: 0 },
      { id: 'w8', x1: -360, y1: 40, x2: -360, y2: 140 },
      { id: 'w9', x1: -360, y1: 140, x2: 0, y2: 140 },
      { id: 'w10', x1: 0, y1: 140, x2: 0, y2: 0 },
      { id: 'w11', x1: 0, y1: 0, x2: 40, y2: 0 },
      { id: 'w12', x1: -40, y1: -80, x2: 240, y2: -80 },
      { id: 'w13', x1: 140, y1: -80, x2: 140, y2: -40 },
      { id: 'w14', x1: 240, y1: -80, x2: 240, y2: -40 },
      { id: 'w15', x1: -40, y1: 80, x2: 240, y2: 80 },
      { id: 'w16', x1: 140, y1: 40, x2: 140, y2: 80 },
      { id: 'w17', x1: 240, y1: 40, x2: 240, y2: 80 }
    ],
    probes: [
      { id: 'p1', x: 140, y: -80, kind: 'V', unit: 'V', nodeName: 'N005', color: '#10b981', label: 'V_bus_DC', labelDx: -16, labelDy: -34, visible: true },
      { id: 'p2', x: -280, y: -40, kind: 'I', unit: 'A', traceKey: 'I(R_red)', nodeName: 'R_red', compName: 'R_red', color: '#f59e0b', label: 'I_inrush_AC', labelDx: -34, labelDy: 22, visible: true },
      { id: 'p3', x: -40, y: -40, kind: 'I', unit: 'A', traceKey: 'I(D1)', nodeName: 'D1', compName: 'D1', color: '#38bdf8', label: 'I(D1)', labelDx: -56, labelDy: -8, visible: false },
      { id: 'p4', x: -160, y: -40, kind: 'T', unit: '°C', traceKey: 'T(RT_NTC)', nodeName: 'RT_NTC', compName: 'RT_NTC', color: '#fb923c', label: 'T(RT_NTC)', labelDx: -28, labelDy: 22, visible: false },
      { id: 'pm1', kind: 'M', traceKey: 'MATH_pm1', label: 'I_inv_D1', expr: '(abs(I(D1)) - I(D1)) / 2', unit: 'A', color: '#f43f5e', visible: true },
      { id: 'pm2', kind: 'M', traceKey: 'MATH_pm2', label: 'V_inv_D1', expr: 'V(N005, N003)', unit: 'V', color: '#a855f7', visible: false }
    ],
    notes: [
      {
        id: 'n_ntc_in',
        x: -380,
        y: -260,
        text: '1) ENTRADA 230 VAC + PRECARGA NTC\n• 230 Vrms @ 50 Hz = 325 Vpk (R_red = 0.5 Ω simula línea).\n• RT_NTC (15 Ω @ 25 °C, τ=20 s) limita I_inrush_AC de ~43 A\n  a ~23 A (en paso por cero; >200 A sin NTC a 90° de fase).\n• T(RT_NTC) sube de 27 °C a ~68 °C en 150 ms bajando su R.\n• Prueba S_Bypass: OPEN (con NTC) ↔ CLOSED (sin NTC / relé).\n• R_ref (1 MΩ) solo aporta referencia SPICE al primario flotante.'
      },
      {
        id: 'n_ntc_rev',
        x: -10,
        y: -260,
        text: '2) ESTRÉS EN INVERSA DEL RECTIFICADOR (D1–D4)\n• I_inv_D1 aísla la corriente inversa de D1 (activa Normalizar o\n  deja solo I_inv_D1 para ver los ~7.0 nA de fuga a 27 °C).\n• Sube Temp. Ambiente a 100 °C para ver crecer I_R a ~1.17 µA,\n  o pon un diodo con BV < 325 V para ver la ruptura en inversa.\n• V_inv_D1 muestra VRRM ≈ 307 V con NTC (≈ 322 V con bypass).\n  (Modelo estático Shockley + BV, sin recuperación dinámica Qrr).'
      },
      {
        id: 'n_ntc_bus',
        x: 60,
        y: 145,
        text: '3) BUS DC Y FILTRADO BULK\n• V_bus_DC ≈ 295–306 Vdc (rizado ~11 Vpp @ 100 Hz) con NTC;\n  con S_Bypass CLOSED sube a ≈ 308–321 Vdc (~13 Vpp).\n• C_bulk (470 µF, ESR 0.2 Ω) + R_load (470 Ω ≈ 192–210 W).'
      }
    ]
  },

  rectifier_eload_inrush: {
    simType: 'TRAN',
    tranStop: '100m',
    tranStep: '200u',
    tranMethod: 'BE',
    components: [
      { id: 'c1', type: 'VAC', name: 'Vac_24V', x: -280, y: 0, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '34', sinFreq: '50' } },
      { id: 'c2', type: 'R', name: 'R_ser', x: -180, y: -40, rotation: 0, props: { value: '0.5' } },
      { id: 'c3', type: 'D', name: 'D1', x: -40, y: -40, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c4', type: 'D', name: 'D2', x: 40, y: -40, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c5', type: 'D', name: 'D3', x: -40, y: 40, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c6', type: 'D', name: 'D4', x: 40, y: 40, rotation: -90, props: { model: '1N4007', is: '7.02n', n: '1.77', bv: '1000', rs: '0.034' } },
      { id: 'c7', type: 'C', name: 'C_filt', x: 140, y: 0, rotation: 90, props: { value: '1000u', esr: '0.15', pkg: 'EL_12X20' } },
      { id: 'c8', type: 'ELOAD', name: 'LD1', x: 240, y: 0, rotation: 0, props: { mode: 'CC', iSet: '500m', rSet: '100', pSet: '1', i0: '1m', vScale: '1', k1: '10m', k2: '5m' } },
      { id: 'c9', type: 'GND', name: 'GND1', x: -40, y: 100, rotation: 0, props: {} },
      { id: 'c10', type: 'GND', name: 'GND2', x: 140, y: 100, rotation: 0, props: {} },
      { id: 'c11', type: 'GND', name: 'GND3', x: 240, y: 100, rotation: 0, props: {} },
      { id: 'c12', type: 'R', name: 'R_ref', x: -180, y: 180, rotation: 90, props: { value: '100k' } },
      { id: 'c13', type: 'GND', name: 'GND4', x: -180, y: 240, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -280, y1: -40, x2: -220, y2: -40 },
      { id: 'w2', x1: -140, y1: -40, x2: -100, y2: -40 },
      { id: 'w3', x1: -100, y1: -40, x2: -100, y2: 0 },
      { id: 'w4', x1: -100, y1: 0, x2: -40, y2: 0 },
      { id: 'w5', x1: -280, y1: 40, x2: -280, y2: 140 },
      { id: 'w6', x1: -280, y1: 140, x2: 0, y2: 140 },
      { id: 'w7', x1: 0, y1: 140, x2: 0, y2: 0 },
      { id: 'w8', x1: 0, y1: 0, x2: 40, y2: 0 },
      { id: 'w9', x1: -40, y1: -80, x2: 240, y2: -80 },
      { id: 'w10', x1: 140, y1: -80, x2: 140, y2: -40 },
      { id: 'w11', x1: 240, y1: -80, x2: 240, y2: -40 },
      { id: 'w12', x1: -40, y1: 80, x2: 240, y2: 80 },
      { id: 'w13', x1: 140, y1: 40, x2: 140, y2: 80 },
      { id: 'w14', x1: 240, y1: 40, x2: 240, y2: 80 }
    ],
    probes: [
      { id: 'p1', x: 140, y: -80, kind: 'V', unit: 'V', nodeName: 'N004', color: '#10b981', label: 'V_bus_DC', labelDx: -16, labelDy: -34, visible: true },
      { id: 'p2', x: -180, y: -40, kind: 'I', unit: 'A', traceKey: 'I(R_ser)', nodeName: 'R_ser', compName: 'R_ser', color: '#f59e0b', label: 'I_inrush_AC', labelDx: -36, labelDy: 22, visible: true },
      { id: 'p3', x: 140, y: 0, kind: 'I', unit: 'A', traceKey: 'I(C_filt)', nodeName: 'C_filt', compName: 'C_filt', color: '#00e5ff', label: 'I_ripple(C_filt)', labelDx: -24, labelDy: 26, visible: true },
      { id: 'p4', x: 240, y: 0, kind: 'I', unit: 'A', traceKey: 'I(LD1)', nodeName: 'LD1', compName: 'LD1', color: '#a855f7', label: 'I(LD1)', labelDx: 18, labelDy: -8, visible: false },
      { id: 'p5', x: 140, y: 0, kind: 'P', unit: 'W', traceKey: 'P(C_filt)', nodeName: 'C_filt', compName: 'C_filt', color: '#f43f5e', label: 'P_esr(C_filt)', labelDx: 16, labelDy: -26, visible: false }
    ],
    notes: [
      {
        id: 'n_inrush_info',
        x: -310,
        y: -235,
        text: '1) MEDICIÓN DE INRUSH CURRENT (ARRANQUE)\n• Vac_24V (34 Vpk @ 50 Hz) + R_ser (0.5 Ω) alimentan el puente.\n• I_inrush_AC muestra el pico inicial de carga de C_filt (~9.0 A)\n  frente a los pulsos de recarga estacionarios (~2.9 A).\n• R_ref (100 kΩ) da referencia SPICE al secundario flotante.'
      },
      {
        id: 'n_ripple_info',
        x: 50,
        y: -235,
        text: '2) RIPPLE CURRENT DEL CONDENSADOR (C1–C2 RMS)\n• En I_ripple(C_filt), el RMS global (~1.70 A) está inflado\n  por el inrush inicial.\n• Con Cursores activos (C1=25 ms, C2=75 ms = 5 ciclos 100 Hz)\n  lee "C1–C2 RMS" ≈ 0.95 Arms (o haz zoom en régimen permanente).\n• V_bus_DC ≈ 27.4–31.3 Vdc (~3.9 Vpp) con carga LD1 = 500 mA.'
      }
    ]
  },

  wurth_mlcc_vs_elec: {
    simType: 'AC',
    acStart: '100',
    acStop: '100Meg',
    acPoints: 40,
    components: [
      { id: 'c1', type: 'VAC', name: 'Vac_RF', x: -220, y: 0, rotation: 0, props: { wave: 'SIN', dc: '0', acMag: '1', sinOffset: '0', sinAmp: '1', sinFreq: '100k' } },
      { id: 'c2', type: 'R', name: 'R_mlcc', x: -80, y: -80, rotation: 0, props: { value: '10' } },
      { id: 'c3', type: 'CWURTH', name: 'CW_MLCC', x: 60, y: -40, rotation: 90, props: { mpn: '885012107004', filterKind: 'MLCC', filterApp: 'bypass', filterPkg: 'SMD 0805', filterQuery: '' } },
      { id: 'c4', type: 'R', name: 'R_elec', x: -80, y: 80, rotation: 0, props: { value: '10' } },
      { id: 'c5', type: 'CWURTH', name: 'CW_ELEC', x: 60, y: 120, rotation: 90, props: { mpn: '860010372001', filterKind: 'ELEC', filterApp: 'general', filterPkg: 'THT Radial', filterQuery: '' } },
      { id: 'c6', type: 'GND', name: 'GND1', x: -220, y: 60, rotation: 0, props: {} },
      { id: 'c7', type: 'GND', name: 'GND2', x: 60, y: 20, rotation: 0, props: {} },
      { id: 'c8', type: 'GND', name: 'GND3', x: 60, y: 180, rotation: 0, props: {} }
    ],
    wires: [
      { id: 'w1', x1: -220, y1: -40, x2: -160, y2: -40 },
      { id: 'w2', x1: -160, y1: -80, x2: -160, y2: 80 },
      { id: 'w3', x1: -160, y1: -80, x2: -120, y2: -80 },
      { id: 'w4', x1: -160, y1: 80, x2: -120, y2: 80 },
      { id: 'w5', x1: -40, y1: -80, x2: 60, y2: -80 },
      { id: 'w6', x1: -40, y1: 80, x2: 60, y2: 80 }
    ],
    probes: [
      { id: 'p1', x: 10, y: -80, kind: 'V', unit: 'V', nodeName: 'N002', color: '#00e5ff', label: 'Vout_MLCC_10u', labelDx: -10, labelDy: -34, visible: true },
      { id: 'p2', x: 10, y: 80, kind: 'V', unit: 'V', nodeName: 'N003', color: '#f59e0b', label: 'Vout_ELEC_10u', labelDx: -10, labelDy: -34, visible: true }
    ],
    notes: [
      {
        id: 'n_w_mlcc',
        x: 130,
        y: -115,
        text: 'RAMA SUPERIOR — MLCC WÜRTH 10 µF (WCAP-CSGP)\n• MPN: 885012107004 (SMD 0805, no polarizado)\n• ESR = 3.21 mΩ · ESL = 0.38 nH · SRF ≈ 2.57 MHz\n• Sigue atenuando hasta ~-70 dB en su SRF (2.57 MHz).'
      },
      {
        id: 'n_w_elec',
        x: 130,
        y: 55,
        text: 'RAMA INFERIOR — ELECTROLÍTICO WÜRTH 10 µF (WCAP-ATG8)\n• MPN: 860010372001 (THT Radial, polarizado +)\n• ESR = 2.49 Ω (775× mayor) · ESL = 4.11 nH · SRF ≈ 785 kHz\n• Por encima de ~10 kHz choca contra su suelo de ESR (~-14 dB)\n  y por encima de su SRF se vuelve inductivo y deja pasar el ruido.'
      }
    ]
  }
};
