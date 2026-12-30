/* =========================================================================
   ValstsIzdevumi — Latvijas valsts budžeta interaktīvā Sankija diagramma
   Exact integer-cent arithmetic | Valsts kase & Finanšu ministrija data
   ========================================================================= */

(function () {
  'use strict';

  // ---- STATE ----
  const state = {
    summary: null,
    officials: null,
    ekk7Cache: { 2025: null, 2026: null },
    year: 2025,
    cons: 'neto',      // 'neto' | 'bruto'
    btype: 'ALL',      // 'ALL' | 'P' | 'S' | 'Z'
    viewMode: 'ministries', // 'ministries' | 'ekk' | 'cofog' | 'full'
    drill: [],         // stack of { type, id, label, meta }
    showNames: true,
    selectedNode: null,
    graph: null,       // current computed Sankey graph { nodes, links, width, height, colHeaders }
    zoomBehavior: null,
    currentTransform: d3.zoomIdentity,
    totalStateCents: 0,
    ekk4Colors: {},
    cofogColors: {},
  };

  const PALETTE_EKK = [
    '#0ea5e9', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899',
    '#06b6d4', '#ef4444', '#6366f1', '#84cc16', '#f97316',
    '#14b8a6', '#a855f7', '#eab308', '#3b82f6', '#e11d48', '#64748b'
  ];
  const PALETTE_COFOG = [
    '#0891b2', '#e11d48', '#16a34a', '#9333ea', '#f59e0b',
    '#dc2626', '#2563eb', '#db2777', '#059669', '#64748b'
  ];
  const MONTHS_LV = ['Jan', 'Feb', 'Mar', 'Apr', 'Mai', 'Jūn', 'Jūl', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'];

  // ---- EXACT CENT FORMATTERS ----
  function fmtEur(cents) {
    const neg = cents < 0;
    const abs = Math.abs(Math.round(cents));
    const eur = Math.floor(abs / 100);
    const rem = abs % 100;
    const eurStr = eur.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
    const remStr = rem < 10 ? '0' + rem : '' + rem;
    return (neg ? '−' : '') + eurStr + ',' + remStr + '\u00A0€';
  }

  function fmtEurShort(cents) {
    const abs = Math.abs(cents) / 100;
    const sign = cents < 0 ? '−' : '';
    if (abs >= 1e9) return sign + (abs / 1e9).toFixed(2).replace('.', ',') + ' mljrd. €';
    if (abs >= 1e6) return sign + (abs / 1e6).toFixed(2).replace('.', ',') + ' milj. €';
    if (abs >= 1e3) return sign + (abs / 1e3).toFixed(1).replace('.', ',') + ' tūkst. €';
    return fmtEur(cents);
  }

  function fmtPct(part, total) {
    if (!total) return '0,00%';
    return ((part / total) * 100).toFixed(2).replace('.', ',') + '%';
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function trunc(s, n) {
    if (!s) return '';
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  function shortEkk4Name(full) {
    if (!full) return '';
    const m = full.match(/^(\d+)\s+(.*)$/);
    if (!m) return trunc(full, 44);
    const code = m[1];
    let text = m[2];
    const map = {
      '6000': 'Sociālie pabalsti un pensijas',
      '3000': 'Subsīdijas un dotācijas',
      '1000': 'Atlīdzība (algas un VSAOI)',
      '2000': 'Preces un pakalpojumi',
      '5000': 'Pamatkapitāla veidošana (investīcijas)',
      '7460': 'Uzturēšanas transferti pašvaldībām',
      '4000': 'Valsts parāda procentu izdevumi',
      '7600': 'Iemaksas Eiropas Savienības budžetā',
      '7470': 'Uzturēšanas transferti APP / augstskolām',
      '9580': 'ES fondu kapitālie transferti pašvaldībām',
      '7700': 'Starptautiskā sadarbība',
      '7350': 'Mērķtransferti APP un BNI',
      '7320': 'ES fondu uzturēšanas transferti pašvaldībām',
      '9710': 'Kapitālie transferti pašvaldībām',
      '9590': 'Mērķa kapitālie transferti APP/BNI',
      '9720': 'Pārējie kapitālie transferti APP/BNI',
    };
    return code + ' ' + (map[code] || trunc(text, 42));
  }

  // ---- OFFICIALS RESOLUTION ----
  function getMinOfficial(minCode) {
    const info = state.officials?.ministries?.[minCode];
    if (info) return info;
    return {
      short: 'Resors ' + minCode,
      color: '#64748b',
      head2026: 'Resora vadība',
      role2026: 'Atbildīgā amatpersona',
      admin2026: '—',
      adminRole2026: 'Administratīvā vadība',
      head2025: '—',
      url: 'https://www.mk.gov.lv',
    };
  }

  function getInstOfficial(instCode, minCode) {
    const instInfo = state.officials?.institutions?.[instCode];
    const minInfo = getMinOfficial(minCode);
    if (instInfo) {
      return {
        primaryName: instInfo.head,
        primaryRole: instInfo.role,
        minHead: minInfo.head2026,
        minRole: minInfo.role2026,
        minAdmin: minInfo.admin2026,
        minAdminRole: minInfo.adminRole2026,
        head2025: minInfo.head2025,
        url: minInfo.url,
        verifiedDirect: true,
      };
    }
    return {
      primaryName: minInfo.head2026,
      primaryRole: 'Padotības iestāde — atbildīgā resora vadība (' + minInfo.role2026 + ')',
      minHead: minInfo.head2026,
      minRole: minInfo.role2026,
      minAdmin: minInfo.admin2026,
      minAdminRole: minInfo.adminRole2026,
      head2025: minInfo.head2025,
      url: minInfo.url,
      verifiedDirect: false,
    };
  }

  function getNodePersonSummary(node) {
    if (node.kind === 'root') {
      return state.year === 2025
        ? 'Andris Kulbergs (MP 2026) · 2025: Evika Siliņa'
        : 'Andris Kulbergs (Ministru prezidents) · Kārlis Purgailis (FM)';
    }
    if (node.kind === 'min') {
      const m = getMinOfficial(node.code);
      if (state.year === 2025 && m.head2025 && m.head2025 !== m.head2026) {
        return m.head2026 + ' (2026) · 2025: ' + m.head2025;
      }
      return m.head2026 + (m.admin2026 && m.admin2026 !== m.head2026 ? ' · VS: ' + m.admin2026 : '');
    }
    if (node.kind === 'inst') {
      const io = getInstOfficial(node.code, node.minCode);
      return io.primaryName;
    }
    if (node.kind === 'prog' || node.kind === 'sub' || node.kind === 'ekk7') {
      if (node.instCode) {
        const io = getInstOfficial(node.instCode, node.minCode);
        return io.primaryName;
      }
      if (node.minCode) {
        const m = getMinOfficial(node.minCode);
        return m.head2026;
      }
    }
    if (node.kind === 'cofog') {
      return 'Starpnozaru valsts funkcija (COFOG)';
    }
    if (node.kind === 'ekk4') {
      if (node.minCode) return getMinOfficial(node.minCode).head2026;
      return 'Visu resoru izdevumu kategorija (EKK)';
    }
    return '';
  }

  // ---- DATA ACCESSORS ----
  function getActiveRows() {
    const raw = state.year === 2025 ? state.summary.rows2025 : state.summary.rows2026;
    const valIdx = state.cons === 'neto' ? 7 : 8;
    const btFilter = state.btype;
    const btypes = state.summary.btypes;
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i];
      if (btFilter !== 'ALL' && btypes[r[6]][0] !== btFilter) continue;
      const v = r[valIdx];
      if (v === 0) continue;
      out.push({
        mIdx: r[0], iIdx: r[1], pIdx: r[2], sIdx: r[3],
        cIdx: r[4], e4Idx: r[5], btIdx: r[6], val: v,
        neto: r[7], bruto: r[8],
      });
    }
    return out;
  }

  async function ensureEkk7(year) {
    if (state.ekk7Cache[year]) return state.ekk7Cache[year];
    const resp = await fetch(`data/ekk7_${year}.json`);
    const json = await resp.json();
    state.ekk7Cache[year] = json;
    return json;
  }

  // ---- GRAPH BUILDERS ----
  function addLink(linkMap, src, tgt, val) {
    if (val <= 0) return;
    const k = src + '->' + tgt;
    linkMap.set(k, (linkMap.get(k) || 0) + val);
  }

  function makeNodeMap() {
    const map = new Map();
    function ensure(id, props) {
      let n = map.get(id);
      if (!n) {
        n = Object.assign({ id, value: 0 }, props);
        map.set(id, n);
      }
      return n;
    }
    return { map, ensure };
  }

  async function buildCurrentGraph() {
    const rows = getActiveRows();
    state.totalStateCents = rows.reduce((a, r) => a + r.val, 0);

    const D = state.summary;
    const { map: nodeMap, ensure } = makeNodeMap();
    const linkMap = new Map();
    let colHeaders = [];
    let negativeAdjustments = [];

    const topDrill = state.drill.length ? state.drill[state.drill.length - 1] : null;

    if (!topDrill) {
      // ---- ROOT VIEWS ----
      const rootId = 'root';
      const rootLabel = state.year === 2025
        ? 'Latvijas valsts izdevumi 2025'
        : 'Latvijas valsts izdevumi 2026 (Jan–Nov)';
      ensure(rootId, { col: 0, kind: 'root', name: rootLabel, code: 'LV', color: '#9e3039', drillable: false });

      if (state.viewMode === 'ministries' || state.viewMode === 'full') {
        const isFull = state.viewMode === 'full';
        colHeaders = isFull
          ? ['Kopējais budžets', '30 Ministrijas un resori (atbildīgie)', 'Visas 169 valsts iestādes (vadītāji)', 'Lielākās programmas / EKK']
          : ['Kopējais budžets', '30 Ministrijas un resori (atbildīgie)', 'Galvenās iestādes (vadītāji)', 'Izdevumu veidi (EKK)'];

        // Pre-aggregate per ministry and per institution to decide grouping in compact vs full
        const instByMin = new Map();
        const progByInst = new Map();
        for (const r of rows) {
          const m = D.ministries[r.mIdx];
          const inst = D.institutions[r.iIdx];
          const mk = r.mIdx;
          if (!instByMin.has(mk)) instByMin.set(mk, new Map());
          const im = instByMin.get(mk);
          im.set(r.iIdx, (im.get(r.iIdx) || 0) + r.val);

          if (isFull) {
            if (!progByInst.has(r.iIdx)) progByInst.set(r.iIdx, new Map());
            const pm = progByInst.get(r.iIdx);
            pm.set(r.pIdx, (pm.get(r.pIdx) || 0) + r.val);
          }
        }

        // Determine top institutions per ministry for compact view (keep top 3 per ministry if > 4, group rest into "Pārējās iestādes")
        const keptInst = new Set();
        for (const [mIdx, im] of instByMin.entries()) {
          const sorted = Array.from(im.entries()).sort((a, b) => b[1] - a[1]);
          const limit = isFull ? 999 : 3;
          for (let k = 0; k < Math.min(limit, sorted.length); k++) keptInst.add(sorted[k][0]);
        }

        const keptProg = new Set();
        if (isFull) {
          for (const [iIdx, pm] of progByInst.entries()) {
            const sorted = Array.from(pm.entries()).sort((a, b) => b[1] - a[1]);
            for (let k = 0; k < Math.min(2, sorted.length); k++) keptProg.add(iIdx + ':' + sorted[k][0]);
          }
        }

        for (const r of rows) {
          if (r.val <= 0) continue;
          const m = D.ministries[r.mIdx];
          const mOff = getMinOfficial(m[0]);
          const mId = 'min:' + r.mIdx;
          ensure(mId, {
            col: 1, kind: 'min', mIdx: r.mIdx, code: m[0], name: m[1],
            resoraVeids: m[2], color: mOff.color, drillable: true, minCode: m[0],
          });
          addLink(linkMap, rootId, mId, r.val);

          const inst = D.institutions[r.iIdx];
          let iId;
          if (keptInst.has(r.iIdx)) {
            iId = 'inst:' + r.iIdx;
            ensure(iId, {
              col: 2, kind: 'inst', iIdx: r.iIdx, mIdx: r.mIdx,
              code: inst[0], name: inst[1], nmr: inst[2], minCode: m[0],
              color: mOff.color, drillable: true,
            });
          } else {
            iId = 'inst_other:' + r.mIdx;
            ensure(iId, {
              col: 2, kind: 'min_other_inst', mIdx: r.mIdx, minCode: m[0],
              code: m[0] + '.*', name: 'Pārējās ' + mOff.short + ' iestādes (klikšķini, lai izvērstu)',
              color: mOff.color, drillable: true,
            });
          }
          addLink(linkMap, mId, iId, r.val);

          if (!isFull) {
            const e4 = D.ekk4[r.e4Idx][0];
            const e4Id = 'ekk4:' + r.e4Idx;
            ensure(e4Id, {
              col: 3, kind: 'ekk4', e4Idx: r.e4Idx, code: e4.split(' ')[0],
              name: shortEkk4Name(e4), fullName: e4,
              color: state.ekk4Colors[r.e4Idx], drillable: true,
            });
            addLink(linkMap, iId, e4Id, r.val);
          } else {
            const p = D.programs[r.pIdx];
            const pk = r.iIdx + ':' + r.pIdx;
            let pId;
            if (keptProg.has(pk)) {
              pId = 'prog:' + r.iIdx + ':' + r.pIdx;
              ensure(pId, {
                col: 3, kind: 'prog', pIdx: r.pIdx, iIdx: r.iIdx, mIdx: r.mIdx,
                code: p[0], name: p[1], minCode: m[0], instCode: inst[0],
                color: mOff.color, drillable: true,
              });
            } else {
              pId = 'prog_other:' + r.iIdx;
              ensure(pId, {
                col: 3, kind: 'inst_other_prog', iIdx: r.iIdx, mIdx: r.mIdx,
                code: inst[0] + '.*', name: 'Citas programmas (' + trunc(inst[1], 28) + ')',
                minCode: m[0], instCode: inst[0], color: mOff.color, drillable: true,
              });
            }
            addLink(linkMap, iId, pId, r.val);
          }
        }
      } else if (state.viewMode === 'ekk') {
        colHeaders = ['Kopējais budžets', '30 Ministrijas un resori (atbildīgie)', 'Ekonomiskā klasifikācija (EKK)'];
        for (const r of rows) {
          if (r.val <= 0) continue;
          const m = D.ministries[r.mIdx];
          const mOff = getMinOfficial(m[0]);
          const mId = 'min:' + r.mIdx;
          ensure(mId, {
            col: 1, kind: 'min', mIdx: r.mIdx, code: m[0], name: m[1],
            resoraVeids: m[2], color: mOff.color, drillable: true, minCode: m[0],
          });
          addLink(linkMap, rootId, mId, r.val);

          const e4 = D.ekk4[r.e4Idx][0];
          const e4Id = 'ekk4:' + r.e4Idx;
          ensure(e4Id, {
            col: 2, kind: 'ekk4', e4Idx: r.e4Idx, code: e4.split(' ')[0],
            name: shortEkk4Name(e4), fullName: e4,
            color: state.ekk4Colors[r.e4Idx], drillable: true,
          });
          addLink(linkMap, mId, e4Id, r.val);
        }
      } else if (state.viewMode === 'cofog') {
        colHeaders = ['Kopējais budžets', 'Valdības funkcijas (COFOG)', '30 Ministrijas un resori', 'Izdevumu veidi (EKK)'];
        for (const r of rows) {
          if (r.val <= 0) continue;
          const c = D.cofog[r.cIdx];
          const cId = 'cofog:' + r.cIdx;
          ensure(cId, {
            col: 1, kind: 'cofog', cIdx: r.cIdx, code: c[0], name: c[1],
            color: state.cofogColors[r.cIdx], drillable: true,
          });
          addLink(linkMap, rootId, cId, r.val);

          const m = D.ministries[r.mIdx];
          const mOff = getMinOfficial(m[0]);
          const mId = 'min:' + r.mIdx;
          ensure(mId, {
            col: 2, kind: 'min', mIdx: r.mIdx, code: m[0], name: m[1],
            resoraVeids: m[2], color: mOff.color, drillable: true, minCode: m[0],
          });
          addLink(linkMap, cId, mId, r.val);

          const e4 = D.ekk4[r.e4Idx][0];
          const e4Id = 'ekk4:' + r.e4Idx;
          ensure(e4Id, {
            col: 3, kind: 'ekk4', e4Idx: r.e4Idx, code: e4.split(' ')[0],
            name: shortEkk4Name(e4), fullName: e4,
            color: state.ekk4Colors[r.e4Idx], drillable: true,
          });
          addLink(linkMap, mId, e4Id, r.val);
        }
      }
    } else if (topDrill.type === 'min') {
      // ---- DRILL INTO MINISTRY: Min -> ALL Institutions -> ALL Programs -> EKK4 ----
      const mIdx = topDrill.mIdx;
      const m = D.ministries[mIdx];
      const mOff = getMinOfficial(m[0]);
      const mId = 'min:' + mIdx;
      colHeaders = ['Resors / Ministrija', 'Visas iestādes (vadītāji)', 'Visas budžeta programmas', 'Izdevumu veidi (EKK)'];
      ensure(mId, {
        col: 0, kind: 'min', mIdx, code: m[0], name: m[1], resoraVeids: m[2],
        color: mOff.color, drillable: false, minCode: m[0],
      });
      for (const r of rows) {
        if (r.mIdx !== mIdx || r.val <= 0) continue;
        const inst = D.institutions[r.iIdx];
        const iId = 'inst:' + r.iIdx;
        ensure(iId, {
          col: 1, kind: 'inst', iIdx: r.iIdx, mIdx, code: inst[0], name: inst[1],
          nmr: inst[2], minCode: m[0], color: mOff.color, drillable: true,
        });
        addLink(linkMap, mId, iId, r.val);

        const p = D.programs[r.pIdx];
        const pId = 'prog:' + r.iIdx + ':' + r.pIdx;
        ensure(pId, {
          col: 2, kind: 'prog', pIdx: r.pIdx, iIdx: r.iIdx, mIdx, code: p[0], name: p[1],
          minCode: m[0], instCode: inst[0], color: mOff.color, drillable: true,
        });
        addLink(linkMap, iId, pId, r.val);

        const e4 = D.ekk4[r.e4Idx][0];
        const e4Id = 'ekk4:' + r.e4Idx;
        ensure(e4Id, {
          col: 3, kind: 'ekk4', e4Idx: r.e4Idx, code: e4.split(' ')[0],
          name: shortEkk4Name(e4), fullName: e4, minCode: m[0],
          color: state.ekk4Colors[r.e4Idx], drillable: false,
        });
        addLink(linkMap, pId, e4Id, r.val);
      }
    } else if (topDrill.type === 'inst') {
      // ---- DRILL INTO INSTITUTION: Inst -> Programs -> Subprograms -> EKK4 ----
      const iIdx = topDrill.iIdx;
      const inst = D.institutions[iIdx];
      const mIdx = topDrill.mIdx;
      const m = D.ministries[mIdx];
      const mOff = getMinOfficial(m[0]);
      const iId = 'inst:' + iIdx;
      colHeaders = ['Valsts iestāde', 'Budžeta programmas', 'Apakšprogrammas (dubultklikšķis → EKK7)', 'Izdevumu veidi (EKK)'];
      ensure(iId, {
        col: 0, kind: 'inst', iIdx, mIdx, code: inst[0], name: inst[1],
        nmr: inst[2], minCode: m[0], color: mOff.color, drillable: false,
      });
      for (const r of rows) {
        if (r.iIdx !== iIdx || r.val <= 0) continue;
        const p = D.programs[r.pIdx];
        const pId = 'prog:' + iIdx + ':' + r.pIdx;
        ensure(pId, {
          col: 1, kind: 'prog', pIdx: r.pIdx, iIdx, mIdx, code: p[0], name: p[1],
          minCode: m[0], instCode: inst[0], color: mOff.color, drillable: true,
        });
        addLink(linkMap, iId, pId, r.val);

        const s = D.subprograms[r.sIdx];
        const sId = 'sub:' + iIdx + ':' + r.sIdx;
        ensure(sId, {
          col: 2, kind: 'sub', sIdx: r.sIdx, pIdx: r.pIdx, iIdx, mIdx,
          code: s[0], name: s[1], minCode: m[0], instCode: inst[0],
          color: mOff.color, drillable: true,
        });
        addLink(linkMap, pId, sId, r.val);

        const e4 = D.ekk4[r.e4Idx][0];
        const e4Id = 'ekk4:' + r.e4Idx;
        ensure(e4Id, {
          col: 3, kind: 'ekk4', e4Idx: r.e4Idx, code: e4.split(' ')[0],
          name: shortEkk4Name(e4), fullName: e4, minCode: m[0], instCode: inst[0],
          color: state.ekk4Colors[r.e4Idx], drillable: false,
        });
        addLink(linkMap, sId, e4Id, r.val);
      }
    } else if (topDrill.type === 'prog' || topDrill.type === 'sub') {
      // ---- MICROSCOPIC CENT VIEW: Program/Subprogram -> EKK4 -> EVERY 7-LEVEL EKK CODE! ----
      const ekkData = await ensureEkk7(state.year);
      const valIdx = state.cons === 'neto' ? 5 : 6;
      const mIdx = topDrill.mIdx;
      const iIdx = topDrill.iIdx;
      const pIdx = topDrill.pIdx;
      const sIdx = topDrill.sIdx;
      const m = D.ministries[mIdx];
      const mOff = getMinOfficial(m[0]);
      const inst = iIdx != null ? D.institutions[iIdx] : null;

      if (topDrill.type === 'prog') {
        const p = D.programs[pIdx];
        const pId = 'prog_root:' + pIdx;
        colHeaders = ['Budžeta programma', 'Apakšprogrammas', 'EKK grupas (4. līm.)', 'Precīzie EKK 7. līmeņa kodi (līdz 0,01 €)'];
        ensure(pId, {
          col: 0, kind: 'prog', pIdx, iIdx, mIdx, code: p[0], name: p[1],
          minCode: m[0], instCode: inst ? inst[0] : null, color: mOff.color, drillable: false,
        });
        for (const r of ekkData.rows) {
          if (r[0] !== mIdx || r[2] !== pIdx) continue;
          if (iIdx != null && r[1] !== iIdx) continue;
          const v = r[valIdx];
          if (v === 0) continue;
          const e7 = ekkData.ekk7[r[4]];
          if (v < 0) {
            negativeAdjustments.push({ code: e7[0], name: e7[1], val: v });
            continue;
          }
          const s = D.subprograms[r[3]];
          const sId = 'sub:' + r[1] + ':' + r[3];
          ensure(sId, {
            col: 1, kind: 'sub', sIdx: r[3], pIdx, iIdx: r[1], mIdx, code: s[0], name: s[1],
            minCode: m[0], instCode: D.institutions[r[1]][0], color: mOff.color, drillable: true,
          });
          addLink(linkMap, pId, sId, v);

          const e4Name = e7[2];
          const e4Id = 'ekk4_str:' + e4Name;
          const e4ColorIdx = Math.max(0, D.ekk4.findIndex(x => x[0] === e4Name));
          ensure(e4Id, {
            col: 2, kind: 'ekk4', e4Idx: e4ColorIdx, code: e4Name.split(' ')[0],
            name: shortEkk4Name(e4Name), fullName: e4Name, minCode: m[0],
            color: state.ekk4Colors[e4ColorIdx] || '#38bdf8', drillable: false,
          });
          addLink(linkMap, sId, e4Id, v);

          const e7Id = 'ekk7:' + r[4];
          ensure(e7Id, {
            col: 3, kind: 'ekk7', e7Idx: r[4], code: e7[0], name: e7[0] + ' ' + e7[1],
            ekk4Name: e4Name, minCode: m[0], instCode: inst ? inst[0] : null,
            color: state.ekk4Colors[e4ColorIdx] || '#38bdf8', drillable: false,
          });
          addLink(linkMap, e4Id, e7Id, v);
        }
      } else {
        const s = D.subprograms[sIdx];
        const sId = 'sub_root:' + sIdx;
        colHeaders = ['Budžeta apakšprogramma', 'EKK grupas (4. līm.)', 'Precīzie EKK 7. līmeņa kodi (līdz 0,01 €)'];
        ensure(sId, {
          col: 0, kind: 'sub', sIdx, pIdx, iIdx, mIdx, code: s[0], name: s[1],
          minCode: m[0], instCode: inst ? inst[0] : null, color: mOff.color, drillable: false,
        });
        for (const r of ekkData.rows) {
          if (r[0] !== mIdx || r[3] !== sIdx) continue;
          if (iIdx != null && r[1] !== iIdx) continue;
          const v = r[valIdx];
          if (v === 0) continue;
          const e7 = ekkData.ekk7[r[4]];
          if (v < 0) {
            negativeAdjustments.push({ code: e7[0], name: e7[1], val: v });
            continue;
          }
          const e4Name = e7[2];
          const e4Id = 'ekk4_str:' + e4Name;
          const e4ColorIdx = Math.max(0, D.ekk4.findIndex(x => x[0] === e4Name));
          ensure(e4Id, {
            col: 1, kind: 'ekk4', e4Idx: e4ColorIdx, code: e4Name.split(' ')[0],
            name: shortEkk4Name(e4Name), fullName: e4Name, minCode: m[0],
            color: state.ekk4Colors[e4ColorIdx] || '#38bdf8', drillable: false,
          });
          addLink(linkMap, sId, e4Id, v);

          const e7Id = 'ekk7:' + r[4];
          ensure(e7Id, {
            col: 2, kind: 'ekk7', e7Idx: r[4], code: e7[0], name: e7[0] + ' ' + e7[1],
            ekk4Name: e4Name, minCode: m[0], instCode: inst ? inst[0] : null,
            color: state.ekk4Colors[e4ColorIdx] || '#38bdf8', drillable: false,
          });
          addLink(linkMap, e4Id, e7Id, v);
        }
      }
    } else if (topDrill.type === 'cofog') {
      const cIdx = topDrill.cIdx;
      const c = D.cofog[cIdx];
      const cId = 'cofog_root:' + cIdx;
      colHeaders = ['COFOG Funkcija', 'Ministrijas un resori', 'Iestādes (vadītāji)', 'Budžeta programmas'];
      ensure(cId, { col: 0, kind: 'cofog', cIdx, code: c[0], name: c[1], color: state.cofogColors[cIdx], drillable: false });
      for (const r of rows) {
        if (r.cIdx !== cIdx || r.val <= 0) continue;
        const m = D.ministries[r.mIdx];
        const mOff = getMinOfficial(m[0]);
        const mId = 'min:' + r.mIdx;
        ensure(mId, { col: 1, kind: 'min', mIdx: r.mIdx, code: m[0], name: m[1], resoraVeids: m[2], color: mOff.color, drillable: true, minCode: m[0] });
        addLink(linkMap, cId, mId, r.val);

        const inst = D.institutions[r.iIdx];
        const iId = 'inst:' + r.iIdx;
        ensure(iId, { col: 2, kind: 'inst', iIdx: r.iIdx, mIdx: r.mIdx, code: inst[0], name: inst[1], nmr: inst[2], minCode: m[0], color: mOff.color, drillable: true });
        addLink(linkMap, mId, iId, r.val);

        const p = D.programs[r.pIdx];
        const pId = 'prog:' + r.iIdx + ':' + r.pIdx;
        ensure(pId, { col: 3, kind: 'prog', pIdx: r.pIdx, iIdx: r.iIdx, mIdx: r.mIdx, code: p[0], name: p[1], minCode: m[0], instCode: inst[0], color: mOff.color, drillable: true });
        addLink(linkMap, iId, pId, r.val);
      }
    } else if (topDrill.type === 'ekk4') {
      const e4Idx = topDrill.e4Idx;
      const e4 = D.ekk4[e4Idx][0];
      const e4Id = 'ekk4_root:' + e4Idx;
      colHeaders = ['Ekonomiskā kategorija (EKK)', 'Ministrijas un resori', 'Iestādes (vadītāji)'];
      ensure(e4Id, { col: 0, kind: 'ekk4', e4Idx, code: e4.split(' ')[0], name: shortEkk4Name(e4), fullName: e4, color: state.ekk4Colors[e4Idx], drillable: false });
      for (const r of rows) {
        if (r.e4Idx !== e4Idx || r.val <= 0) continue;
        const m = D.ministries[r.mIdx];
        const mOff = getMinOfficial(m[0]);
        const mId = 'min:' + r.mIdx;
        ensure(mId, { col: 1, kind: 'min', mIdx: r.mIdx, code: m[0], name: m[1], resoraVeids: m[2], color: mOff.color, drillable: true, minCode: m[0] });
        addLink(linkMap, e4Id, mId, r.val);

        const inst = D.institutions[r.iIdx];
        const iId = 'inst:' + r.iIdx;
        ensure(iId, { col: 2, kind: 'inst', iIdx: r.iIdx, mIdx: r.mIdx, code: inst[0], name: inst[1], nmr: inst[2], minCode: m[0], color: mOff.color, drillable: true });
        addLink(linkMap, mId, iId, r.val);
      }
    }

    // Build arrays & compute exact node values
    const links = [];
    const inSum = new Map();
    const outSum = new Map();
    for (const [k, val] of linkMap.entries()) {
      const [source, target] = k.split('->');
      links.push({ source, target, value: val });
      outSum.set(source, (outSum.get(source) || 0) + val);
      inSum.set(target, (inSum.get(target) || 0) + val);
    }
    const nodes = [];
    for (const n of nodeMap.values()) {
      n.value = Math.max(inSum.get(n.id) || 0, outSum.get(n.id) || 0);
      n.inLinks = [];
      n.outLinks = [];
      if (n.value > 0) nodes.push(n);
    }

    const nodeById = new Map(nodes.map(n => [n.id, n]));
    for (const l of links) {
      l.sourceNode = nodeById.get(l.source);
      l.targetNode = nodeById.get(l.target);
      if (l.sourceNode && l.targetNode) {
        l.sourceNode.outLinks.push(l);
        l.targetNode.inLinks.push(l);
      }
    }

    const viewTotal = nodes.filter(n => n.col === 0).reduce((a, n) => a + n.value, 0);
    return {
      nodes,
      links: links.filter(l => l.sourceNode && l.targetNode),
      colHeaders,
      viewTotal,
      negativeAdjustments,
    };
  }

  // ---- CUSTOM MULTI-COLUMN SANKEY LAYOUT ENGINE ----
  function computeSankeyLayout(graph) {
    const numCols = Math.max(...graph.nodes.map(n => n.col)) + 1;
    const cols = Array.from({ length: numCols }, () => []);
    for (const n of graph.nodes) cols[n.col].push(n);

    // Sort col 0 descending, then sort subsequent columns by primary parent order to minimize crossings
    cols[0].sort((a, b) => b.value - a.value);
    for (let c = 1; c < numCols; c++) {
      // Assign rough parent rank
      const parentPos = new Map();
      cols[c - 1].forEach((pn, idx) => parentPos.set(pn.id, idx));
      cols[c].sort((a, b) => {
        // If column is EKK4 (shared sink), sort descending by value
        if (a.kind === 'ekk4' && b.kind === 'ekk4') return b.value - a.value;
        const pa = a.inLinks.length ? a.inLinks.reduce((best, l) => l.value > best.value ? l : best, a.inLinks[0]) : null;
        const pb = b.inLinks.length ? b.inLinks.reduce((best, l) => l.value > best.value ? l : best, b.inLinks[0]) : null;
        const ra = pa ? (parentPos.get(pa.source) ?? 9999) : 9999;
        const rb = pb ? (parentPos.get(pb.source) ?? 9999) : 9999;
        if (ra !== rb) return ra - rb;
        return b.value - a.value;
      });
    }

    const maxNodesInCol = Math.max(...cols.map(c => c.length));
    const colGap = numCols === 4 ? 460 : numCols === 3 ? 540 : 580;
    const nodeWidth = 22;
    const marginTop = 64;
    const marginLeft = 48;
    const marginRight = 420;
    const marginBottom = 60;

    // Choose generous height based on density so labels have breathing room when zooming
    const nodePad = maxNodesInCol > 120 ? 12 : maxNodesInCol > 45 ? 16 : 22;
    const minNodeH = maxNodesInCol > 120 ? 10 : maxNodesInCol > 45 ? 16 : 24;
    const idealBodyH = Math.max(960, maxNodesInCol * (minNodeH + nodePad) + 320);

    // Position each column
    let maxCanvasH = idealBodyH;
    for (let c = 0; c < numCols; c++) {
      const list = cols[c];
      const totalVal = list.reduce((a, n) => a + n.value, 0) || 1;
      const availForProportional = Math.max(400, idealBodyH - list.length * (nodePad + minNodeH * 0.4));

      // Compute heights with guaranteed minNodeH
      let y = marginTop;
      const x = marginLeft + c * colGap;
      for (const n of list) {
        const rawH = (n.value / totalVal) * availForProportional;
        const h = Math.max(minNodeH, rawH);
        n.x0 = x;
        n.x1 = x + nodeWidth;
        n.y0 = y;
        n.y1 = y + h;
        n.h = h;
        y += h + nodePad;
      }
      if (y + marginBottom > maxCanvasH) maxCanvasH = y + marginBottom;
    }

    // Center shorter columns vertically inside maxCanvasH
    for (let c = 0; c < numCols; c++) {
      const list = cols[c];
      if (!list.length) continue;
      const colH = list[list.length - 1].y1 - list[0].y0;
      const availH = maxCanvasH - marginTop - marginBottom;
      if (colH < availH * 0.92) {
        const shift = (availH - colH) * 0.18;
        for (const n of list) { n.y0 += shift; n.y1 += shift; }
      }
    }

    // Compute link vertical slots on source & target
    for (const n of graph.nodes) {
      n.outLinks.sort((a, b) => a.targetNode.y0 - b.targetNode.y0);
      n.inLinks.sort((a, b) => a.sourceNode.y0 - b.sourceNode.y0);

      const outTotal = n.outLinks.reduce((s, l) => s + l.value, 0) || 1;
      let yOut = n.y0;
      for (const l of n.outLinks) {
        const lh = (l.value / outTotal) * n.h;
        l.sy0 = yOut;
        l.sy1 = yOut + lh;
        l.sw = lh;
        yOut += lh;
      }

      const inTotal = n.inLinks.reduce((s, l) => s + l.value, 0) || 1;
      let yIn = n.y0;
      for (const l of n.inLinks) {
        const lh = (l.value / inTotal) * n.h;
        l.ty0 = yIn;
        l.ty1 = yIn + lh;
        l.tw = lh;
        yIn += lh;
      }
    }

    graph.cols = cols;
    graph.width = marginLeft + (numCols - 1) * colGap + nodeWidth + marginRight;
    graph.height = maxCanvasH;
    graph.marginTop = marginTop;
    graph.colGap = colGap;
    graph.marginLeft = marginLeft;
    return graph;
  }

  function linkPathD(l) {
    const x0 = l.sourceNode.x1;
    const x1 = l.targetNode.x0;
    const mx = (x0 + x1) / 2;
    const sy = (l.sy0 + l.sy1) / 2;
    const ty = (l.ty0 + l.ty1) / 2;
    // Ribbon polygon (smooth cubic Bezier top + bottom) so varying source/target thicknesses look silky!
    const minHalf = 0.75;
    const s0 = Math.min(l.sy0, sy - minHalf);
    const s1 = Math.max(l.sy1, sy + minHalf);
    const t0 = Math.min(l.ty0, ty - minHalf);
    const t1 = Math.max(l.ty1, ty + minHalf);
    return `M${x0},${s0} C${mx},${s0} ${mx},${t0} ${x1},${t0} L${x1},${t1} C${mx},${t1} ${mx},${s1} ${x0},${s1} Z`;
  }

  // ---- RENDER SANKEY SVG + MINIMAP ----
  function renderSankey(graph, autoFit = true) {
    state.graph = graph;
    const svg = d3.select('#sankeySvg');
    const defs = d3.select('#sankeyDefs');
    const vp = d3.select('#viewport');
    defs.selectAll('*').remove();
    vp.selectAll('*').remove();

    // Column Headers
    const headerG = vp.append('g').attr('class', 'sk-headers');
    graph.colHeaders.forEach((txt, c) => {
      headerG.append('text')
        .attr('class', 'sk-col-header')
        .attr('x', graph.marginLeft + c * graph.colGap)
        .attr('y', 34)
        .text(txt);
    });

    // Gradients for links (by source color -> target color)
    const gradCache = new Set();
    function getGradId(c1, c2) {
      const key = ('g_' + c1 + '_' + c2).replace(/[^a-zA-Z0-9_]/g, '');
      if (!gradCache.has(key)) {
        gradCache.add(key);
        const lg = defs.append('linearGradient')
          .attr('id', key).attr('gradientUnits', 'userSpaceOnUse')
          .attr('x1', 0).attr('x2', 1);
        lg.append('stop').attr('offset', '0%').attr('stop-color', c1);
        lg.append('stop').attr('offset', '100%').attr('stop-color', c2);
      }
      return key;
    }

    // Links (filled ribbon paths)
    const linkG = vp.append('g').attr('class', 'sk-links');
    const linkSel = linkG.selectAll('path')
      .data(graph.links)
      .join('path')
      .attr('class', 'sk-link')
      .attr('d', linkPathD)
      .style('fill', d => d.sourceNode.color || '#38bdf8')
      .style('fill-opacity', 0.28)
      .style('stroke', 'none')
      .on('mouseenter', function (ev, d) {
        d3.select(this).style('fill-opacity', 0.72);
        showLinkTooltip(ev, d);
      })
      .on('mousemove', moveTooltip)
      .on('mouseleave', function () {
        d3.select(this).style('fill-opacity', 0.28);
        hideTooltip();
      })
      .on('click', (ev, d) => {
        ev.stopPropagation();
        selectNode(d.targetNode);
      });

    // Nodes
    const nodeG = vp.append('g').attr('class', 'sk-nodes');
    const nodeSel = nodeG.selectAll('g')
      .data(graph.nodes)
      .join('g')
      .attr('class', 'sk-node')
      .attr('data-id', d => d.id)
      .on('mouseenter', function (ev, d) {
        highlightConnected(d, nodeSel, linkSel);
        showNodeTooltip(ev, d);
      })
      .on('mousemove', moveTooltip)
      .on('mouseleave', function () {
        clearHighlight(nodeSel, linkSel);
        hideTooltip();
      })
      .on('click', (ev, d) => {
        ev.stopPropagation();
        selectNode(d);
      })
      .on('dblclick', (ev, d) => {
        ev.stopPropagation();
        if (d.drillable) drillIntoNode(d);
      });

    nodeSel.append('rect')
      .attr('x', d => d.x0)
      .attr('y', d => d.y0)
      .attr('width', d => d.x1 - d.x0)
      .attr('height', d => Math.max(2, d.h))
      .attr('fill', d => d.color || '#38bdf8');

    // Labels directly beside each node
    const labelG = nodeSel.append('g').attr('class', 'sk-label-group');
    labelG.each(function (d) {
      const g = d3.select(this);
      const lx = d.x1 + 10;
      const midY = d.y0 + d.h / 2;
      const isTall = d.h >= 40;
      const isMed = d.h >= 22;
      const titleSize = d.col === 0 ? 15 : isTall ? 13 : isMed ? 11.5 : 9.5;
      const subSize = isTall ? 11 : isMed ? 10 : 8.5;
      const maxChars = d.col === graph.cols.length - 1 ? 54 : 38;

      const person = state.showNames ? getNodePersonSummary(d) : '';
      const hasPerson = !!person && d.kind !== 'cofog' && !(d.kind === 'ekk4' && !d.minCode);

      if (isTall && hasPerson) {
        g.append('text').attr('class', 'sk-label-title')
          .attr('x', lx).attr('y', midY - 12).attr('font-size', titleSize)
          .text(trunc(d.name, maxChars));
        g.append('text').attr('class', 'sk-label-val')
          .attr('x', lx).attr('y', midY + 3).attr('font-size', subSize)
          .text(`${fmtEur(d.value)} (${fmtPct(d.value, graph.viewTotal)})`);
        g.append('text').attr('class', 'sk-label-person')
          .attr('x', lx).attr('y', midY + 17).attr('font-size', subSize)
          .text('👤 ' + trunc(person, maxChars + 6));
      } else if (isMed) {
        g.append('text').attr('class', 'sk-label-title')
          .attr('x', lx).attr('y', midY - 2).attr('font-size', titleSize)
          .text(trunc(d.name, maxChars));
        const line2 = hasPerson
          ? `${fmtEur(d.value)} · 👤 ${trunc(person, 28)}`
          : `${fmtEur(d.value)} (${fmtPct(d.value, graph.viewTotal)})`;
        g.append('text').attr('class', 'sk-label-val')
          .attr('x', lx).attr('y', midY + 11).attr('font-size', subSize)
          .text(line2);
      } else {
        // Compact single line — razor sharp when zooming in!
        const single = hasPerson
          ? `${trunc(d.name, 30)} · ${fmtEur(d.value)} · 👤 ${trunc(person, 24)}`
          : `${trunc(d.name, 36)} · ${fmtEur(d.value)}`;
        g.append('text').attr('class', 'sk-label-title')
          .attr('x', lx).attr('y', midY + 3).attr('font-size', titleSize)
          .text(single);
      }
    });

    // Update KPI bar
    document.getElementById('kpiTotal').textContent = fmtEur(graph.viewTotal);
    const minCount = new Set(graph.nodes.filter(n => n.mIdx != null).map(n => n.mIdx)).size;
    const instCount = new Set(graph.nodes.filter(n => n.iIdx != null).map(n => n.iIdx)).size;
    document.getElementById('kpiCounts').textContent = `${graph.nodes.length} mezgli · ${graph.links.length} plūsmas`;
    document.getElementById('minimapNodes').textContent = `${graph.nodes.length} mezgli`;

    renderMinimap(graph);
    if (autoFit) fitToStage(false, true);
    else updateMinimapViewport();
  }

  function highlightConnected(node, nodeSel, linkSel) {
    const connectedIds = new Set([node.id]);
    const connectedLinks = new Set();
    // Walk upstream & downstream
    function walkUp(n) {
      for (const l of n.inLinks) {
        connectedLinks.add(l);
        if (!connectedIds.has(l.source)) { connectedIds.add(l.source); walkUp(l.sourceNode); }
      }
    }
    function walkDown(n) {
      for (const l of n.outLinks) {
        connectedLinks.add(l);
        if (!connectedIds.has(l.target)) { connectedIds.add(l.target); walkDown(l.targetNode); }
      }
    }
    walkUp(node);
    walkDown(node);

    nodeSel.classed('dimmed', d => !connectedIds.has(d.id));
    linkSel
      .style('fill-opacity', d => connectedLinks.has(d) ? 0.68 : 0.06);
  }

  function clearHighlight(nodeSel, linkSel) {
    nodeSel.classed('dimmed', false);
    linkSel.style('fill-opacity', 0.28);
  }

  // ---- ZOOM, PAN & MINIMAP ----
  function initZoom() {
    const svg = d3.select('#sankeySvg');
    const vp = d3.select('#viewport');
    state.zoomBehavior = d3.zoom()
      .scaleExtent([0.12, 24])
      .on('zoom', (ev) => {
        state.currentTransform = ev.transform;
        vp.attr('transform', ev.transform);
        document.getElementById('zoomLevel').textContent = Math.round(ev.transform.k * 100) + '%';
        updateMinimapViewport();
      });
    svg.call(state.zoomBehavior).on('dblclick.zoom', null);
  }

  function fitToStage(animate = true, preferReadable = false) {
    if (!state.graph) return;
    const wrap = document.getElementById('stageWrap');
    const w = wrap.clientWidth || 1000;
    const h = wrap.clientHeight || 700;
    const gw = state.graph.width;
    const gh = state.graph.height;
    const fitBoth = Math.min((w - 36) / gw, (h - 56) / gh, 1.15);
    const fitWidth = Math.min((w - 36) / gw, 1.0);
    // On initial render of very tall diagrams, use width-fit (readable text!) aligned near top
    const scale = preferReadable && fitBoth < 0.42 ? Math.min(fitWidth, 0.56) : fitBoth;
    const tx = Math.max(16, (w - gw * scale) / 2);
    const ty = preferReadable && fitBoth < 0.42 ? 44 : 20;
    const t = d3.zoomIdentity.translate(tx, ty).scale(scale);
    const svg = d3.select('#sankeySvg');
    if (animate) svg.transition().duration(420).call(state.zoomBehavior.transform, t);
    else svg.call(state.zoomBehavior.transform, t);
  }

  function zoomToNode(node) {
    if (!node || !state.graph) return;
    const wrap = document.getElementById('stageWrap');
    const w = wrap.clientWidth || 1000;
    const h = wrap.clientHeight || 700;
    const targetScale = Math.min(4.5, Math.max(1.05, 160 / Math.max(20, node.h)));
    const cx = node.x0 + 140;
    const cy = (node.y0 + node.y1) / 2;
    const tx = w / 2 - cx * targetScale;
    const ty = h / 2 - cy * targetScale;
    d3.select('#sankeySvg')
      .transition().duration(500)
      .call(state.zoomBehavior.transform, d3.zoomIdentity.translate(tx, ty).scale(targetScale));
  }

  function renderMinimap(graph) {
    const mm = d3.select('#minimapSvg');
    mm.selectAll('*').remove();
    const mw = 220, mh = 140;
    const sx = (mw - 12) / graph.width;
    const sy = (mh - 12) / graph.height;
    const s = Math.min(sx, sy);
    const ox = (mw - graph.width * s) / 2;
    const oy = (mh - graph.height * s) / 2;
    graph._mm = { s, ox, oy };

    const g = mm.append('g').attr('transform', `translate(${ox},${oy}) scale(${s})`);
    g.selectAll('rect')
      .data(graph.nodes)
      .join('rect')
      .attr('x', d => d.x0)
      .attr('y', d => d.y0)
      .attr('width', d => Math.max(24, d.x1 - d.x0))
      .attr('height', d => Math.max(14, d.h))
      .attr('fill', d => d.color || '#38bdf8')
      .attr('opacity', 0.85);

    mm.append('rect').attr('id', 'mmViewport').attr('class', 'minimap-viewport');

    // Click / drag on minimap to pan
    mm.on('mousedown', function (ev) {
      const panAt = (e) => {
        const rect = this.getBoundingClientRect();
        const mx = (e.clientX - rect.left) * (mw / rect.width);
        const my = (e.clientY - rect.top) * (mh / rect.height);
        const gx = (mx - ox) / s;
        const gy = (my - oy) / s;
        const wrap = document.getElementById('stageWrap');
        const k = state.currentTransform.k;
        const tx = wrap.clientWidth / 2 - gx * k;
        const ty = wrap.clientHeight / 2 - gy * k;
        d3.select('#sankeySvg').call(state.zoomBehavior.transform, d3.zoomIdentity.translate(tx, ty).scale(k));
      };
      panAt(ev);
      const onMove = (e) => panAt(e);
      const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
    updateMinimapViewport();
  }

  function updateMinimapViewport() {
    if (!state.graph || !state.graph._mm) return;
    const { s, ox, oy } = state.graph._mm;
    const wrap = document.getElementById('stageWrap');
    const t = state.currentTransform;
    const vx0 = (-t.x) / t.k;
    const vy0 = (-t.y) / t.k;
    const vw = wrap.clientWidth / t.k;
    const vh = wrap.clientHeight / t.k;
    d3.select('#mmViewport')
      .attr('x', ox + vx0 * s)
      .attr('y', oy + vy0 * s)
      .attr('width', Math.max(8, vw * s))
      .attr('height', Math.max(8, vh * s));
  }

  // ---- TOOLTIPS ----
  const tooltipEl = document.getElementById('tooltip');
  function showNodeTooltip(ev, d) {
    const person = getNodePersonSummary(d);
    const kindLabels = {
      root: 'Valsts kopbudžets', min: 'Ministrija / Resors', inst: 'Valsts iestāde',
      prog: 'Budžeta programma', sub: 'Apakšprogramma', ekk4: 'EKK kategorija (4. līm.)',
      ekk7: 'EKK detalizētais kods (7. līm.)', cofog: 'COFOG funkcija',
      min_other_inst: 'Apvienotās padotības iestādes', inst_other_prog: 'Apvienotās programmas',
    };
    tooltipEl.innerHTML = `
      <div class="tt-title">${escHtml(d.name)}</div>
      <div>
        <span class="tt-val">${fmtEur(d.value)}</span>
        <span class="tt-pct">${fmtPct(d.value, state.graph.viewTotal)} no skata</span>
      </div>
      <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">${kindLabels[d.kind] || d.kind}${d.code ? ' · Kods: ' + escHtml(d.code) : ''}</div>
      ${person ? `<div class="tt-person"><span>Atbildīgā amatpersona</span>👤 ${escHtml(person)}</div>` : ''}
      ${d.drillable ? `<div class="tt-hint">💡 Dubultklikšķini, lai iedziļinātos līdz centam</div>` : ''}
    `;
    tooltipEl.classList.remove('hidden');
    moveTooltip(ev);
  }

  function showLinkTooltip(ev, l) {
    tooltipEl.innerHTML = `
      <div class="tt-title">${escHtml(trunc(l.sourceNode.name, 42))} → ${escHtml(trunc(l.targetNode.name, 42))}</div>
      <div>
        <span class="tt-val">${fmtEur(l.value)}</span>
        <span class="tt-pct">${fmtPct(l.value, l.sourceNode.value)} no avota</span>
      </div>
      <div class="tt-hint">${fmtPct(l.value, state.graph.viewTotal)} no kopējā skata budžeta</div>
    `;
    tooltipEl.classList.remove('hidden');
    moveTooltip(ev);
  }

  function moveTooltip(ev) {
    const pad = 16;
    let x = ev.clientX + pad;
    let y = ev.clientY + pad;
    const w = tooltipEl.offsetWidth || 320;
    const h = tooltipEl.offsetHeight || 120;
    if (x + w > window.innerWidth - 12) x = ev.clientX - w - pad;
    if (y + h > window.innerHeight - 12) y = ev.clientY - h - pad;
    tooltipEl.style.left = Math.max(8, x) + 'px';
    tooltipEl.style.top = Math.max(8, y) + 'px';
  }

  function hideTooltip() { tooltipEl.classList.add('hidden'); }

  // ---- INSPECTOR DRAWER ----
  function selectNode(node) {
    state.selectedNode = node;
    d3.selectAll('.sk-node').classed('selected', d => d.id === node.id);
    document.getElementById('inspector').classList.remove('collapsed');
    document.getElementById('inspReopen').classList.add('hidden');
    renderInspector(node);
  }

  function renderInspector(node) {
    const D = state.summary;
    const kindNames = {
      root: 'Valsts kopbudžets', min: 'Ministrija / Resors', inst: 'Valsts iestāde',
      prog: 'Budžeta programma', sub: 'Apakšprogramma', ekk4: 'EKK 4. līmenis',
      ekk7: 'EKK 7. līmenis (centu precizitāte)', cofog: 'COFOG funkcija',
      min_other_inst: 'Pārējās iestādes', inst_other_prog: 'Pārējās programmas',
    };
    document.getElementById('inspKind').textContent = kindNames[node.kind] || node.kind;
    document.getElementById('inspCode').textContent = node.code ? 'Kods ' + node.code : '';
    document.getElementById('inspTitle').textContent = node.fullName || node.name;

    const body = document.getElementById('inspBody');
    body.scrollTop = 0;
    const pctState = fmtPct(node.value, state.totalStateCents);
    const pctView = fmtPct(node.value, state.graph.viewTotal);

    // Build Responsible Official Card
    let personHtml = '';
    if (node.kind === 'root') {
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">👤 Politiskā un fiskālā atbildība</div>
          <div class="person-name">Andris Kulbergs <small style="font-weight:500;color:var(--text-dim)">(Ministru prezidents)</small></div>
          <div class="person-role">44. Ministru kabinets (apstiprināts 17.11.2026.)</div>
          <div class="person-extra">
            <div><strong>Finanšu ministrs:</strong> Kārlis Purgailis (FM valsts sekr. Baiba Bāne)</div>
            <div><strong>Valsts kases pārvaldnieks:</strong> Kaspars Āboliņš</div>
            <div><strong>Valsts kontrolieris:</strong> Edgars Korčagins</div>
            <div><strong>2025. gada valdība:</strong> Evika Siliņa (MP) · Arvils Ašeradens (FM)</div>
          </div>
        </div>`;
    } else if (node.kind === 'min' || node.kind === 'min_other_inst') {
      const m = getMinOfficial(node.minCode || node.code);
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">👤 Atbildīgās amatpersonas (${escHtml(node.resoraVeids || 'Resors')})</div>
          <div class="person-name">${escHtml(m.head2026)}</div>
          <div class="person-role">${escHtml(m.role2026)}</div>
          <div class="person-extra">
            <div><strong>Administratīvā vadība:</strong> ${escHtml(m.admin2026)} (${escHtml(m.adminRole2026)})</div>
            <div><strong>2025. g. izpildes periodā:</strong> ${escHtml(m.head2025)}</div>
            <div><strong>Oficiālā vietne:</strong> <a href="${escHtml(m.url)}" target="_blank" rel="noopener" style="color:var(--accent)">${escHtml(m.url)}</a></div>
          </div>
        </div>`;
    } else if (node.kind === 'inst' || node.kind === 'inst_other_prog' || ((node.kind === 'prog' || node.kind === 'sub' || node.kind === 'ekk7') && node.minCode)) {
      const io = node.instCode ? getInstOfficial(node.instCode, node.minCode) : getInstOfficial(node.code, node.minCode);
      personHtml = `
        <div class="person-card">
          <div class="person-card-label">👤 Atbildīgā amatpersona${io.verifiedDirect ? ' (tiešā iestādes vadība)' : ' (resora pārraudzība)'}</div>
          <div class="person-name">${escHtml(io.primaryName)}</div>
          <div class="person-role">${escHtml(io.primaryRole)}</div>
          <div class="person-extra">
            <div><strong>Nozares ministrs / vadītājs:</strong> ${escHtml(io.minHead)} (${escHtml(io.minRole)})</div>
            <div><strong>Valsts sekretārs:</strong> ${escHtml(io.minAdmin)}</div>
            ${node.nmr ? `<div><strong>Iestādes NMR reģ. nr.:</strong> <span class="mono">${escHtml(node.nmr)}</span></div>` : ''}
            <div><strong>2025. g. ministrs:</strong> ${escHtml(io.head2025)}</div>
          </div>
        </div>`;
    }

    // Plan comparison & monthly chart for Ministry or Root
    let extraStatsHtml = '';
    if (node.kind === 'root' || node.kind === 'min') {
      const minCode = node.kind === 'min' ? node.code : null;
      const planCents = minCode ? (D.plan2026ByMin[minCode] || 0) : D.meta.plan2026Total;
      const monthlyObj = state.year === 2025 ? D.monthly2025 : D.monthly2026;
      const months = new Array(12).fill(0);
      if (minCode && monthlyObj[minCode]) {
        for (let i = 0; i < 12; i++) months[i] = monthlyObj[minCode][i] || 0;
      } else if (!minCode) {
        for (const arr of Object.values(monthlyObj)) {
          for (let i = 0; i < 12; i++) months[i] += arr[i] || 0;
        }
      }
      const maxM = Math.max(...months, 1);
      const activeMonths = state.year === 2025 ? 12 : D.meta.y2026.months;
      const bars = months.slice(0, activeMonths).map((v, idx) => {
        const bh = Math.max(2, (v / maxM) * 44);
        const bx = idx * 30 + 4;
        return `<rect x="${bx}" y="${48 - bh}" width="22" height="${bh}" rx="3" fill="${node.color || '#38bdf8'}" opacity="0.85">
          <title>${MONTHS_LV[idx]} ${state.year}: ${fmtEur(v)}</title>
        </rect>
        <text x="${bx + 11}" y="61" text-anchor="middle" fill="var(--text-muted)" font-size="9">${MONTHS_LV[idx]}</text>`;
      }).join('');

      let planBlock = '';
      if (planCents > 0) {
        const pctExec = state.year === 2026 ? Math.min(100, (node.value / planCents) * 100) : null;
        planBlock = `
          <div class="stat-card">
            <div class="section-title"><span>2026. gada apstiprinātais budžets (FM likums)</span></div>
            <div class="mono" style="font-size:15px;font-weight:700">${fmtEur(planCents)}</div>
            ${pctExec != null ? `
              <div class="stat-subrow"><span>Faktiskā izpilde (Jan–Nov 2026)</span><strong class="mono">${fmtPct(node.value, planCents)}</strong></div>
              <div class="progress-bar"><div class="progress-fill" style="width:${pctExec.toFixed(1)}%"></div></div>
            ` : `<div class="stat-subrow"><span>Salīdzinājums pret 2025. g. izpildi</span><strong class="mono">${planCents >= node.value ? '+' : ''}${fmtEur(planCents - node.value)}</strong></div>`}
          </div>`;
      }

      extraStatsHtml = `
        ${planBlock}
        <div class="stat-card">
          <div class="section-title"><span>Ikmēneša NETO izpilde (${state.year})</span><span class="mono">${activeMonths} mēn.</span></div>
          <svg class="sparkline-svg" viewBox="0 0 ${activeMonths * 30 + 6} 64">${bars}</svg>
        </div>`;
    }

    // Drill-down actions
    const canDrill = node.drillable && (node.kind === 'min' || node.kind === 'inst' || node.kind === 'prog' || node.kind === 'sub' || node.kind === 'cofog' || node.kind === 'ekk4' || node.kind === 'min_other_inst' || node.kind === 'inst_other_prog');
    const actionHtml = `
      <div class="action-row">
        ${canDrill ? `<button id="btnInspDrill" class="btn-primary">🔍 Iedziļināties Sankijā (līdz centam)</button>` : ''}
        <button id="btnInspZoom" class="btn-secondary">🎯 Piezūmēt</button>
      </div>`;

    // Negative adjustments notice (if in microscopic EKK7 view)
    let negHtml = '';
    if (state.graph.negativeAdjustments && state.graph.negativeAdjustments.length) {
      const negSum = state.graph.negativeAdjustments.reduce((a, x) => a + x.val, 0);
      negHtml = `
        <div class="stat-card" style="border-color:rgba(245,158,11,0.4)">
          <div class="section-title"><span>Korekcijas / atmaksas (nav Sankijā)</span><span class="mono" style="color:var(--warning)">${fmtEur(negSum)}</span></div>
          <div style="font-size:11px;color:var(--text-dim)">
            ${state.graph.negativeAdjustments.map(x => `<div><span class="mono">${escHtml(x.code)}</span> ${escHtml(x.name)}: <strong class="mono">${fmtEur(x.val)}</strong></div>`).join('')}
          </div>
        </div>`;
    }

    // Child flows breakdown list
    const children = node.outLinks.length
      ? node.outLinks.slice().sort((a, b) => b.value - a.value).map(l => ({ node: l.targetNode, val: l.value, dir: 'out' }))
      : node.inLinks.slice().sort((a, b) => b.value - a.value).map(l => ({ node: l.sourceNode, val: l.value, dir: 'in' }));

    const listTitle = node.outLinks.length ? `Izdevumu sadalījums (${children.length})` : `Finansējuma avoti skatā (${children.length})`;
    const childHtml = children.length ? `
      <div>
        <div class="section-title"><span>${listTitle}</span><span class="mono">Summa (€)</span></div>
        <div class="child-list">
          ${children.slice(0, 80).map((c, idx) => {
            const p = getNodePersonSummary(c.node);
            const pct = (c.val / Math.max(1, node.value)) * 100;
            return `
              <div class="child-row" data-child-idx="${idx}">
                <div class="child-row-top">
                  <div class="child-name">${escHtml(c.node.name)}</div>
                  <div class="child-val mono">${fmtEur(c.val)}</div>
                </div>
                <div class="child-sub">
                  <span>${p ? '👤 ' + escHtml(trunc(p, 34)) : escHtml(c.node.code || '')}</span>
                  <span class="mono">${fmtPct(c.val, node.value)}</span>
                </div>
                <div class="child-bar"><div style="width:${Math.max(1, pct).toFixed(1)}%;background:${c.node.color || '#38bdf8'}"></div></div>
              </div>`;
          }).join('')}
        </div>
      </div>` : '';

    body.innerHTML = `
      <div class="stat-card">
        <div class="stat-big mono">${fmtEur(node.value)}</div>
        <div class="stat-subrow">
          <span><strong>${pctState}</strong> no visa valsts budžeta</span>
          <span><strong>${pctView}</strong> no skata</span>
        </div>
        <div class="stat-subrow">
          <span>Uzskaite: <strong>${state.cons.toUpperCase()}</strong></span>
          <span>Periods: <strong>${state.year === 2025 ? '2025 (12 mēn.)' : '2026 (Jan–Nov)'}</strong></span>
        </div>
      </div>
      ${personHtml}
      ${actionHtml}
      ${extraStatsHtml}
      ${negHtml}
      ${childHtml}
    `;

    const drillBtn = document.getElementById('btnInspDrill');
    if (drillBtn) drillBtn.onclick = () => drillIntoNode(node);
    const zBtn = document.getElementById('btnInspZoom');
    if (zBtn) zBtn.onclick = () => zoomToNode(node);

    body.querySelectorAll('.child-row').forEach(el => {
      const idx = +el.dataset.childIdx;
      const target = children[idx].node;
      el.onclick = () => {
        selectNode(target);
        zoomToNode(target);
      };
      el.ondblclick = () => {
        if (target.drillable) drillIntoNode(target);
      };
    });
  }

  // ---- DRILL-DOWN & BREADCRUMBS ----
  async function drillIntoNode(node) {
    if (node.kind === 'min' || node.kind === 'min_other_inst') {
      const m = state.summary.ministries[node.mIdx];
      state.drill = [{ type: 'min', mIdx: node.mIdx, label: m[1] }];
    } else if (node.kind === 'inst' || node.kind === 'inst_other_prog') {
      const m = state.summary.ministries[node.mIdx];
      const inst = state.summary.institutions[node.iIdx];
      state.drill = [
        { type: 'min', mIdx: node.mIdx, label: m[1] },
        { type: 'inst', iIdx: node.iIdx, mIdx: node.mIdx, label: inst[1] },
      ];
    } else if (node.kind === 'prog') {
      const m = state.summary.ministries[node.mIdx];
      const inst = node.iIdx != null ? state.summary.institutions[node.iIdx] : null;
      const p = state.summary.programs[node.pIdx];
      state.drill = [
        { type: 'min', mIdx: node.mIdx, label: m[1] },
        ...(inst ? [{ type: 'inst', iIdx: node.iIdx, mIdx: node.mIdx, label: inst[1] }] : []),
        { type: 'prog', pIdx: node.pIdx, iIdx: node.iIdx, mIdx: node.mIdx, label: p[0] + ' ' + p[1] },
      ];
    } else if (node.kind === 'sub') {
      const m = state.summary.ministries[node.mIdx];
      const inst = node.iIdx != null ? state.summary.institutions[node.iIdx] : null;
      const p = state.summary.programs[node.pIdx];
      const s = state.summary.subprograms[node.sIdx];
      state.drill = [
        { type: 'min', mIdx: node.mIdx, label: m[1] },
        ...(inst ? [{ type: 'inst', iIdx: node.iIdx, mIdx: node.mIdx, label: inst[1] }] : []),
        { type: 'prog', pIdx: node.pIdx, iIdx: node.iIdx, mIdx: node.mIdx, label: p[0] + ' ' + p[1] },
        { type: 'sub', sIdx: node.sIdx, pIdx: node.pIdx, iIdx: node.iIdx, mIdx: node.mIdx, label: s[0] + ' ' + s[1] },
      ];
    } else if (node.kind === 'cofog') {
      const c = state.summary.cofog[node.cIdx];
      state.drill = [{ type: 'cofog', cIdx: node.cIdx, label: 'COFOG: ' + c[1] }];
    } else if (node.kind === 'ekk4') {
      const e4 = state.summary.ekk4[node.e4Idx][0];
      state.drill = [{ type: 'ekk4', e4Idx: node.e4Idx, label: 'EKK: ' + shortEkk4Name(e4) }];
    } else {
      return;
    }
    await refresh();
  }

  function renderBreadcrumbs() {
    const nav = document.getElementById('breadcrumbs');
    let html = `<button class="crumb ${state.drill.length === 0 ? 'active' : ''}" data-depth="0">🇱🇻 Visi valsts izdevumi</button>`;
    state.drill.forEach((d, idx) => {
      const isLast = idx === state.drill.length - 1;
      html += `<span class="crumb-sep">›</span><button class="crumb ${isLast ? 'active' : ''}" data-depth="${idx + 1}" title="${escHtml(d.label)}">${escHtml(d.label)}</button>`;
    });
    nav.innerHTML = html;
    nav.querySelectorAll('.crumb').forEach(btn => {
      btn.onclick = async () => {
        const depth = +btn.dataset.depth;
        state.drill = state.drill.slice(0, depth);
        await refresh();
      };
    });
  }

  // ---- GLOBAL SEARCH (OFFICIALS + MINISTRIES + INSTITUTIONS + PROGRAMS + EKK7) ----
  function initSearch() {
    const input = document.getElementById('globalSearch');
    const dd = document.getElementById('searchResults');
    let timer = null;

    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) { dd.classList.add('hidden'); return; }
      timer = setTimeout(() => runSearch(q, dd), 140);
    });

    input.addEventListener('focus', () => {
      if (input.value.trim().length >= 2 && dd.innerHTML) dd.classList.remove('hidden');
    });

    document.addEventListener('click', (ev) => {
      if (!ev.target.closest('.search-wrap')) dd.classList.add('hidden');
    });
  }

  async function runSearch(q, dd) {
    const D = state.summary;
    const rows = getActiveRows();
    const minSums = new Map(), instSums = new Map(), progSums = new Map();
    for (const r of rows) {
      minSums.set(r.mIdx, (minSums.get(r.mIdx) || 0) + r.val);
      instSums.set(r.iIdx, (instSums.get(r.iIdx) || 0) + r.val);
      progSums.set(r.mIdx + ':' + r.iIdx + ':' + r.pIdx, (progSums.get(r.mIdx + ':' + r.iIdx + ':' + r.pIdx) || 0) + r.val);
    }

    const matches = [];

    // 1. Search Ministries & Officials
    D.ministries.forEach((m, mIdx) => {
      const off = getMinOfficial(m[0]);
      const hay = `${m[0]} ${m[1]} ${off.short} ${off.head2026} ${off.admin2026} ${off.head2025}`.toLowerCase();
      if (hay.includes(q)) {
        matches.push({
          tag: 'Ministrija / Amatpersona',
          title: m[1],
          meta: `👤 ${off.head2026} (${off.role2026}) · VS: ${off.admin2026}`,
          val: minSums.get(mIdx) || 0,
          action: () => drillIntoNode({ kind: 'min', mIdx }),
        });
      }
    });

    // 2. Search Institutions & Agency Directors
    D.institutions.forEach((inst, iIdx) => {
      const io = getInstOfficial(inst[0], inst[3]);
      const hay = `${inst[0]} ${inst[1]} ${inst[2]} ${io.primaryName} ${io.primaryRole}`.toLowerCase();
      if (hay.includes(q)) {
        const mIdx = D.ministries.findIndex(x => x[0] === inst[3]);
        matches.push({
          tag: 'Valsts iestāde',
          title: inst[1],
          meta: `👤 ${io.primaryName} · ${D.ministries[mIdx]?.[1] || ''}`,
          val: instSums.get(iIdx) || 0,
          action: () => drillIntoNode({ kind: 'inst', iIdx, mIdx }),
        });
      }
    });

    // 3. Search Programs
    for (const [key, val] of progSums.entries()) {
      const [mIdx, iIdx, pIdx] = key.split(':').map(Number);
      const p = D.programs[pIdx];
      if ((p[0] + ' ' + p[1]).toLowerCase().includes(q)) {
        matches.push({
          tag: 'Programma',
          title: `${p[0]} ${p[1]}`,
          meta: `${D.ministries[mIdx][1]} › ${D.institutions[iIdx][1]}`,
          val,
          action: () => drillIntoNode({ kind: 'prog', pIdx, iIdx, mIdx }),
        });
      }
    }

    // 4. Search EKK4
    D.ekk4.forEach((e, e4Idx) => {
      if (e[0].toLowerCase().includes(q)) {
        const val = rows.filter(r => r.e4Idx === e4Idx).reduce((a, r) => a + r.val, 0);
        matches.push({
          tag: 'EKK kategorija',
          title: shortEkk4Name(e[0]),
          meta: e[0],
          val,
          action: () => drillIntoNode({ kind: 'ekk4', e4Idx }),
        });
      }
    });

    // 5. Lazy search EKK7 if cached or few matches
    if (matches.length < 10) {
      const ekkData = await ensureEkk7(state.year);
      const valIdx = state.cons === 'neto' ? 5 : 6;
      const e7Sums = new Map();
      const e7TopInst = new Map();
      for (const r of ekkData.rows) {
        const e7 = ekkData.ekk7[r[4]];
        if ((e7[0] + ' ' + e7[1]).toLowerCase().includes(q)) {
          const v = r[valIdx];
          e7Sums.set(r[4], (e7Sums.get(r[4]) || 0) + v);
          const cur = e7TopInst.get(r[4]);
          if (!cur || v > cur.v) e7TopInst.set(r[4], { mIdx: r[0], iIdx: r[1], pIdx: r[2], v });
        }
      }
      for (const [e7Idx, val] of e7Sums.entries()) {
        const e7 = ekkData.ekk7[e7Idx];
        const top = e7TopInst.get(e7Idx);
        matches.push({
          tag: 'EKK 7. līm. (centi)',
          title: `${e7[0]} ${e7[1]}`,
          meta: `Lielākais tērētājs: ${D.institutions[top.iIdx][1]} (${fmtEur(top.v)})`,
          val,
          action: () => drillIntoNode({ kind: 'prog', pIdx: top.pIdx, iIdx: top.iIdx, mIdx: top.mIdx }),
        });
      }
    }

    matches.sort((a, b) => b.val - a.val);
    const top = matches.slice(0, 18);

    if (!top.length) {
      dd.innerHTML = `<div style="padding:12px;color:var(--text-muted);text-align:center">Nekas netika atrasts vaicājumam „${escHtml(q)}”</div>`;
    } else {
      dd.innerHTML = top.map((m, idx) => `
        <div class="search-item" data-sidx="${idx}">
          <div class="search-item-top">
            <span class="search-item-title">${escHtml(m.title)}</span>
            <span class="search-item-val mono">${fmtEur(m.val)}</span>
          </div>
          <div class="search-item-meta">
            <span class="search-tag">${escHtml(m.tag)}</span>
            <span>${escHtml(m.meta)}</span>
          </div>
        </div>
      `).join('');
      dd.querySelectorAll('.search-item').forEach(el => {
        el.onclick = () => {
          dd.classList.add('hidden');
          top[+el.dataset.sidx].action();
        };
      });
    }
    dd.classList.remove('hidden');
  }

  // ---- MODALS: ALL PUBLIC DATA SOURCES & OFFICIALS DIRECTORY ----
  function renderSourcesModal() {
    const m25 = state.summary.meta.y2025;
    const m26 = state.summary.meta.y2026;
    const sources = [
      {
        primary: true,
        title: '1. Valsts kase — Budžeta izpilde pa iestādēm, programmām un EKK (data.gov.lv)',
        desc: 'Galvenais un detalizētākais publiskais avots Latvijā. Satur ikmēneša faktisko izpildi līdz 0,01 € precizitātei visām 169 valsts iestādēm, 284 programmām, 508 apakšprogrammām, COFOG un 7 līmeņu EKK kodiem.',
        pills: ['CSV / XLSX / CKAN API', 'Atjaunots: 08.12.2026.', 'Izmantots šajā diagrammā'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-izpilde-pa-iestadem-budzeta-programmam-apaksprogrammam-un-klasifikacijas-kodiem',
      },
      {
        primary: true,
        title: '2. Finanšu ministrija — Apstiprinātais valsts budžets (data.gov.lv & fm.gov.lv)',
        desc: 'Saeimā pieņemtā valsts budžeta likuma (2017–2026) atvērtie dati pa resoriem, programmām un COFOG funkcijām. 2026. gada apstiprinātais apjoms: 17 960 287 825,00 €.',
        pills: ['XLSX', 'Atjaunots: 05.02.2026.', 'Izmantots plāna salīdzinājumā'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzets',
      },
      {
        primary: true,
        title: '3. Valsts kases Open Data API — Valsts budžeta tāmes',
        desc: 'Tiešsaistes JSON API ar sākotnējām un precizētajām valsts budžeta tāmēm pa iestādēm un programmām.',
        pills: ['JSON REST API', 'opendata.kase.gov.lv'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-tames',
      },
      {
        title: '4. Likumi.lv — Likums „Par valsts budžetu 2026. gadam” (Nr. 365272)',
        desc: 'Juridiski saistošais budžeta likums (pieņemts 04.12.2025.) un tā pielikumi ar visām resoru tāmēm, mērķdotācijām un vidēja termiņa budžeta ietvaru 2026.–2028. gadam.',
        pills: ['Normatīvais akts', 'HTML / PDF'],
        url: 'https://likumi.lv/ta/id/365272-par-valsts-budzetu-2026-gadam-un-budzeta-ietvaru-2026-2027-un-2028-gadam',
      },
      {
        title: '5. Valsts kase — Gada pārskatu auditētie dati (Valsts + Pašvaldības + APP/BNI)',
        desc: 'Gada pārskatu dati (2024–2025) par valsts pamatbudžetu, speciālo budžetu, ziedojumiem, no budžeta daļēji finansētām augstskolām/APP un pašvaldībām.',
        pills: ['XLSX', 'Atjaunots: 03.11.2026.'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-un-pasvaldibu-budzetu-izpildes-gada-parskata-dati',
      },
      {
        title: '6. Valsts kase — Valsts budžeta iestāžu izdevumi atlīdzībai',
        desc: 'Specializēta ikmēneša datu kopa par valsts pārvaldes iestāžu atalgojumu, piemaksām, prēmijām un sociālajām iemaksām.',
        pills: ['CSV / XLSX', 'Atjaunots: 08.12.2026.'],
        url: 'https://data.gov.lv/dati/lv/dataset/valsts-budzeta-iestazu-izdevumi-atlidzibai',
      },
      {
        title: '7. CFLA (esfondi.lv) — ES fondu 2021–2027 un Atveseļošanas fonda projekti',
        desc: 'Katru dienu atjaunoti projektu līmeņa dati par ES struktūrfondu (14–20 un 21–27) un Atveseļošanas fonda (AF) saņēmējiem un apgūtajām summām.',
        pills: ['CSV / JSON', 'Atjaunots katru dienu'],
        url: 'https://data.gov.lv/dati/lv/organization/centrala-finansu-un-ligumu-agentura',
      },
      {
        title: '8. IUB & EIS — Publisko iepirkumu līgumi un rezultāti',
        desc: 'Visi valsts un pašvaldību izsludinātie iepirkumi, uzvarētāji, noslēgtie līgumi un līgumu grozījumi. Ļauj izsekot konkrētiem piegādātājiem.',
        pills: ['XML / CSV / FTP', 'Atjaunots katru dienu'],
        url: 'https://data.gov.lv/dati/lv/dataset/publisko-iepirkumu-pazinojumi',
      },
      {
        title: '9. Centrālā statistikas pārvalde (stat.gov.lv) — Vispārējās valdības COFOG',
        desc: 'Starptautiski salīdzināma ESA 2010 / COFOG statistika par vispārējās valdības izdevumiem (t.sk. sociālo apdrošināšanu un pašvaldībām) ar PXWEB JSON API.',
        pills: ['PXWEB API / JSON-stat', 'ESA 2010'],
        url: 'https://stat.gov.lv',
      },
      {
        title: '10. Valsts kase — Pārskati, vizualizācijas un APP/BNI (augstskolas u.c.)',
        desc: 'Mēneša operatīvie kopbudžeta pārskati (publicēti katra mēneša 6. darba dienā) un daļēji finansēto atvasināto publisko personu (LU, RTU, RSU u.c.) finanšu dati.',
        pills: ['XLSX / Vizualizācijas', 'kase.gov.lv'],
        url: 'https://www.kase.gov.lv/parskati',
      },
      {
        title: '11. Valsts kanceleja (mk.gov.lv) & Valsts kontrole (lrvk.gov.lv)',
        desc: 'Ministru kabineta un valsts sekretāru reģistrs, valsts pārvaldes amatu statistika un Valsts kontroles finanšu revīziju atzinumi par valsts budžeta izlietojumu.',
        pills: ['Amatpersonas & Revīzijas', 'mk.gov.lv / lrvk.gov.lv'],
        url: 'https://www.mk.gov.lv/lv/ministru-kabineta-sastavs',
      },
    ];

    document.getElementById('sourcesModalBody').innerHTML = `
      <div class="stat-card" style="border-color:rgba(34,197,94,0.4)">
        <div class="section-title"><span>✅ Centu precizitātes pārbaude (Reconciliation Checksum)</span></div>
        <p style="font-size:12px;color:var(--text-dim);line-height:1.55">
          Visas summas šajā lietotnē tiek glabātas kā <strong>veseli euro centi (integer)</strong> bez peldošā komata noapaļošanas kļūdām.<br/>
          • <strong>2025. gads (12 mēneši, ${m25.rows.toLocaleString('lv-LV')} ieraksti):</strong> Konsolidētais NETO = <strong class="mono" style="color:var(--accent)">${fmtEur(m25.neto)}</strong> (Pamatbudžets ${fmtEur(m25.pamatNeto)} + Speciālais budžets ${fmtEur(m25.specNeto)} + Ziedojumi ${fmtEur(m25.ziedNeto)}). BRUTO (ar starpresoru transfertiem) = <strong class="mono">${fmtEur(m25.bruto)}</strong>.<br/>
          • <strong>2026. gads (Jan–Nov, 11 mēneši, ${m26.rows.toLocaleString('lv-LV')} ieraksti):</strong> Konsolidētais NETO = <strong class="mono" style="color:var(--accent)">${fmtEur(m26.neto)}</strong> · BRUTO = <strong class="mono">${fmtEur(m26.bruto)}</strong> · Apstiprinātais gada plāns (FM) = <strong class="mono">${fmtEur(state.summary.meta.plan2026Total)}</strong>.<br/>
          • <strong>NETO pret BRUTO:</strong> NETO izslēdz savstarpējos transfertus starp valsts pamatbudžetu un speciālo budžetu (piem., valsts iemaksas VSAA speciālajā budžetā ~718 milj. €), novēršot dubulto uzskaiti.
        </p>
      </div>
      <div class="source-grid">
        ${sources.map(s => `
          <div class="source-card ${s.primary ? 'primary' : ''}">
            <h3>${escHtml(s.title)}</h3>
            <p>${escHtml(s.desc)}</p>
            <div class="source-meta">${s.pills.map(p => `<span class="source-pill">${escHtml(p)}</span>`).join('')}</div>
            <a href="${escHtml(s.url)}" target="_blank" rel="noopener">Atvērt oficiālo avotu ↗</a>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderOfficialsModal() {
    const D = state.summary;
    const rows = getActiveRows();
    const minSums = new Map();
    const instSums = new Map();
    for (const r of rows) {
      minSums.set(r.mIdx, (minSums.get(r.mIdx) || 0) + r.val);
      instSums.set(r.iIdx, (instSums.get(r.iIdx) || 0) + r.val);
    }

    const minsSorted = D.ministries
      .map((m, mIdx) => ({ mIdx, code: m[0], name: m[1], type: m[2], val: minSums.get(mIdx) || 0, off: getMinOfficial(m[0]) }))
      .sort((a, b) => b.val - a.val);

    const instSorted = D.institutions
      .map((inst, iIdx) => ({
        iIdx, code: inst[0], name: inst[1], minCode: inst[3],
        mIdx: D.ministries.findIndex(x => x[0] === inst[3]),
        val: instSums.get(iIdx) || 0,
        direct: state.officials.institutions[inst[0]],
      }))
      .filter(x => x.direct && x.val > 0)
      .sort((a, b) => b.val - a.val);

    document.getElementById('officialsModalBody').innerHTML = `
      <div class="stat-card">
        <p style="font-size:12px;color:var(--text-dim);line-height:1.5">
          <strong>${escHtml(state.officials.metadata.cabinetCurrent)}</strong> · Verificēts uz <strong>${escHtml(state.officials.metadata.asOf)}</strong>.<br/>
          Klikšķini uz jebkuras rindas, lai uzreiz atvērtu attiecīgo ministriju vai iestādi Sankija diagrammā līdz centam.
        </p>
      </div>
      <div class="section-title"><span>Visi 30 valsts budžeta resori (${state.year}, ${state.cons.toUpperCase()})</span></div>
      <table class="dir-table">
        <thead>
          <tr>
            <th>Resors / Ministrija</th>
            <th>Atbildīgais ministrs / vadītājs (12.2026.)</th>
            <th>Valsts sekretārs / adm. vadība</th>
            <th>2025. g. ministrs</th>
            <th style="text-align:right">Budžets (${state.year})</th>
          </tr>
        </thead>
        <tbody>
          ${minsSorted.map(x => `
            <tr class="dir-click" data-open-min="${x.mIdx}">
              <td><span class="dir-dot" style="background:${x.off.color}"></span><strong>${escHtml(x.name)}</strong><br/><span style="font-size:10.5px;color:var(--text-muted)">${escHtml(x.type)} · Kods ${escHtml(x.code)}</span></td>
              <td><strong>${escHtml(x.off.head2026)}</strong><br/><span style="font-size:10.5px;color:var(--text-dim)">${escHtml(x.off.role2026)}</span></td>
              <td>${escHtml(x.off.admin2026)}<br/><span style="font-size:10.5px;color:var(--text-muted)">${escHtml(x.off.adminRole2026)}</span></td>
              <td style="color:var(--text-dim)">${escHtml(x.off.head2025)}</td>
              <td class="mono" style="text-align:right;font-weight:700;color:var(--accent);white-space:nowrap">${fmtEur(x.val)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>

      <div class="section-title" style="margin-top:12px"><span>Lielāko valsts aģentūru un iestāžu vadītāji (${instSorted.length} verificētas iestādes)</span></div>
      <table class="dir-table">
        <thead>
          <tr>
            <th>Valsts iestāde</th>
            <th>Iestādes vadītājs / direktors</th>
            <th>Resors</th>
            <th style="text-align:right">Budžets (${state.year})</th>
          </tr>
        </thead>
        <tbody>
          ${instSorted.map(x => `
            <tr class="dir-click" data-open-inst="${x.iIdx}" data-open-inst-min="${x.mIdx}">
              <td><strong>${escHtml(x.name)}</strong></td>
              <td><strong>${escHtml(x.direct.head)}</strong><br/><span style="font-size:10.5px;color:var(--text-dim)">${escHtml(x.direct.role)}</span></td>
              <td style="color:var(--text-dim)">${escHtml(D.ministries[x.mIdx]?.[1] || '')}</td>
              <td class="mono" style="text-align:right;font-weight:700;color:var(--accent);white-space:nowrap">${fmtEur(x.val)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    document.querySelectorAll('[data-open-min]').forEach(tr => {
      tr.onclick = () => {
        document.getElementById('officialsModal').classList.add('hidden');
        drillIntoNode({ kind: 'min', mIdx: +tr.dataset.openMin });
      };
    });
    document.querySelectorAll('[data-open-inst]').forEach(tr => {
      tr.onclick = () => {
        document.getElementById('officialsModal').classList.add('hidden');
        drillIntoNode({ kind: 'inst', iIdx: +tr.dataset.openInst, mIdx: +tr.dataset.openInstMin });
      };
    });
  }

  // ---- CSV EXPORT OF CURRENT VIEW ----
  function exportCurrentCsv() {
    if (!state.graph) return;
    const lines = [['Avots', 'Mērķis', 'Atbildīgā amatpersona (mērķis)', 'Summa (EUR)', 'Procenti no skata (%)'].join(',')];
    const q = (s) => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    for (const l of state.graph.links.slice().sort((a, b) => b.value - a.value)) {
      const eur = (l.value / 100).toFixed(2);
      const pct = ((l.value / Math.max(1, state.graph.viewTotal)) * 100).toFixed(4);
      lines.push([q(l.sourceNode.name), q(l.targetNode.name), q(getNodePersonSummary(l.targetNode)), eur, pct].join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `valstsizdevumi_${state.year}_${state.cons}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---- REFRESH PIPELINE ----
  async function refresh(autoFit = true) {
    renderBreadcrumbs();
    const graph = await buildCurrentGraph();
    computeSankeyLayout(graph);
    renderSankey(graph, autoFit);

    // Select root node of current view in inspector
    const rootNode = graph.nodes.find(n => n.col === 0) || graph.nodes[0];
    if (rootNode) selectNode(rootNode);
  }

  // ---- UI BINDINGS & BOOTSTRAP ----
  function bindControls() {
    // Year toggle
    document.querySelectorAll('#yearToggle .seg-btn').forEach(btn => {
      btn.onclick = async () => {
        document.querySelectorAll('#yearToggle .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.year = +btn.dataset.year;
        document.getElementById('kpiCabinet').textContent = state.year === 2025
          ? 'E. Siliņas MK → A. Kulberga MK'
          : 'Andra Kulberga 2. MK';
        await refresh(true);
      };
    });

    // Consolidation toggle
    document.querySelectorAll('#consToggle .seg-btn').forEach(btn => {
      btn.onclick = async () => {
        document.querySelectorAll('#consToggle .seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.cons = btn.dataset.cons;
        await refresh(false);
      };
    });

    // View Mode
    document.getElementById('viewMode').onchange = async (ev) => {
      state.viewMode = ev.target.value;
      state.drill = [];
      await refresh(true);
    };

    // Budget Type Filter
    document.getElementById('btypeFilter').onchange = async (ev) => {
      state.btype = ev.target.value;
      await refresh(true);
    };

    // Zoom HUD buttons
    const svg = d3.select('#sankeySvg');
    document.getElementById('zoomIn').onclick = () => svg.transition().duration(240).call(state.zoomBehavior.scaleBy, 1.4);
    document.getElementById('zoomOut').onclick = () => svg.transition().duration(240).call(state.zoomBehavior.scaleBy, 1 / 1.4);
    document.getElementById('zoomFit').onclick = () => fitToStage(true);
    document.getElementById('zoomReset').onclick = () => svg.transition().duration(320).call(state.zoomBehavior.transform, d3.zoomIdentity.translate(28, 18).scale(1));
    document.getElementById('toggleNames').onclick = function () {
      state.showNames = !state.showNames;
      this.classList.toggle('active', state.showNames);
      if (state.graph) renderSankey(state.graph, false);
    };
    document.getElementById('btnExportCsv').onclick = exportCurrentCsv;

    // Hint close
    document.getElementById('closeHint').onclick = () => document.getElementById('canvasHint').classList.add('hidden');

    // Inspector toggle
    document.getElementById('inspClose').onclick = () => {
      document.getElementById('inspector').classList.add('collapsed');
      document.getElementById('inspReopen').classList.remove('hidden');
    };
    document.getElementById('inspReopen').onclick = () => {
      document.getElementById('inspector').classList.remove('collapsed');
      document.getElementById('inspReopen').classList.add('hidden');
    };

    // Theme toggle
    document.getElementById('btnTheme').onclick = () => {
      const root = document.documentElement;
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    };

    // Modals
    document.getElementById('btnSources').onclick = () => {
      renderSourcesModal();
      document.getElementById('sourcesModal').classList.remove('hidden');
    };
    document.getElementById('btnOfficials').onclick = () => {
      renderOfficialsModal();
      document.getElementById('officialsModal').classList.remove('hidden');
    };
    document.querySelectorAll('.modal-close, .modal-backdrop').forEach(el => {
      el.onclick = () => {
        document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
      };
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    });

    // Resize handling
    let rTimer;
    window.addEventListener('resize', () => {
      clearTimeout(rTimer);
      rTimer = setTimeout(() => updateMinimapViewport(), 120);
    });
  }

  async function boot() {
    try {
      const [sumResp, offResp] = await Promise.all([
        fetch('data/budget_summary.json'),
        fetch('data/officials.json'),
      ]);
      state.summary = await sumResp.json();
      state.officials = await offResp.json();

      state.summary.ekk4.forEach((_, i) => { state.ekk4Colors[i] = PALETTE_EKK[i % PALETTE_EKK.length]; });
      state.summary.cofog.forEach((_, i) => { state.cofogColors[i] = PALETTE_COFOG[i % PALETTE_COFOG.length]; });

      initZoom();
      bindControls();
      initSearch();
      await refresh(true);
      document.getElementById('loader').classList.add('hidden');
    } catch (err) {
      document.getElementById('loader').innerHTML = `<p style="color:#ef4444;max-width:460px;text-align:center">Neizdevās ielādēt budžeta datus: ${escHtml(err.message)}<br/><small>Atveriet lietotni caur HTTP serveri vai GitHub Pages.</small></p>`;
      console.error(err);
    }
  }

  boot();
})();
