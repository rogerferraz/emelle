/**
 * svg-facade.js — Motor Unificado de Identidade Arquitetônica & Fachadas Vetoriais 3D-Projetadas em SVG.
 * Custo zero (US$ 0), zero espaço em disco, 100% determinístico por edifício (#número — nunca muda ao girar faces!),
 * usando a MESMA câmera 3D pinhole do Guia 3D, a planta baixa REAL do edifício, todos os vizinhos REAIS com seus
 * andares reais, muralhas/torres próximas e a MESMA paleta de paredes/telhados do Visualizador WebGL 3D.
 */
window.EmelleSvgFacade = (function () {
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pick(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function hexToRgb(hex) {
    const clean = (hex || '#d8c3a5').replace('#', '');
    const n = parseInt(clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function shadeHex(hex, factor, fogMix = 0, fogRgb = null) {
    let [r, g, b] = hexToRgb(hex);
    r = clamp(r * factor, 0, 255);
    g = clamp(g * factor, 0, 255);
    b = clamp(b * factor, 0, 255);
    if (fogMix > 0 && fogRgb) {
      r = r * (1 - fogMix) + fogRgb[0] * fogMix;
      g = g * (1 - fogMix) + fogRgb[1] * fogMix;
      b = b * (1 - fogMix) + fogRgb[2] * fogMix;
    }
    return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  }

  // Paletas arquitetônicas nórdicas unificadas (usadas igualmente no SVG 3D-projetado e no WebGL 3D!)
  const PLASTER_PALETTES = [
    { wall: '#e2bd7a', trim: '#f7efd9', roof: '#353d45', awning: '#9a3412' }, // Ocre clássico
    { wall: '#d48266', trim: '#f5ece1', roof: '#2f3e46', awning: '#1e3a5f' }, // Terracota
    { wall: '#e6dcc6', trim: '#ffffff', roof: '#3d6359', awning: '#14532d' }, // Creme + cobre oxidado
    { wall: '#c4d0d2', trim: '#f8fafc', roof: '#334155', awning: '#7c2d12' }, // Azul-acinzentado
    { wall: '#d7c4a1', trim: '#faf5eb', roof: '#44403c', awning: '#1d4ed8' }, // Areia quente
    { wall: '#c5cab2', trim: '#f7f8f2', roof: '#374151', awning: '#78350f' }, // Verde-sálvia
    { wall: '#ddad84', trim: '#fff7ed', roof: '#3b4f4a', awning: '#991b1b' }  // Pêssego / âmbar suave
  ];

  const BRICK_PALETTES = [
    { wall: '#9f4b3c', trim: '#e7dfd5', roof: '#2a3036', awning: '#1e3a5f' },
    { wall: '#873d33', trim: '#dfd6cb', roof: '#333940', awning: '#14532d' },
    { wall: '#af6449', trim: '#f3ece4', roof: '#2d3740', awning: '#78350f' },
    { wall: '#744338', trim: '#e2dcd3', roof: '#212936', awning: '#991b1b' }
  ];

  const WOOD_PALETTES = [
    { wall: '#9c3b32', trim: '#f8fafc', roof: '#333a40', base: '#9e9589', awning: '#1e3a5f' }, // Rödfärg
    { wall: '#6e8894', trim: '#f8fafc', roof: '#2f353b', base: '#a69d91', awning: '#7c2d12' },
    { wall: '#c8a56a', trim: '#fffdf7', roof: '#363d42', base: '#8f877d', awning: '#14532d' },
    { wall: '#7b937c', trim: '#f8fafc', roof: '#31383e', base: '#9b948b', awning: '#92400e' }
  ];

  const MODERN_PALETTES = [
    { wall: '#dfe4e9', trim: '#334155', roof: '#1e293b', accent: '#c9a278', awning: '#0f172a' },
    { wall: '#d5cab8', trim: '#1e293b', roof: '#27272a', accent: '#94a3b8', awning: '#1e3a5f' },
    { wall: '#cbd5e1', trim: '#0f172a', roof: '#1e293b', accent: '#b88b5a', awning: '#0f766e' },
    { wall: '#e5e3e1', trim: '#44403c', roof: '#292524', accent: '#78716c', awning: '#b45309' }
  ];

  const MONUMENTAL_PALETTES = [
    { wall: '#e7dec8', trim: '#faf7f0', roof: '#3b645a', base: '#bfb5a2', awning: '#1e3a5f' },
    { wall: '#dfc185', trim: '#fcf7eb', roof: '#333c45', base: '#b5aa98', awning: '#7c2d12' },
    { wall: '#d6ccb9', trim: '#ffffff', roof: '#3a5d54', base: '#a69d8e', awning: '#1e3a5f' }
  ];

  /**
   * Identidade arquitetônica ÚNICA e determinística por edifício (baseada apenas em buildingIndex,
   * NUNCA na face escolhida!). Compartilhada pelo SVG 3D-projetado e pelo WebGL 3D.
   */
  function getBuildingStyle(bIndex, bData, districtId, isRuralZone, floors) {
    const seed = (((bIndex || 0) + 1) * 2654435761) >>> 0;
    const rng = mulberry32(seed);
    const kind = bData?.kind || 'residence';
    const nm = (bData && bData.name) ? bData.name : '';

    let archetype = 'plaster';
    const indStyle = bData && bData.industrialStyle ? bData.industrialStyle : null;
    if (indStyle) {
      archetype = indStyle === 'brick_mill' ? 'brick' : 'modern';
    } else if (isRuralZone) {
      archetype = 'rural';
    } else if (kind === 'religious') {
      archetype = 'religious';
    } else if (bData && bData.notable && /Emelle Station/i.test(nm) && !/Gamla/i.test(nm)) {
      archetype = 'station_modern';
    } else if (bData && bData.notable && /Hotel|Bussterminal/i.test(nm)) {
      archetype = 'modern';
    } else if (bData && bData.notable && /Palácio|Slottet|Kammaren|Stadshus|Länsstyrelse|Nationalbibliotek|departementet|sekretariatet|Embassy|Consulate|Embaixada|Consulado|UGE|ELE/i.test(nm)) {
      archetype = 'monumental';
    } else if ((floors || 2) >= 6) {
      archetype = 'modern';
    } else if (kind === 'industry' || kind === 'warehouse') {
      archetype = rng() < 0.72 ? 'brick' : 'modern';
    } else if (districtId === 'Silk Heath' || districtId === 'Green Square' || districtId === 'Blackheart Gate') {
      archetype = rng() < 0.62 ? 'modern' : (rng() < 0.52 ? 'plaster' : 'wood');
    } else if (districtId === 'Port District' || districtId === 'Bone Lodge' || districtId === 'Grey Side') {
      archetype = rng() < 0.56 ? 'brick' : (rng() < 0.58 ? 'wood' : 'plaster');
    } else if (districtId === 'Old Town' || districtId === 'Upper District' || districtId === 'Milk Side') {
      archetype = rng() < 0.72 ? 'plaster' : (rng() < 0.65 ? 'brick' : 'wood');
    } else {
      const r = rng();
      if (r < 0.45) archetype = 'plaster';
      else if (r < 0.72) archetype = 'wood';
      else if (r < 0.88) archetype = 'brick';
      else archetype = 'modern';
    }

    let pal;
    if (indStyle) {
      if (indStyle === 'logistics') {
        pal = rng() < 0.5
          ? { wall: '#cfd6df', trim: '#1e293b', roof: '#475569', base: '#334155', accent: '#0284c7', awning: '#0284c7' }
          : { wall: '#bcc5d0', trim: '#0f172a', roof: '#3b4754', base: '#27313d', accent: '#ea580c', awning: '#ea580c' };
      } else if (indStyle === 'chp_plant') {
        pal = { wall: '#6e523e', trim: '#1e293b', roof: '#2c333c', base: '#3b3530', accent: '#f59e0b', awning: '#334155' };
      } else if (indStyle === 'heavy_silo') {
        pal = { wall: '#adb6c2', trim: '#334155', roof: '#475569', base: '#475569', accent: '#64748b', awning: '#334155' };
      } else if (indStyle === 'sawtooth') {
        pal = { wall: '#b8bec7', trim: '#26303d', roof: '#3f4b59', base: '#4b5563', accent: '#3b82f6', awning: '#334155' };
      } else if (indStyle === 'cleantech_modern') {
        pal = { wall: '#e4e8ec', trim: '#1e293b', roof: '#334155', base: '#475569', accent: '#c9a06c', awning: '#0f766e' };
      } else {
        // brick_mill
        pal = { wall: '#9a4636', trim: '#e2d9cb', roof: '#2d343e', base: '#574e47', accent: '#334155', awning: '#334155' };
      }
    } else if (archetype === 'rural') {
      pal = (kind === 'industry' || kind === 'warehouse')
        ? { wall: '#8f342c', trim: '#f8fafc', roof: '#334155', base: '#78716c', awning: '#334155' }
        : { wall: '#9e3329', trim: '#ffffff', roof: '#3f3f46', base: '#8c857b', awning: '#1e3a5f' };
    } else if (archetype === 'monumental') {
      pal = pick(rng, MONUMENTAL_PALETTES);
    } else if (archetype === 'station_modern') {
      pal = { wall: '#dfe6ef', trim: '#1e293b', roof: '#1e293b', accent: '#c9a06c', awning: '#0284c7' };
    } else if (archetype === 'brick') {
      pal = pick(rng, BRICK_PALETTES);
    } else if (archetype === 'wood') {
      pal = pick(rng, WOOD_PALETTES);
    } else if (archetype === 'modern') {
      pal = pick(rng, MODERN_PALETTES);
    } else {
      pal = pick(rng, PLASTER_PALETTES);
    }

    return { archetype, pal, seed };
  }

  // Helpers de interpolação bilinear em qualquer quad 3D projetado (BL, BR, TR, TL)
  function qpt(BL, BR, TL, TR, u, v) {
    const bx = BL.x + (BR.x - BL.x) * u;
    const by = BL.y + (BR.y - BL.y) * u;
    const tx = TL.x + (TR.x - TL.x) * u;
    const ty = TL.y + (TR.y - TL.y) * u;
    return [bx + (tx - bx) * v, by + (ty - by) * v];
  }

  function quadPolyStr(BL, BR, TL, TR, u0, v0, u1, v1) {
    const a = qpt(BL, BR, TL, TR, u0, v0);
    const b = qpt(BL, BR, TL, TR, u1, v0);
    const c = qpt(BL, BR, TL, TR, u1, v1);
    const d = qpt(BL, BR, TL, TR, u0, v1);
    return `${a[0].toFixed(1)},${a[1].toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)} ${d[0].toFixed(1)},${d[1].toFixed(1)}`;
  }

  function ptsStr(pts) {
    return pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  }

  /**
   * Desenha uma face de parede 3D projetada com janelas, molduras, térreo contextual e sombreamento direcional.
   */
  function drawProjectedWallFace(out, face, isNight, fogRgb) {
    const { p0, p1, p2, p3, shade, fogMix, style, bData, floors, edgeLenMeters, isTarget, isSelectedFront, buildingNumber, wallSeed } = face;
    // Garante u=0 à ESQUERDA da tela e u=1 à DIREITA da tela (nunca espelha texto ou janelas!)
    const swapped = p0.x > p1.x;
    const BL = swapped ? p1 : p0;
    const BR = swapped ? p0 : p1;
    const TL = swapped ? p2 : p3;
    const TR = swapped ? p3 : p2;

    const screenW = Math.hypot(BR.x - BL.x, BR.y - BL.y);
    const screenH = Math.hypot(TL.x - BL.x, TL.y - BL.y);
    if (screenW < 1.5 || screenH < 2.5) return;

    const pal = style.pal;
    const archetype = style.archetype;
    const kind = bData?.kind || 'residence';
    const status = bData?.status || 'Ativo';
    const isAbandoned = status === 'Abandonado' || status === 'Em Ruínas';
    const isForSale = kind === 'for_sale' || status === 'À Venda' || status === 'Alugável';

    const rng = mulberry32((wallSeed ^ 0x9e3779b9) >>> 0);
    const dayFactor = isNight ? shade * 0.44 : shade;
    const wallFill = shadeHex(pal.wall, dayFactor, fogMix, fogRgb);
    const trimCol = shadeHex(pal.trim, isNight ? 0.62 : Math.min(1.02, shade * 1.05), fogMix * 0.8, fogRgb);
    const strokeCol = isNight ? 'rgba(10,18,34,0.85)' : (isTarget ? '#25211e' : 'rgba(42,48,58,0.52)');
    const strokeW = isTarget ? 1.25 : 0.75;

    // 1. Corpo base da parede
    out.push(`<polygon points="${ptsStr([BL, BR, TR, TL])}" fill="${wallFill}" stroke="${strokeCol}" stroke-width="${strokeW}"/>`);

    // 2. Detalhes estruturais (térreo de pedra Landshövdingehus, soco de granito ou cantoneiras rurais)
    const gfRatio = floors <= 1 ? 1.0 : clamp((floors >= 7 ? 1.28 : 1.15) / (floors + 0.15), 0.12, 0.56);
    if (isTarget && screenW > 14) {
      if (archetype === 'wood' && floors >= 2) {
        const baseFill = shadeHex(pal.base || '#9c9387', dayFactor, fogMix, fogRgb);
        out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.005, 0.005, 0.995, gfRatio)}" fill="${baseFill}"/>`);
      } else if (archetype === 'plaster' || archetype === 'monumental') {
        const plinthV = Math.min(0.11, gfRatio * 0.28);
        const plinthCol = isNight ? 'rgba(30,41,59,0.55)' : 'rgba(100,108,116,0.34)';
        out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.004, 0.004, 0.996, plinthV)}" fill="${plinthCol}"/>`);
      } else if (archetype === 'rural' && screenW > 22) {
        out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0, 0, 0.045, 1)}" fill="${trimCol}"/>`);
        out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.955, 0, 1, 1)}" fill="${trimCol}"/>`);
      }

      // Friso horizontal entre o térreo e os pavimentos superiores
      if (floors >= 2 && archetype !== 'rural') {
        const a = qpt(BL, BR, TL, TR, 0, gfRatio);
        const b = qpt(BL, BR, TL, TR, 1, gfRatio);
        out.push(`<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${trimCol}" stroke-width="${archetype === 'monumental' ? 2.1 : 1.3}"/>`);
      }
      // Cornija no topo da parede
      const ctA = qpt(BL, BR, TL, TR, 0, 0.985);
      const ctB = qpt(BL, BR, TL, TR, 1, 0.985);
      out.push(`<line x1="${ctA[0].toFixed(1)}" y1="${ctA[1].toFixed(1)}" x2="${ctB[0].toFixed(1)}" y2="${ctB[1].toFixed(1)}" stroke="${trimCol}" stroke-width="${isTarget ? 2.2 : 1.1}"/>`);
    }

    // 3. Colunas de janelas (proporcionais à LARGURA REAL em metros daquela face!)
    const metersPerBay = archetype === 'modern' ? 2.8 : (archetype === 'monumental' ? 3.2 : 3.1);
    const maxColsByPx = Math.max(1, Math.floor(screenW / (isTarget ? 9.5 : 8.5)));
    const cols = clamp(Math.round(edgeLenMeters / metersPerBay), 1, Math.min(isTarget ? 14 : 9, maxColsByPx));

    if (screenW >= 9 && screenH >= 12) {
      const startFloor = (isTarget && isSelectedFront) ? 1 : (isTarget && (kind === 'shop' || kind === 'mixed') ? 1 : 0);
      const upperSpan = 1 - gfRatio;
      const upperFloors = Math.max(1, floors - 1);

      for (let fl = startFloor; fl < floors; fl++) {
        let vBot, vTop;
        if (fl === 0) {
          vBot = 0.08 * gfRatio;
          vTop = 0.88 * gfRatio;
        } else {
          const flH = upperSpan / upperFloors;
          const baseV = gfRatio + (fl - 1) * flH;
          vBot = baseV + flH * 0.22;
          vTop = baseV + flH * 0.82;
        }
        const winPxH = (vTop - vBot) * screenH;
        if (winPxH < 2.2) continue;

        const padU = 0.06;
        const spanU = 1 - padU * 2;
        const stepU = spanU / cols;
        const winFrac = archetype === 'modern' ? 0.62 : 0.48;

        for (let c = 0; c < cols; c++) {
          const uMid = padU + (c + 0.5) * stepU;
          const u0 = uMid - stepU * winFrac * 0.5;
          const u1 = uMid + stepU * winFrac * 0.5;
          const winPxW = (u1 - u0) * screenW;
          if (winPxW < 1.8) continue;

          const litProb = isTarget ? (kind === 'residence' || kind === 'mixed' ? 0.52 : 0.34) : 0.36;
          const lit = isNight && !isAbandoned && rng() < litProb;
          const glassCol = isAbandoned
            ? '#27272a'
            : (lit
              ? (rng() < 0.5 ? '#fde047' : '#f59e0b')
              : shadeHex(isNight ? '#1b2b44' : '#4a6478', isNight ? 0.95 : Math.min(1.05, shade * 1.05), fogMix * 0.65, fogRgb));

          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, u0, vBot, u1, vTop)}" fill="${glassCol}" stroke="${isTarget ? trimCol : 'none'}" stroke-width="${isTarget && winPxW >= 4.5 ? 0.9 : 0}"/>`);

          // Divisória de caixilho + peitoril nas janelas do prédio alvo quando visíveis
          if (isTarget && winPxW >= 6 && winPxH >= 7 && archetype !== 'modern') {
            const m1 = qpt(BL, BR, TL, TR, uMid, vBot);
            const m2 = qpt(BL, BR, TL, TR, uMid, vTop);
            const h1 = qpt(BL, BR, TL, TR, u0, vBot + (vTop - vBot) * 0.55);
            const h2 = qpt(BL, BR, TL, TR, u1, vBot + (vTop - vBot) * 0.55);
            out.push(`<line x1="${m1[0].toFixed(1)}" y1="${m1[1].toFixed(1)}" x2="${m2[0].toFixed(1)}" y2="${m2[1].toFixed(1)}" stroke="${trimCol}" stroke-width="0.65"/>`);
            out.push(`<line x1="${h1[0].toFixed(1)}" y1="${h1[1].toFixed(1)}" x2="${h2[0].toFixed(1)}" y2="${h2[1].toFixed(1)}" stroke="${trimCol}" stroke-width="0.65"/>`);
          }
          // Sacada moderna discreta
          if (isTarget && archetype === 'modern' && fl >= 1 && (c % 2 === 1) && winPxW >= 6 && winPxH >= 6) {
            const bTop = vBot + (vTop - vBot) * 0.32;
            out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, u0 - stepU * 0.08, vBot - 0.01, u1 + stepU * 0.08, bTop)}" fill="rgba(148,163,184,0.45)" stroke="#334155" stroke-width="0.6"/>`);
          }
        }
      }
    }

    // 4. Térreo contextual em perspectiva (na fachada principal e em vitrines laterais de esquina!)
    if (isTarget && screenW >= 18) {
      const isCommercialGF = (kind === 'shop' || kind === 'mixed' || kind === 'services' || kind === 'cultural' || isForSale) && archetype !== 'rural';
      const isIndustrialGF = (kind === 'industry' || kind === 'warehouse');

      if (isSelectedFront && isIndustrialGF) {
        const indStyle = bData && bData.industrialStyle;
        const gateCol = shadeHex(isNight ? '#283444' : '#475569', isNight ? 0.85 : shade);
        if (indStyle) {
          // Complexo fabril / centro logístico periférico: múltiplas docas de caminhão + escritório nórdico + letreiro da fábrica!
          const dockCount = indStyle === 'logistics' ? 4 : 3;
          const dockSpan = 0.64 / dockCount;
          for (let di = 0; di < dockCount; di++) {
            const u0 = 0.05 + di * dockSpan + 0.015;
            const u1 = 0.05 + (di + 1) * dockSpan - 0.015;
            out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, u0, 0.0, u1, gfRatio * 0.82)}" fill="${gateCol}" stroke="${strokeCol}" stroke-width="0.9"/>`);
            // Faixa de segurança amarela no batente da doca
            out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, u0, 0.0, u0 + 0.012, gfRatio * 0.32)}" fill="#eab308"/>`);
            for (let r = 1; r <= 4; r++) {
              const vv = (gfRatio * 0.82) * (r / 5);
              const ga = qpt(BL, BR, TL, TR, u0, vv);
              const gb = qpt(BL, BR, TL, TR, u1, vv);
              out.push(`<line x1="${ga[0].toFixed(1)}" y1="${ga[1].toFixed(1)}" x2="${gb[0].toFixed(1)}" y2="${gb[1].toFixed(1)}" stroke="rgba(15,23,42,0.42)" stroke-width="0.7"/>`);
            }
          }
          // Ala de escritório envidraçada escandinava na lateral direita
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.72, gfRatio * 0.14, 0.95, gfRatio * 0.82)}" fill="${isNight && !isAbandoned ? '#fbbf24' : '#5f87a3'}" stroke="${trimCol}" stroke-width="1"/>`);
          // Letreiro corporativo industrial no topo da fachada
          if (screenW >= 54 && bData && bData.name) {
            const shortSign = bData.name.length > 26 ? bData.name.slice(0, 25) + '…' : bData.name;
            const sw = Math.min(screenW * 0.82, Math.max(58, shortSign.length * 4.0 + 12));
            const pTop = qpt(BL, BR, TL, TR, 0.5, 0.88);
            const angDeg = Math.atan2(BR.y - BL.y, BR.x - BL.x) * (180 / Math.PI);
            out.push(`<g transform="translate(${pTop[0].toFixed(1)},${(pTop[1]).toFixed(1)}) rotate(${clamp(angDeg, -18, 18).toFixed(1)})">`);
            out.push(`<rect x="${(-sw / 2).toFixed(1)}" y="-5" width="${sw.toFixed(1)}" height="10" rx="1.5" fill="#0f172a" fill-opacity="0.92" stroke="#ea580c" stroke-width="0.8"/>`);
            out.push(`<text x="0" y="2.2" text-anchor="middle" font-family="Inter,sans-serif" font-size="5.6" font-weight="700" fill="#f8fafc">${esc(shortSign)}</text>`);
            out.push(`</g>`);
          }
        } else {
          // Portão industrial / doca de carga urbana
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.12, 0.0, 0.46, gfRatio * 0.84)}" fill="${gateCol}" stroke="${strokeCol}" stroke-width="1"/>`);
          for (let r = 1; r <= 4; r++) {
            const vv = (gfRatio * 0.84) * (r / 5);
            const ga = qpt(BL, BR, TL, TR, 0.12, vv);
            const gb = qpt(BL, BR, TL, TR, 0.46, vv);
            out.push(`<line x1="${ga[0].toFixed(1)}" y1="${ga[1].toFixed(1)}" x2="${gb[0].toFixed(1)}" y2="${gb[1].toFixed(1)}" stroke="rgba(15,23,42,0.38)" stroke-width="0.8"/>`);
          }
          // Janela de escritório ao lado
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.56, gfRatio * 0.25, 0.86, gfRatio * 0.78)}" fill="${isNight && !isAbandoned ? '#fbbf24' : '#475569'}" stroke="${trimCol}" stroke-width="1"/>`);
        }
      } else if (isCommercialGF && archetype !== 'monumental' && (isSelectedFront || screenW >= 28)) {
        // Vitrines comerciais contemporâneas (2026) + porta central + toldo
        const shopGlass = isAbandoned ? '#27272a' : (isNight ? '#fde68a' : shadeHex('#78a1bb', shade));
        if (isSelectedFront) {
          // Vitrine esquerda
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.06, gfRatio * 0.12, 0.40, gfRatio * 0.76)}" fill="${shopGlass}" stroke="${strokeCol}" stroke-width="1"/>`);
          // Vitrine direita
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.60, gfRatio * 0.12, 0.94, gfRatio * 0.76)}" fill="${shopGlass}" stroke="${strokeCol}" stroke-width="1"/>`);
          // Porta central
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.44, 0.0, 0.56, gfRatio * 0.82)}" fill="${isNight ? '#f59e0b' : '#2d3748'}" stroke="${trimCol}" stroke-width="1"/>`);
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.46, gfRatio * 0.28, 0.54, gfRatio * 0.72)}" fill="${shopGlass}"/>`);
        } else {
          // Vitrine lateral de esquina
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.10, gfRatio * 0.14, 0.90, gfRatio * 0.74)}" fill="${shopGlass}" stroke="${strokeCol}" stroke-width="0.9"/>`);
        }
        // Toldo nórdico (awning) em lojas e uso misto
        if ((kind === 'shop' || kind === 'mixed') && !isAbandoned) {
          const awnCol = shadeHex(pal.awning || '#1e3a5f', isNight ? 0.55 : shade);
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, 0.04, gfRatio * 0.72, 0.96, gfRatio * 0.90)}" fill="${awnCol}" stroke="${strokeCol}" stroke-width="0.75"/>`);
        }
        // Placa discreta TILL SALU / LEDIG ou letreiro do comércio na fachada principal
        if (isSelectedFront && screenW >= 58) {
          if (isForSale) {
            const pSign = qpt(BL, BR, TL, TR, 0.23, gfRatio * 0.50);
            out.push(`<rect x="${(pSign[0] - 16).toFixed(1)}" y="${(pSign[1] - 5).toFixed(1)}" width="32" height="10" rx="1.5" fill="#eab308" stroke="#1e293b" stroke-width="0.7"/>`);
            out.push(`<text x="${pSign[0].toFixed(1)}" y="${(pSign[1] + 2.2).toFixed(1)}" text-anchor="middle" font-family="Inter,sans-serif" font-size="5.5" font-weight="800" fill="#0f172a">${status === 'Alugável' ? 'LEDIG' : 'TILL SALU'}</text>`);
          } else if (bData?.name && bData.name.trim().length > 0) {
            const cleanSign = bData.name.replace(/\s*\(.*?\)\s*/g, '').trim();
            const shortSign = cleanSign.length > 24 ? cleanSign.slice(0, 23) + '…' : cleanSign;
            const sw = Math.min(screenW * 0.78, Math.max(54, shortSign.length * 4.2 + 12));
            const pTop = qpt(BL, BR, TL, TR, 0.5, gfRatio * 0.96);
            const angDeg = Math.atan2(BR.y - BL.y, BR.x - BL.x) * (180 / Math.PI);
            out.push(`<g transform="translate(${pTop[0].toFixed(1)},${(pTop[1] - 3).toFixed(1)}) rotate(${clamp(angDeg, -18, 18).toFixed(1)})">`);
            out.push(`<rect x="${(-sw / 2).toFixed(1)}" y="-5" width="${sw.toFixed(1)}" height="10" rx="2" fill="#0f172a" fill-opacity="0.9" stroke="${trimCol}" stroke-width="0.7"/>`);
            out.push(`<text x="0" y="2.2" text-anchor="middle" font-family="Inter,sans-serif" font-size="5.8" font-weight="700" fill="#f8fafc">${esc(shortSign)}</text>`);
            out.push(`</g>`);
          }
        }
      } else if (isSelectedFront) {
        // Térreo residencial, monumental, religioso ou rural: portal central + janelas simétricas
        const isMon = archetype === 'monumental' || archetype === 'religious' || archetype === 'station_modern';
        const dU0 = isMon ? 0.42 : 0.44;
        const dU1 = isMon ? 0.58 : 0.56;
        const dTop = gfRatio * (isMon ? 0.84 : 0.78);
        const doorCol = isMon ? '#37281e' : (kind === 'residence' ? '#4a3525' : '#2d3748');

        // Portal / moldura de pedra em edifícios monumentais
        if (isMon) {
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, dU0 - 0.03, 0, dU1 + 0.03, Math.min(0.96, dTop + 0.04))}" fill="${trimCol}" stroke="${strokeCol}" stroke-width="0.9"/>`);
        }
        out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, dU0, 0, dU1, dTop)}" fill="${doorCol}" stroke="${trimCol}" stroke-width="1"/>`);
        // Bandeira de vidro acima da porta
        out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, dU0 + 0.015, dTop * 0.68, dU1 - 0.015, dTop * 0.90)}" fill="${isNight ? '#fcd34d' : '#7ba0b8'}"/>`);

        // Janelas laterais do térreo
        const sideBays = Math.max(1, Math.floor((cols - 1) / 2));
        for (let sb = 0; sb < sideBays; sb++) {
          const t = (sb + 0.5) / sideBays;
          const lu = 0.06 + t * (dU0 - 0.11);
          const ru = dU1 + 0.05 + t * (0.94 - dU1 - 0.05);
          const hw = Math.min(0.06, (dU0 - 0.12) / (sideBays * 2.4));
          const litL = isNight && !isAbandoned && rng() < 0.45;
          const litR = isNight && !isAbandoned && rng() < 0.45;
          const gL = litL ? '#fde047' : shadeHex(isNight ? '#1b2b44' : '#4a6478', isNight ? 1 : shade);
          const gR = litR ? '#fde047' : shadeHex(isNight ? '#1b2b44' : '#4a6478', isNight ? 1 : shade);
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, lu - hw, gfRatio * 0.24, lu + hw, gfRatio * 0.74)}" fill="${gL}" stroke="${trimCol}" stroke-width="0.9"/>`);
          out.push(`<polygon points="${quadPolyStr(BL, BR, TL, TR, ru - hw, gfRatio * 0.24, ru + hw, gfRatio * 0.74)}" fill="${gR}" stroke="${trimCol}" stroke-width="0.9"/>`);
        }

        // Plaquinha discreta com o número oficial do edifício ao lado da porta
        if (screenW >= 54 && buildingNumber) {
          const np = qpt(BL, BR, TL, TR, Math.min(0.92, dU1 + 0.045), gfRatio * 0.56);
          out.push(`<rect x="${(np[0] - 9).toFixed(1)}" y="${(np[1] - 4).toFixed(1)}" width="18" height="8" rx="1.5" fill="#1e3a8a" stroke="#f8fafc" stroke-width="0.6"/>`);
          out.push(`<text x="${np[0].toFixed(1)}" y="${(np[1] + 2.1).toFixed(1)}" text-anchor="middle" font-family="Inter,sans-serif" font-size="4.8" font-weight="700" fill="#ffffff">${buildingNumber}</text>`);
        }
      }
    }
  }

  /**
   * Gera o SVG completo (440x230) da fachada vetorial 3D-projetada de qualquer edifício de Emelle.
   */
  function generateFacadeSvg(analysis, bData, options = {}) {
    const W = 440;
    const H = 230;
    const isNight = options.theme === 'night';
    const isParchment = options.theme === 'parchment';

    const floors = analysis.targetFloors || EmelleFacadeStudio.parseFloorsCount(
      bData?.floors,
      analysis.areaSqm,
      analysis.metrics?.wealth ?? 50
    );

    // Mesma câmera 3D pinhole do Guia 3D!
    const cam = EmelleFacadeStudio.createBuildingCamera(analysis, floors, W, H, {
      focalScale: 0.96,
      centerYRatio: 0.67
    });
    const { floorHWorld, targetH, camX, camY, dirX, dirY, camDist, mpu, horizonY, project } = cam;
    const f = analysis.selectedFront;

    const targetStyle = getBuildingStyle(
      analysis.buildingIndex,
      bData,
      analysis.districtId,
      analysis.isRuralZone,
      floors
    );
    const uid = 'sf' + (targetStyle.seed % 999999);
    const skyRng = mulberry32((targetStyle.seed ^ 0x517cc1b7) >>> 0);

    const fogRgb = isNight ? [19, 34, 61] : (isParchment ? [220, 232, 231] : [214, 231, 246]);
    const out = [];

    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Fachada vetorial 3D do Edifício #${analysis.buildingIndex + 1}">`);

    // ---- DEFS ----
    out.push('<defs>');
    if (isNight) {
      out.push(`<linearGradient id="${uid}_sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#091324"/><stop offset="100%" stop-color="#1b2d4c"/></linearGradient>`);
      out.push(`<radialGradient id="${uid}_lamp" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="rgba(253,224,71,0.52)"/><stop offset="100%" stop-color="rgba(253,224,71,0)"/></radialGradient>`);
    } else if (isParchment) {
      out.push(`<linearGradient id="${uid}_sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#b4cfd9"/><stop offset="100%" stop-color="#e9efe8"/></linearGradient>`);
    } else {
      out.push(`<linearGradient id="${uid}_sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#96c2e8"/><stop offset="100%" stop-color="#e5f0fa"/></linearGradient>`);
    }
    out.push('</defs>');

    // ---- 1. CÉU + HORIZONTE 3D REAL + CHÃO ----
    out.push(`<rect width="${W}" height="${(horizonY + 2).toFixed(1)}" fill="url(#${uid}_sky)"/>`);
    if (isNight) {
      for (let i = 0; i < 26; i++) {
        const sx = Math.round(skyRng() * W);
        const sy = Math.round(skyRng() * (horizonY * 0.62));
        const sr = (0.55 + skyRng() * 1.1).toFixed(1);
        out.push(`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="#f8fafc" opacity="${(0.32 + skyRng() * 0.55).toFixed(2)}"/>`);
      }
      out.push(`<circle cx="388" cy="30" r="10" fill="#fef3c7" opacity="0.88"/>`);
      out.push(`<circle cx="393" cy="27" r="9.2" fill="#101f3a"/>`);
    } else {
      out.push(`<g fill="#ffffff" opacity="0.52">`);
      const c1 = 55 + Math.round(skyRng() * 55);
      const c2 = 305 + Math.round(skyRng() * 65);
      out.push(`<ellipse cx="${c1}" cy="34" rx="34" ry="10"/><ellipse cx="${c1 + 20}" cy="30" rx="22" ry="8"/>`);
      out.push(`<ellipse cx="${c2}" cy="40" rx="38" ry="11"/><ellipse cx="${c2 + 22}" cy="36" rx="24" ry="8"/>`);
      out.push(`</g>`);
    }

    // Chão / rua de paralelepípedos / campos rurais a partir da linha do horizonte 3D real
    const groundCol = analysis.isRuralZone
      ? (isNight ? '#1b2b24' : '#a9be80')
      : (isNight ? '#1c2638' : (isParchment ? '#c9bfa9' : '#c6cdd6'));
    out.push(`<rect x="0" y="${horizonY.toFixed(1)}" width="${W}" height="${(H - horizonY + 2).toFixed(1)}" fill="${groundCol}"/>`);

    // Textura sutil de paralelepípedos nórdicos em perspectiva (rua urbana) ou sulcos rurais
    if (!analysis.isRuralZone) {
      const roadLineCol = isNight ? 'rgba(148,163,184,0.14)' : 'rgba(55,48,40,0.14)';
      const curbCol = isNight ? '#334155' : (isParchment ? '#dcd4c4' : '#e2e8f0');
      const roadSpan = Math.max(20, H - horizonY);
      // Calçada próxima à base do prédio + linha de meio-fio
      const curbY = horizonY + roadSpan * 0.28;
      out.push(`<rect x="0" y="${horizonY.toFixed(1)}" width="${W}" height="${(curbY - horizonY).toFixed(1)}" fill="${curbCol}" opacity="0.55"/>`);
      out.push(`<line x1="0" y1="${curbY.toFixed(1)}" x2="${W}" y2="${curbY.toFixed(1)}" stroke="${roadLineCol}" stroke-width="1.4"/>`);
      // Fiadas de paralelepípedos em perspectiva acelerando para o primeiro plano
      for (let r = 1; r <= 7; r++) {
        const t = Math.pow(r / 7, 1.45);
        const ry = curbY + (H - curbY) * t;
        out.push(`<line x1="0" y1="${ry.toFixed(1)}" x2="${W}" y2="${ry.toFixed(1)}" stroke="${roadLineCol}" stroke-width="${(0.6 + t * 0.7).toFixed(2)}"/>`);
      }
      // Juntas radiais em perspectiva para o ponto de fuga central
      for (let k = -6; k <= 6; k++) {
        const xTop = W / 2 + k * 28;
        const xBot = W / 2 + k * 78;
        out.push(`<line x1="${xTop.toFixed(1)}" y1="${curbY.toFixed(1)}" x2="${xBot.toFixed(1)}" y2="${H}" stroke="${roadLineCol}" stroke-width="0.65"/>`);
      }
    } else {
      const hill1 = isNight ? '#172721' : '#8faa6b';
      out.push(`<path d="M0 ${(horizonY + 4).toFixed(1)} Q120 ${(horizonY - 12).toFixed(1)} 250 ${(horizonY - 2).toFixed(1)} T440 ${(horizonY - 6).toFixed(1)} V${(horizonY + 18).toFixed(1)} H0 Z" fill="${hill1}"/>`);
    }
    if (!analysis.isRuralZone && (analysis.nearRiver || analysis.nearWater)) {
      const watCol = isNight ? '#0e2444' : (isParchment ? '#5b8e9c' : '#6ca8d9');
      out.push(`<rect x="0" y="${(horizonY - 2).toFixed(1)}" width="${W}" height="8" fill="${watCol}" opacity="0.65"/>`);
    }

    // ---- 2. COLETA GEOMETRIA 3D REAL (VIZINHOS + MURALHAS/TORRES + PRÉDIO ALVO) ----
    const sceneItems = [];

    function pushBuildingToScene(ringPts, bFloors, style, bDataRef, isTarget, bIndex, bNumber) {
      const cw = EmelleFacadeStudio.normalizeRingCW(ringPts);
      const n = cw.length;
      if (n < 3) return;
      const height = bFloors * floorHWorld;
      const minZ = isTarget ? 1.0 : Math.max(3.5, camDist * 0.24);
      const arch = style.archetype;
      const isFlatRoof = arch === 'modern' || arch === 'station_modern';
      const roofH = isFlatRoof
        ? Math.min(1.1 / mpu, height * 0.08)
        : (arch === 'religious' ? Math.min(4.6 / mpu, height * 0.55) : Math.min(2.6 / mpu, Math.max(1.2 / mpu, height * 0.24)));

      // Centroide para teto mansarda / hipped proporcional (evita pirâmides pontudas em prédios longos!)
      let rcx = 0, rcy = 0;
      for (const p of cw) { rcx += p[0]; rcy += p[1]; }
      rcx /= n; rcy /= n;
      const insetFactor = isFlatRoof ? 0.04 : (arch === 'religious' ? 0.56 : 0.28);
      const ridgePts = cw.map(p => [
        p[0] + (rcx - p[0]) * insetFactor,
        p[1] + (rcy - p[1]) * insetFactor
      ]);

      // Paredes verticais
      for (let i = 0; i < n; i++) {
        const a = cw[i];
        const b = cw[(i + 1) % n];
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const elen = Math.hypot(ex, ey);
        if (elen < 0.25) continue;

        const enx = ey / elen;
        const eny = -ex / elen;
        const midX = (a[0] + b[0]) * 0.5;
        const midY = (a[1] + b[1]) * 0.5;

        // Backface culling em relação à câmera real
        if (enx * (camX - midX) + eny * (camY - midY) < -0.15) continue;

        const p0 = project(a[0], a[1], 0, minZ);
        const p1 = project(b[0], b[1], 0, minZ);
        const p2 = project(b[0], b[1], height, minZ);
        const p3 = project(a[0], a[1], height, minZ);
        if (!p0 || !p1 || !p2 || !p3) continue;

        const avgZ = (p0.z + p1.z + p2.z + p3.z) * 0.25;
        const lightDot = enx * 0.60 + eny * 0.80;
        const shade = 0.76 + 0.26 * ((lightDot + 1) * 0.5);
        const fogMix = isTarget ? 0 : clamp((avgZ - camDist * 0.85) / (camDist * 2.8), 0, 0.46);

        const isSelFront = isTarget && Math.hypot(midX - f.mid[0], midY - f.mid[1]) < 0.9;

        sceneItems.push({
          type: 'wall',
          z: avgZ,
          isTarget,
          isSelectedFront: isSelFront,
          p0, p1, p2, p3,
          shade,
          fogMix,
          style,
          bData: bDataRef,
          floors: bFloors,
          edgeLenMeters: Math.max(2, elen * mpu),
          buildingNumber: bNumber,
          wallSeed: ((bIndex + 1) * 73856093 + i * 19349663) >>> 0
        });
      }

      // Telhado 3D (águas inclinadas da mansarda + platô superior, ou cobertura plana moderna!)
      const zRoofTop = height + roofH;
      const topPoly = [];
      let topZSum = 0;
      let allTopOk = true;
      for (let i = 0; i < n; i++) {
        const tp = project(ridgePts[i][0], ridgePts[i][1], zRoofTop, minZ);
        if (!tp) { allTopOk = false; break; }
        topPoly.push(tp);
        topZSum += tp.z;
      }

      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        const a = cw[i], b = cw[next];
        const ra = ridgePts[i], rb = ridgePts[next];
        const p0 = project(a[0], a[1], height, minZ);
        const p1 = project(b[0], b[1], height, minZ);
        const p2 = project(rb[0], rb[1], zRoofTop, minZ);
        const p3 = project(ra[0], ra[1], zRoofTop, minZ);
        if (!p0 || !p1 || !p2 || !p3) continue;

        const ex = b[0] - a[0], ey = b[1] - a[1];
        const elen = Math.hypot(ex, ey) || 1;
        const enx = ey / elen, eny = -ex / elen;
        const lightDot = enx * 0.60 + eny * 0.80;
        const rShade = 0.72 + 0.28 * ((lightDot + 1) * 0.5);
        const avgZ = (p0.z + p1.z + p2.z + p3.z) * 0.25 - 0.12;
        const fogMix = isTarget ? 0 : clamp((avgZ - camDist * 0.85) / (camDist * 2.8), 0, 0.46);

        sceneItems.push({
          type: 'roof_slope',
          z: avgZ,
          isTarget,
          pts: [p0, p1, p2, p3],
          shade: rShade,
          fogMix,
          style,
          isFlatRoof
        });
      }

      if (allTopOk && topPoly.length >= 3) {
        const avgZ = (topZSum / topPoly.length) - 0.18;
        const fogMix = isTarget ? 0 : clamp((avgZ - camDist * 0.85) / (camDist * 2.8), 0, 0.46);
        sceneItems.push({
          type: 'roof_cap',
          z: avgZ,
          isTarget,
          pts: topPoly,
          style,
          fogMix,
          bData: bDataRef,
          rcx, rcy, zRoofTop,
          height,
          minZ
        });
      }
    }

    // 2A. Prédios vizinhos REAIS (com suas próprias cores e alturas reais em andares!)
    const nbList = analysis.neighborDetails && analysis.neighborDetails.length
      ? analysis.neighborDetails
      : analysis.neighbors.map(nb => ({ geo: nb, data: null, floors: Math.max(1, Math.min(5, floors + ((nb.index % 3) - 1))), districtId: analysis.districtId, isRuralZone: analysis.isRuralZone }));

    for (const item of nbList) {
      const nb = item.geo;
      const nbFrontOffset = (nb.centroid[0] - f.mid[0]) * dirX + (nb.centroid[1] - f.mid[1]) * dirY;
      if (nbFrontOffset > 4.0) continue;
      const nbStyle = getBuildingStyle(nb.index, item.data, item.districtId, item.isRuralZone, item.floors);
      pushBuildingToScene(nb.ring, item.floors, nbStyle, item.data, false, nb.index, nb.number);
    }

    // 2B. Muralhas históricas e torres cilíndricas próximas (ex: Palácio Real e muralha de Emelle!)
    if (analysis.nearbyWalls && analysis.nearbyWalls.length) {
      for (const wSeg of analysis.nearbyWalls) {
        const mx = (wSeg.a[0] + wSeg.b[0]) * 0.5;
        const my = (wSeg.a[1] + wSeg.b[1]) * 0.5;
        const wOff = (mx - f.mid[0]) * dirX + (my - f.mid[1]) * dirY;
        if (wOff > 2.0) continue;
        const wallH = wSeg.height || (9.5 / mpu);
        const p0 = project(wSeg.a[0], wSeg.a[1], 0, 3);
        const p1 = project(wSeg.b[0], wSeg.b[1], 0, 3);
        const p2 = project(wSeg.b[0], wSeg.b[1], wallH, 3);
        const p3 = project(wSeg.a[0], wSeg.a[1], wallH, 3);
        if (!p0 || !p1 || !p2 || !p3) continue;
        sceneItems.push({
          type: 'stone_wall',
          z: (p0.z + p1.z + p2.z + p3.z) * 0.25,
          pts: [p0, p1, p2, p3]
        });
      }
    }
    if (analysis.nearbyTowers && analysis.nearbyTowers.length) {
      const coneH = 4.8 / mpu;
      for (const tw of analysis.nearbyTowers) {
        const tOff = (tw.x - f.mid[0]) * dirX + (tw.y - f.mid[1]) * dirY;
        if (tOff > 2.5) continue;
        const towH = tw.height || (13.8 / mpu);
        const baseP = project(tw.x, tw.y, 0, 3);
        const topP = project(tw.x, tw.y, towH, 3);
        const tipP = project(tw.x, tw.y, towH + coneH, 3);
        if (!baseP || !topP || !tipP) continue;
        const rPx = Math.max(3, ((tw.radius || 7) * 0.82 / baseP.z) * cam.focal);
        sceneItems.push({
          type: 'watchtower',
          z: baseP.z,
          baseP,
          topP,
          tipP,
          rPx
        });
      }
    }

    // 2C. O PRÉDIO ALVO (com sua planta baixa real exata e todas as faces visíveis!)
    pushBuildingToScene(
      analysis.ring,
      floors,
      targetStyle,
      bData,
      true,
      analysis.buildingIndex,
      analysis.buildingIndex + 1
    );

    // 2D. Árvores nórdicas projetadas em 3D real nas laterais abertas ou pátio (sincronizadas com o 3D!)
    const pushStreetTree = (wx, wy, treeScale = 1.0) => {
      const baseP = project(wx, wy, 0, 2.5);
      const crownP = project(wx, wy, (6.2 / mpu) * treeScale, 2.5);
      if (!baseP || !crownP || baseP.x < -30 || baseP.x > W + 30) return;
      const rPx = clamp(((3.1 / mpu) * treeScale / baseP.z) * cam.focal, 6, 30);
      sceneItems.push({ type: 'tree', z: baseP.z, baseP, crownP, rPx });
    };
    const tVec = f.tangent;
    const fNorm = f.normal;
    if (!analysis.leftAttached) {
      const tx = f.b[0] + tVec[0] * 4.5 + fNorm[0] * 3.8;
      const ty = f.b[1] + tVec[1] * 4.5 + fNorm[1] * 3.8;
      pushStreetTree(tx, ty, analysis.isRuralZone ? 1.15 : 0.92);
    }
    if (!analysis.rightAttached) {
      const tx = f.a[0] - tVec[0] * 4.5 + fNorm[0] * 3.8;
      const ty = f.a[1] - tVec[1] * 4.5 + fNorm[1] * 3.8;
      pushStreetTree(tx, ty, analysis.isRuralZone ? 1.1 : 0.88);
    }

    // ---- 3. ORDENAÇÃO BACK-TO-FRONT (PAINTER'S ALGORITHM) E RENDERIZAÇÃO VETORIAL ----
    sceneItems.sort((a, b) => b.z - a.z);

    for (const item of sceneItems) {
      if (item.type === 'wall') {
        drawProjectedWallFace(out, item, isNight, fogRgb);
      } else if (item.type === 'roof_slope') {
        const rFill = shadeHex(item.style.pal.roof, isNight ? item.shade * 0.55 : item.shade, item.fogMix, fogRgb);
        const rStroke = isNight ? 'rgba(15,23,42,0.75)' : (item.isTarget ? '#1e293b' : 'rgba(30,41,59,0.45)');
        out.push(`<polygon points="${ptsStr(item.pts)}" fill="${rFill}" stroke="${rStroke}" stroke-width="${item.isTarget ? 1.05 : 0.65}"/>`);
        // Linhas sutis de costura de zinco/cobre no telhado do prédio alvo
        if (item.isTarget && !item.isFlatRoof) {
          const [p0, p1, p2, p3] = item.pts;
          const rw = Math.hypot(p1.x - p0.x, p1.y - p0.y);
          if (rw > 26) {
            const ribs = clamp(Math.floor(rw / 18), 2, 10);
            for (let ri = 1; ri < ribs; ri++) {
              const t = ri / ribs;
              const ax = p0.x + (p1.x - p0.x) * t;
              const ay = p0.y + (p1.y - p0.y) * t;
              const bx = p3.x + (p2.x - p3.x) * t;
              const by = p3.y + (p2.y - p3.y) * t;
              out.push(`<line x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="rgba(255,255,255,0.14)" stroke-width="0.7"/>`);
            }
          }
        }
      } else if (item.type === 'roof_cap') {
        const capFill = shadeHex(item.style.pal.roof, isNight ? 0.52 : 0.94, item.fogMix, fogRgb);
        out.push(`<polygon points="${ptsStr(item.pts)}" fill="${capFill}" stroke="${item.isTarget ? '#1e293b' : 'none'}" stroke-width="${item.isTarget ? 0.8 : 0}"/>`);

        // Detalhes especiais no topo do edifício alvo (bandeira monumental, campanário religioso, abóbada da estação, chaminé)
        if (item.isTarget) {
          const centerP = project(item.rcx, item.rcy, item.zRoofTop, item.minZ);
          if (centerP) {
            const arch = item.style.archetype;
            if (arch === 'monumental') {
              const isDip = /Embassy|Consulate|Embaixada|Consulado/i.test(item.bData?.name || '');
              const c1 = isDip ? '#b91c1c' : '#1d4ed8';
              const c2 = isDip ? '#f8fafc' : '#eab308';
              const poleTop = project(item.rcx, item.rcy, item.zRoofTop + 4.8 / mpu, item.minZ);
              if (poleTop) {
                out.push(`<line x1="${centerP.x.toFixed(1)}" y1="${centerP.y.toFixed(1)}" x2="${poleTop.x.toFixed(1)}" y2="${poleTop.y.toFixed(1)}" stroke="#1e293b" stroke-width="1.3"/>`);
                out.push(`<rect x="${poleTop.x.toFixed(1)}" y="${poleTop.y.toFixed(1)}" width="17" height="9.5" fill="${c1}" stroke="#0f172a" stroke-width="0.5"/>`);
                out.push(`<line x1="${poleTop.x.toFixed(1)}" y1="${(poleTop.y + 4.75).toFixed(1)}" x2="${(poleTop.x + 17).toFixed(1)}" y2="${(poleTop.y + 4.75).toFixed(1)}" stroke="${c2}" stroke-width="2"/>`);
                out.push(`<line x1="${(poleTop.x + 5.5).toFixed(1)}" y1="${poleTop.y.toFixed(1)}" x2="${(poleTop.x + 5.5).toFixed(1)}" y2="${(poleTop.y + 9.5).toFixed(1)}" stroke="${c2}" stroke-width="2"/>`);
              }
            } else if (arch === 'religious') {
              const spBase = project(item.rcx, item.rcy, item.zRoofTop, item.minZ);
              const spMid = project(item.rcx, item.rcy, item.zRoofTop + 4.5 / mpu, item.minZ);
              const spTip = project(item.rcx, item.rcy, item.zRoofTop + 11.0 / mpu, item.minZ);
              if (spBase && spMid && spTip) {
                out.push(`<rect x="${(spMid.x - 7).toFixed(1)}" y="${spMid.y.toFixed(1)}" width="14" height="${Math.max(4, spBase.y - spMid.y).toFixed(1)}" fill="${shadeHex(item.style.pal.wall, isNight ? 0.5 : 0.95)}" stroke="#1e293b" stroke-width="1"/>`);
                out.push(`<polygon points="${(spMid.x - 9).toFixed(1)},${spMid.y.toFixed(1)} ${spTip.x.toFixed(1)},${spTip.y.toFixed(1)} ${(spMid.x + 9).toFixed(1)},${spMid.y.toFixed(1)}" fill="${shadeHex(item.style.pal.roof, isNight ? 0.6 : 0.9)}" stroke="#1e293b" stroke-width="1"/>`);
              }
            } else if (arch === 'station_modern') {
              // Abóbada de vidro contemporânea (Moroff&Malbot)
              const vaultTop = project(item.rcx, item.rcy, item.zRoofTop + 4.2 / mpu, item.minZ);
              if (vaultTop && item.pts.length >= 2) {
                let minX = Infinity, maxX = -Infinity, avgY = 0;
                for (const p of item.pts) {
                  if (p.x < minX) minX = p.x;
                  if (p.x > maxX) maxX = p.x;
                  avgY += p.y;
                }
                avgY /= item.pts.length;
                const vL = minX + (maxX - minX) * 0.12;
                const vR = maxX - (maxX - minX) * 0.12;
                out.push(`<path d="M${vL.toFixed(1)} ${avgY.toFixed(1)} Q${vaultTop.x.toFixed(1)} ${(vaultTop.y - 12).toFixed(1)} ${vR.toFixed(1)} ${avgY.toFixed(1)} Z" fill="${isNight ? '#1e3a5f' : '#bae6fd'}" fill-opacity="0.78" stroke="#1e293b" stroke-width="1.2"/>`);
              }
            } else if (arch !== 'modern') {
              // Chaminé discreta nórdica
              const chBase = project(item.rcx, item.rcy, item.zRoofTop - 0.5, item.minZ);
              const chTop = project(item.rcx, item.rcy, item.zRoofTop + 2.2 / mpu, item.minZ);
              if (chBase && chTop) {
                const chH = Math.max(5, chBase.y - chTop.y);
                out.push(`<rect x="${(chTop.x - 4.5).toFixed(1)}" y="${chTop.y.toFixed(1)}" width="9" height="${chH.toFixed(1)}" fill="${isNight ? '#334155' : '#57534e'}" stroke="#1e293b" stroke-width="0.9"/>`);
              }
            }
          }
        }
      } else if (item.type === 'stone_wall') {
        const stCol = isNight ? '#3d4554' : '#857d72';
        const stStroke = isNight ? '#1e293b' : '#4a443c';
        out.push(`<polygon points="${ptsStr(item.pts)}" fill="${stCol}" stroke="${stStroke}" stroke-width="1.05"/>`);
      } else if (item.type === 'watchtower') {
        const { baseP, topP, tipP, rPx } = item;
        const bodyH = Math.max(6, baseP.y - topP.y);
        const twCol = isNight ? '#424b5b' : '#8d8478';
        const roofCol = isNight ? '#263342' : '#41535b';
        const strokeC = isNight ? '#0f172a' : '#35312b';
        out.push(`<rect x="${(topP.x - rPx).toFixed(1)}" y="${topP.y.toFixed(1)}" width="${(rPx * 2).toFixed(1)}" height="${bodyH.toFixed(1)}" fill="${twCol}" stroke="${strokeC}" stroke-width="1"/>`);
        out.push(`<polygon points="${(topP.x - rPx * 1.18).toFixed(1)},${topP.y.toFixed(1)} ${tipP.x.toFixed(1)},${tipP.y.toFixed(1)} ${(topP.x + rPx * 1.18).toFixed(1)},${topP.y.toFixed(1)}" fill="${roofCol}" stroke="${strokeC}" stroke-width="1"/>`);
      } else if (item.type === 'tree') {
        const { baseP, crownP, rPx } = item;
        const trunkCol = isNight ? '#2c2520' : '#6b5342';
        const leaf1 = isNight ? '#1d3a2f' : '#4d7c42';
        const leaf2 = isNight ? '#254a3b' : '#67964d';
        const trunkW = Math.max(1.8, rPx * 0.16);
        out.push(`<ellipse cx="${baseP.x.toFixed(1)}" cy="${baseP.y.toFixed(1)}" rx="${(rPx * 0.72).toFixed(1)}" ry="${(rPx * 0.22).toFixed(1)}" fill="rgba(15,23,42,0.18)"/>`);
        out.push(`<line x1="${baseP.x.toFixed(1)}" y1="${baseP.y.toFixed(1)}" x2="${crownP.x.toFixed(1)}" y2="${(crownP.y + rPx * 0.35).toFixed(1)}" stroke="${trunkCol}" stroke-width="${trunkW.toFixed(1)}" stroke-linecap="round"/>`);
        out.push(`<circle cx="${crownP.x.toFixed(1)}" cy="${crownP.y.toFixed(1)}" r="${rPx.toFixed(1)}" fill="${leaf1}"/>`);
        out.push(`<circle cx="${(crownP.x - rPx * 0.32).toFixed(1)}" cy="${(crownP.y - rPx * 0.22).toFixed(1)}" r="${(rPx * 0.68).toFixed(1)}" fill="${leaf2}"/>`);
      }
    }

    // ---- 4. PRIMEIRO PLANO SUTIL (POSTE ESCANDINAVO À NOITE / RUA) ----
    if (isNight) {
      const lx = 34, ly = H - 64;
      out.push(`<line x1="${lx}" y1="${H - 6}" x2="${lx}" y2="${ly}" stroke="#334155" stroke-width="2"/>`);
      out.push(`<circle cx="${lx}" cy="${ly}" r="22" fill="url(#${uid}_lamp)"/>`);
      out.push(`<circle cx="${lx}" cy="${ly}" r="3" fill="#fef08a"/>`);
    }

    out.push('</svg>');
    return out.join('');
  }

  function svgToDataUrl(svgString) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString);
  }

  return {
    getBuildingStyle,
    generateFacadeSvg,
    svgToDataUrl
  };
})();
