/**
 * geo.js — Utilitários geométricos, espaciais e de medição para o Atlas de Emelle.
 */
window.EmelleGeo = (function () {
  function dist(a, b) {
    const dx = a[0] - b[0];
    const dy = a[1] - b[1];
    return Math.hypot(dx, dy);
  }

  function polylineLength(pts) {
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += dist(pts[i - 1], pts[i]);
    }
    return total;
  }

  function pointInPolygon(point, ring) {
    const x = point[0], y = point[1];
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const intersect = ((yi > y) !== (yj > y)) &&
        (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function polygonCentroid(ring) {
    let area = 0, cx = 0, cy = 0;
    const n = ring.length;
    if (n === 0) return [0, 0];
    for (let i = 0; i < n; i++) {
      const p1 = ring[i];
      const p2 = ring[(i + 1) % n];
      const cross = p1[0] * p2[1] - p2[0] * p1[1];
      area += cross;
      cx += (p1[0] + p2[0]) * cross;
      cy += (p1[1] + p2[1]) * cross;
    }
    area *= 0.5;
    if (Math.abs(area) < 1e-6) {
      let sx = 0, sy = 0;
      for (const p of ring) { sx += p[0]; sy += p[1]; }
      return [sx / n, sy / n];
    }
    return [cx / (6 * area), cy / (6 * area)];
  }

  function polygonBounds(ring) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of ring) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
    }
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
  }

  function pointToSegmentDistance(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return dist(p, a);
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const projX = a[0] + t * dx;
    const projY = a[1] + t * dy;
    return Math.hypot(p[0] - projX, p[1] - projY);
  }

  function pointToPolylineDistance(p, pts) {
    let minD = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const d = pointToSegmentDistance(p, pts[i - 1], pts[i]);
      if (d < minD) minD = d;
    }
    return minD;
  }

  /**
   * Retorna posição [x, y] e ângulo (rad) a uma distância d ao longo da polilinha.
   */
  function samplePolyline(pts, targetDist) {
    if (!pts || pts.length < 2) return null;
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const segLen = dist(pts[i - 1], pts[i]);
      if (acc + segLen >= targetDist || i === pts.length - 1) {
        const t = segLen > 0 ? Math.max(0, Math.min(1, (targetDist - acc) / segLen)) : 0;
        const x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
        const y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
        const angle = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]);
        return { x, y, angle };
      }
      acc += segLen;
    }
    return null;
  }

  function polygonAreaAbs(ring) {
    let area = 0;
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const p1 = ring[i];
      const p2 = ring[(i + 1) % n];
      area += p1[0] * p2[1] - p2[0] * p1[1];
    }
    return Math.abs(area) * 0.5;
  }

  function findDistrictAt(point, districts) {
    // Escolhe o menor distrito que contém o ponto (ex: Castle dentro de Trade Town)
    let best = null;
    let bestArea = Infinity;
    for (const d of districts) {
      if (pointInPolygon(point, d.ring)) {
        const area = d.area !== undefined ? d.area : polygonAreaAbs(d.ring);
        if (area < bestArea) {
          bestArea = area;
          best = d;
        }
      }
    }
    return best;
  }

  /**
   * Interpola uma cor em um gradiente (stops: array de [r, g, b]) para t em [0, 1].
   */
  function interpolateColor(t, stops, alpha) {
    const clamped = Math.max(0, Math.min(1, t));
    const scaled = clamped * (stops.length - 1);
    const idx = Math.min(stops.length - 2, Math.floor(scaled));
    const frac = scaled - idx;
    const c1 = stops[idx];
    const c2 = stops[idx + 1];
    const r = Math.round(c1[0] + (c2[0] - c1[0]) * frac);
    const g = Math.round(c1[1] + (c2[1] - c1[1]) * frac);
    const b = Math.round(c1[2] + (c2[2] - c1[2]) * frac);
    return alpha !== undefined ? `rgba(${r},${g},${b},${alpha})` : `rgb(${r},${g},${b})`;
  }

  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    const n = parseInt(clean.length === 3
      ? clean.split('').map(c => c + c).join('')
      : clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /**
   * Comprime e codifica um objeto JSON para string segura na URL (via UTF-8 base64url).
   * Tenta CompressionStream (deflate-raw) quando suportado pelo navegador para links curtos.
   */
  async function encodeShareState(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    if (typeof CompressionStream !== 'undefined') {
      try {
        const cs = new CompressionStream('deflate-raw');
        const writer = cs.writable.getWriter();
        writer.write(bytes);
        writer.close();
        const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
        return 'z1_' + bytesToBase64Url(compressed);
      } catch (e) {
        // fallback sem compressão
      }
    }
    return 'u1_' + bytesToBase64Url(bytes);
  }

  async function decodeShareState(str) {
    if (!str) return null;
    if (str.startsWith('z1_') && typeof DecompressionStream !== 'undefined') {
      const bytes = base64UrlToBytes(str.slice(3));
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const decompressed = new Uint8Array(await new Response(ds.readable).arrayBuffer());
      return JSON.parse(new TextDecoder().decode(decompressed));
    }
    if (str.startsWith('u1_')) {
      const bytes = base64UrlToBytes(str.slice(3));
      return JSON.parse(new TextDecoder().decode(bytes));
    }
    return null;
  }

  function bytesToBase64Url(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(b64url) {
    let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  /**
   * Calcula polilinha deslocada com junções em meia-esquadria (miter) usando normal esquerda (-dy, dx).
   */
  function offsetPolylineMiter(pts, distOffset) {
    const m = pts.length;
    if (m < 2) return [];
    const segNorms = [];
    for (let k = 0; k < m - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      segNorms.push([-dy / len, dx / len]);
    }
    const out = [];
    for (let idx = 0; idx < m; idx++) {
      const p = pts[idx];
      if (idx === 0) {
        out.push([p[0] + segNorms[0][0] * distOffset, p[1] + segNorms[0][1] * distOffset]);
      } else if (idx === m - 1) {
        out.push([p[0] + segNorms[m - 2][0] * distOffset, p[1] + segNorms[m - 2][1] * distOffset]);
      } else {
        const n1 = segNorms[idx - 1], n2 = segNorms[idx];
        let mx = n1[0] + n2[0], my = n1[1] + n2[1];
        const ml = Math.hypot(mx, my) || 1;
        mx /= ml; my /= ml;
        const denom = Math.max(0.58, mx * n2[0] + my * n2[1]);
        const sc = distOffset / denom;
        out.push([p[0] + mx * sc, p[1] + my * sc]);
      }
    }
    return out;
  }

  /**
   * Fonte única da verdade (2D, 2.5D e 3D Livre) para o contorno da orla portuária (Kajpromenaden)
   * e a ponte ferroviária em meia-lua da Ringlinjen sobre a foz sul do Rio Emelle (substituindo o canto em L em rw[9]).
   */
  function buildRingWaterfrontGeometry(rw) {
    if (!rw || rw.length < 25) return null;
    const v8 = rw[8], v9 = rw[9], v10 = rw[10];
    const tWest = 0.77; // Encosta exatamente na ponta oeste do cais, após Berglunds Cykelverkstad
    const tEast = 0.68; // Encosta exatamente na ponta leste do cais, diante de Tegel Byggmaterial Depot

    const pWest = [v8[0] + (v9[0] - v8[0]) * tWest, v8[1] + (v9[1] - v8[1]) * tWest];
    const pEast = [v9[0] + (v10[0] - v9[0]) * tEast, v9[1] + (v10[1] - v9[1]) * tEast];

    const lIn = Math.hypot(v9[0] - v8[0], v9[1] - v8[1]) || 1;
    const tIn = [(v9[0] - v8[0]) / lIn, (v9[1] - v8[1]) / lIn];
    const lOut = Math.hypot(v10[0] - v9[0], v10[1] - v9[1]) || 1;
    const tOut = [(v10[0] - v9[0]) / lOut, (v10[1] - v9[1]) / lOut];

    // Curva Bézier cúbica C1 suave em meia-lua (arco natural sobre a foz do rio, sem curva em L!)
    const handle = 44;
    const c1 = [pWest[0] + tIn[0] * handle, pWest[1] + tIn[1] * handle];
    const c2 = [pEast[0] - tOut[0] * handle, pEast[1] - tOut[1] * handle];

    const crescentPts = [];
    const steps = 12;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const omt = 1 - t;
      const b0 = omt * omt * omt;
      const b1 = 3 * omt * omt * t;
      const b2 = 3 * omt * t * t;
      const b3 = t * t * t;
      crescentPts.push([
        +(b0 * pWest[0] + b1 * c1[0] + b2 * c2[0] + b3 * pEast[0]).toFixed(2),
        +(b0 * pWest[1] + b1 * c1[1] + b2 * c2[1] + b3 * pEast[1]).toFixed(2)
      ]);
    }

    // Anel completo da Ringlinjen com a ponte em meia-lua substituindo rw[9]
    const smoothedRing = [];
    for (let i = 0; i <= 8; i++) smoothedRing.push(rw[i]);
    for (let i = 0; i < crescentPts.length; i++) smoothedRing.push(crescentPts[i]);
    for (let i = 10; i < rw.length; i++) smoothedRing.push(rw[i]);

    // Dois arcos contínuos da orla alargada Kajpromenaden, parando exatamente nas duas entradas da ponte de trilhos!
    const westArc = [rw[6], rw[7], rw[8], pWest];
    const eastArc = [pEast];
    for (let i = 10; i <= 21; i++) eastArc.push(rw[i]);

    return {
      pWest,
      pEast,
      crescentPts,
      smoothedRing,
      harborPointArcs: [westArc, eastArc]
    };
  }

  /**
   * Fonte única da verdade (2D, 2.5D e 3D Livre) para o corredor ferroviário Räls System (ex-Road[1]),
   * o novo complexo periférico da Emelle Station (terminal Moroff&Malbot + pátio de 6 vias + depósito de manutenção)
   * e a nova estação central menor Emelle Riksplan Station (coração de Gamla Stan, junto às Câmaras).
   */
  function buildRalsSystemGeometry(mapData) {
    if (!mapData || !mapData.features) return null;
    const roadsFeat = mapData.features.find(f => f.id === 'roads');
    if (!roadsFeat || !roadsFeat.geometries || !roadsFeat.geometries[1]) return null;
    const rawLine = roadsFeat.geometries[1].coordinates;
    if (!rawLine || rawLine.length < 18) return null;

    // 1. Linha principal Räls System (do terminal central Riksplan em pt[0] até a fronteira leste em pt[end])
    // Recua ligeiramente o início 6u ao longo de seg[0] para encaixar os para-choques limpos diante da praça!
    const p0 = rawLine[0], p1 = rawLine[1];
    const d0x = p1[0] - p0[0], d0y = p1[1] - p0[1];
    const l0 = Math.hypot(d0x, d0y) || 1;
    const u0x = d0x / l0, u0y = d0y / l0;
    const n0x = -u0y, n0y = u0x; // +n0 aponta para o Sul (praça aberta de 29.6u diante de Nedre/Övre Kammaren!)

    const mainTrack = rawLine.map((pt, idx) => {
      if (idx === 0) return [+(p0[0] + u0x * 6).toFixed(2), +(p0[1] + u0y * 6).toFixed(2)];
      return [pt[0], pt[1]];
    });

    // Helper local -> mundo: (along, across) a partir de um eixo (cx, cy, ux, uy, nx, ny)
    const makeLocalToWorld = (cx, cy, ux, uy, nx, ny) => (along, across) => [
      +(cx + ux * along + nx * across).toFixed(2),
      +(cy + uy * along + ny * across).toFixed(2)
    ];
    const makeRectPoly = (toW, a0, a1, c0, c1) => [
      toW(a0, c0), toW(a1, c0), toW(a1, c1), toW(a0, c1)
    ];

    // 2. ESTAÇÃO CENTRAL MENOR: EMELLE RIKSPLAN STATION (Gamla Stan, em seg[0], vão livre sul = 29.6u!)
    // Centro em t=0.52 de seg[0] => (~49.2, -29.0)
    const rkCx = p0[0] + d0x * 0.52;
    const rkCy = p0[1] + d0y * 0.52;
    const rkToW = makeLocalToWorld(rkCx, rkCy, u0x, u0y, n0x, n0y);
    const riksplan = {
      name: 'Emelle Riksplan Station',
      center: [+rkCx.toFixed(2), +rkCy.toFixed(2)],
      poiPos: rkToW(0, 11.5),
      angle: Math.atan2(u0y, u0x),
      u: [u0x, u0y],
      n: [n0x, n0y],
      toWorld: rkToW,
      // Pavilhão compacto nórdico na praça sul (+6.4 .. +19.2, comprimento 34u) + praça frontal (+19.2 .. +25.5)
      buildingPoly: makeRectPoly(rkToW, -17, 17, 6.4, 19.2),
      canopyPoly: makeRectPoly(rkToW, -20, 20, -3.4, 6.6),
      plazaPoly: makeRectPoly(rkToW, -22, 22, 5.8, 25.2),
      southPlatformPoly: makeRectPoly(rkToW, -22, 22, 2.6, 6.5),
      northPlatformPoly: makeRectPoly(rkToW, -20, 20, -3.7, -2.4),
      bufferPos: [rkToW(-23.5, -1.25), rkToW(-23.5, 1.25)]
    };

    // 3. NOVO COMPLEXO PERIFÉRICO: EMELLE STATION (Moroff&Malbot, 2012) + PÁTIO DE 6 VIAS + DEPÓSITO DE MANUTENÇÃO!
    // Posicionado em seg[16] (pt[16]=(2609,-1566.6) -> pt[17]=(2906.7,-1940.7), 100% livre em raio de 179u!)
    const a16 = rawLine[16], b16 = rawLine[17];
    const d16x = b16[0] - a16[0], d16y = b16[1] - a16[1];
    const l16 = Math.hypot(d16x, d16y) || 1;
    const u16x = d16x / l16, u16y = d16y / l16;
    const n16x = -u16y, n16y = u16x; // +n16 aponta para SE (pátio/depósito), -n16 aponta para NW (prédio principal/praça!)

    const stCx = a16[0] + d16x * 0.38; // (~2722, -1709)
    const stCy = a16[1] + d16y * 0.38;
    const stToW = makeLocalToWorld(stCx, stCy, u16x, u16y, n16x, n16y);

    // 6 vias paralelas na zona de plataformas (offsets em across: -6, +2, +12, +20, +30, +38)
    // com curvas suaves em S (desvios/aparelhos de mudança de via) entrando e saindo da linha dupla principal (-1.5 / +1.5)!
    const trackOffsets = [-6.0, 2.0, 12.0, 20.0, 30.0, 38.0];
    const yardTracks = [];
    for (let ti = 0; ti < trackOffsets.length; ti++) {
      const off = trackOffsets[ti];
      const baseOff = ti === 0 ? -1.5 : 1.5;
      const pts = [];
      // Entrada oeste (along = -148 -> -82) abrindo suavemente em S
      const sIn0 = -152 + Math.abs(off) * 0.25;
      const sIn1 = -84;
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const sm = t * t * (3 - 2 * t);
        pts.push(stToW(sIn0 + (sIn1 - sIn0) * t, baseOff + (off - baseOff) * sm));
      }
      // Trecho reto das plataformas (-84 -> +84)
      pts.push(stToW(84, off));
      // Saída leste (+84 -> +152) convergindo de volta à linha principal (vias 0..3) ou seguindo para o pátio/depósito (vias 2..5)
      if (ti <= 3) {
        const sOut0 = 84;
        const sOut1 = 152 - Math.abs(off) * 0.25;
        for (let k = 1; k <= 6; k++) {
          const t = k / 6;
          const sm = t * t * (3 - 2 * t);
          pts.push(stToW(sOut0 + (sOut1 - sOut0) * t, off + (baseOff - off) * sm));
        }
      }
      yardTracks.push(pts);
    }

    // 4 vias de serviço entrando diretamente nos 4 portões do Armazém de Manutenção (Vagnhall: along +110 .. +188, across +36 .. +74)
    const depotTrackOffsets = [42.0, 50.0, 58.0, 66.0];
    const depotTracks = [];
    for (let di = 0; di < depotTrackOffsets.length; di++) {
      const dOff = depotTrackOffsets[di];
      const srcOff = di < 2 ? 30.0 : 38.0;
      const pts = [];
      const s0 = 56 + di * 5;
      const s1 = 112;
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        const sm = t * t * (3 - 2 * t);
        pts.push(stToW(s0 + (s1 - s0) * t, srcOff + (dOff - srcOff) * sm));
      }
      pts.push(stToW(186, dOff));
      depotTracks.push(pts);
    }

    // 1 via extra de estacionamento/manobra externa paralela ao depósito (across = +78)
    const sidingTrack = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const sm = t * t * (3 - 2 * t);
      sidingTrack.push(stToW(72 + 46 * t, 38.0 + (78.0 - 38.0) * sm));
    }
    sidingTrack.push(stToW(184, 78.0));
    depotTracks.push(sidingTrack);

    // 3 plataformas insulares cobertas entre os 3 pares de vias + 1 plataforma principal junto ao saguão!
    const platforms = [
      { id: 'P1', poly: makeRectPoly(stToW, -78, 78, -14.5, -8.5), centerAcross: -11.5, width: 6.0, len: 156 },
      { id: 'P2-3', poly: makeRectPoly(stToW, -78, 78, 4.5, 9.5), centerAcross: 7.0, width: 5.0, len: 156 },
      { id: 'P4-5', poly: makeRectPoly(stToW, -78, 78, 22.5, 27.5), centerAcross: 25.0, width: 5.0, len: 156 },
      { id: 'P6', poly: makeRectPoly(stToW, -72, 72, 40.5, 44.5), centerAcross: 42.5, width: 4.0, len: 144 }
    ];

    const emelleStation = {
      name: 'Emelle Station',
      center: [+stCx.toFixed(2), +stCy.toFixed(2)],
      poiPos: stToW(0, -34),
      depotPoiPos: stToW(148, 54),
      vltStopPos: stToW(-28, -68),
      angle: Math.atan2(u16y, u16x),
      u: [u16x, u16y],
      n: [n16x, n16y],
      toWorld: stToW,
      // Complexo completo:
      // - Prédio principal Moroff&Malbot (along -52..+52, across -56..-15 => 104u x 41u) com grande marquise em balanço (-60..+60, -64..-11)!
      // - Praça de embarque / VLT / Táxis na frente oeste (-78..+78, -86..-56)
      // - Pátio de brita sob todas as 6 vias e plataformas (-155..+196, -15..+86)
      // - Armazém/Depósito de manutenção de 4 baias (along +112..+188, across +36..+72 => 76u x 36u)
      terminalPoly: makeRectPoly(stToW, -52, 52, -56, -15),
      roofCanopyPoly: makeRectPoly(stToW, -60, 60, -64, -10.5),
      forecourtPoly: makeRectPoly(stToW, -82, 82, -88, -54),
      yardGroundPoly: makeRectPoly(stToW, -156, 198, -16, 86),
      depotPoly: makeRectPoly(stToW, 112, 188, 36, 72),
      platforms,
      yardTracks,
      depotTracks
    };

    return {
      roadIndex: 1,
      mainTrack,
      riksplan,
      emelleStation
    };
  }

  /**
   * Fonte única da verdade (2D, 2.5D e 3D Livre) para o grande estádio escandinavo
   * Toliv Nationalarena (atrás de #21465 · Ledig Lokal — Kronan Space) e seu amplo estacionamento!
   */
  function buildStadiumGeometry() {
    // Centro do estádio na grande clareira arborizada atrás de #21465 (2339, -1103) — 248u livres em todas as direções!
    const cx = 2195.0;
    const cy = -1265.0;
    const angle = -0.42; // Rotação suave (~-24°) alinhada ao tecido urbano leste e ao corredor Räls System
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const ux = ca, uy = sa;       // Eixo longitudinal (comprimento do campo)
    const nx = -sa, ny = ca;      // Eixo transversal (largura do campo / estacionamento ao norte-noroeste)

    const toWorld = (along, across) => [
      +(cx + ux * along + nx * across).toFixed(2),
      +(cy + uy * along + ny * across).toFixed(2)
    ];

    const makeRoundedRect = (a0, a1, c0, c1, rad, segsPerCorner = 5) => {
      const pts = [];
      const r = Math.min(rad, (a1 - a0) * 0.45, (c1 - c0) * 0.45);
      const corners = [
        { ca: a1 - r, cc: c0 + r, ang0: -Math.PI / 2, ang1: 0 },
        { ca: a1 - r, cc: c1 - r, ang0: 0, ang1: Math.PI / 2 },
        { ca: a0 + r, cc: c1 - r, ang0: Math.PI / 2, ang1: Math.PI },
        { ca: a0 + r, cc: c0 + r, ang0: Math.PI, ang1: Math.PI * 1.5 }
      ];
      for (const cn of corners) {
        for (let k = 0; k <= segsPerCorner; k++) {
          const a = cn.ang0 + (cn.ang1 - cn.ang0) * (k / segsPerCorner);
          pts.push(toWorld(cn.ca + Math.cos(a) * r, cn.cc + Math.sin(a) * r));
        }
      }
      return pts;
    };

    const makeRect = (a0, a1, c0, c1) => [
      toWorld(a0, c0), toWorld(a1, c0), toWorld(a1, c1), toWorld(a0, c1)
    ];

    // Dimensões em escala real FIFA (1u = 1.6m):
    // - Campo oficial 105m x 68m = 66u x 43u
    // - Anel do estádio (45.000 lugares): 144u x 116u (~230m x 186m) com cantos escandinavos arredondados
    // - Esplanada de pedestres (Arenatorget): 172u x 142u
    // - Amplo estacionamento pavimentado (Arenaparkeringen) ao lado oeste/noroeste: 168u x 118u (~269m x 189m)!
    // - Via de acesso ligando a esplanada e estacionamento em direção ao bairro / #21465
    return {
      name: 'Toliv Nationalarena',
      center: [cx, cy],
      poiPos: toWorld(0, 0),
      angle,
      u: [ux, uy],
      n: [nx, ny],
      toWorld,
      esplanadePoly: makeRoundedRect(-86, 86, -71, 71, 24, 5),
      outerBowlPoly: makeRoundedRect(-72, 72, -58, 58, 28, 6),
      roofInnerHolePoly: makeRoundedRect(-38, 38, -26, 26, 12, 5),
      pitchPoly: makeRect(-33, 33, -21.5, 21.5),
      // Amplo estacionamento principal a oeste (-262 .. -94 em along, -68 .. +62 em across => 168u x 130u!)
      parkingPoly: makeRoundedRect(-258, -94, -68, 62, 10, 4),
      // Bolsão extra de ônibus de delegações/torcedores ao norte (-76 .. +76, -118 .. -76)
      busParkingPoly: makeRoundedRect(-74, 74, -114, -76, 8, 3),
      // Avenida de acesso pavimentada ligando o complexo ao bairro junto a #21465 (lado SE: across +70..+160)
      accessRoadLine: [
        toWorld(-176, 62),
        toWorld(-176, 94),
        toWorld(12, 94),
        toWorld(48, 152)
      ],
      // Raios de exclusão rápida de árvores/praças procedurais
      clearCenterA: toWorld(0, -10),
      clearRadiusA: 122,
      clearCenterB: toWorld(-176, -3),
      clearRadiusB: 108
    };
  }

  /**
   * Fonte única da verdade (2D, 2.5D e 3D Livre) para o Aeroporto Internacional de Emelle (EME)
   * no lado oeste de Västermalm: pista 09/27, taxiways, pátios, terminal escandinavo com 2 píeres e fingers,
   * torre de controle, 3 hangares de manutenção, 4 galpões de carga/logística aérea, parque de combustível,
   * quartel de bombeiros, estacionamento e rodovias de ligação a Road[2] (sul) e Road[5] (norte)!
   */
  function buildAirportGeometry() {
    // Centro na ampla planície oeste livre (escala unificada 0.72x coerente com o Estádio e a malha urbana!)
    const cx = -3250.0;
    const cy = -40.0;
    const S = 0.72;
    const angle = 0.0; // Alinhamento Leste-Oeste perfeito (Pista 09 / 27)
    const toWorld = (x, z) => [+(cx + x * S).toFixed(2), +(cy + z * S).toFixed(2)];
    const rect = (x0, x1, z0, z1) => [toWorld(x0, z0), toWorld(x1, z0), toWorld(x1, z1), toWorld(x0, z1)];

    // Pista 09/27 (1540u ≈ 2.46 km x 34u ≈ 54 m) ao norte (z = -255)
    const runwayPoly = rect(-770, 770, -272, -238);
    // Taxiway paralela A (z = -170, largura 16u) + 5 taxiways de saída/ligação
    const taxiwayMainPoly = rect(-770, 770, -178, -162);
    const taxiConnectors = [
      rect(-758, -740, -240, -170),
      rect(-360, -342, -240, -170),
      rect(-30, -12, -240, -170),
      rect(340, 358, -240, -170),
      rect(740, 758, -240, -170)
    ];

    // Grande pátio de aeronaves (Terminal + Hangares + Carga) unificado em concreto claro
    const mainApronPoly = rect(-240, 220, -164, 58);
    const hangarApronPoly = rect(-630, -240, -164, 48);
    const cargoApronPoly = rect(220, 620, -164, 40);

    // Terminal Internacional Escandinavo (Arlanda/Landvetter): saguão principal + 2 píeres (Pir A & Pir B)
    const terminalMainPoly = rect(-165, 55, 58, 126);
    const pierAPoly = rect(-142, -114, -76, 62);
    const pierBPoly = rect(2, 30, -76, 62);

    // Torre de Controle Escandinava (Flygledartornet)
    const towerPos = toWorld(148, 36);

    // 3 Hangares de Manutenção (Toliv Technics — oeste)
    const hangars = [
      { id: 'H1', x: -555, z: 86, w: 84, d: 66, h: 21, poly: rect(-597, -513, 53, 119) },
      { id: 'H2', x: -438, z: 86, w: 84, d: 66, h: 21, poly: rect(-480, -396, 53, 119) },
      { id: 'H3', x: -328, z: 80, w: 66, d: 54, h: 17, poly: rect(-361, -295, 53, 107) }
    ];

    // 4 Galpões de Logística & Carga Aérea (Emelle Cargo City — leste)
    const warehouses = [
      { id: 'C1', x: 315, z: 76, w: 96, d: 46, h: 12.5, poly: rect(267, 363, 53, 99) },
      { id: 'C2', x: 445, z: 76, w: 96, d: 46, h: 12.5, poly: rect(397, 493, 53, 99) },
      { id: 'C3', x: 315, z: 162, w: 96, d: 46, h: 12.5, poly: rect(267, 363, 139, 185) },
      { id: 'C4', x: 445, z: 162, w: 96, d: 46, h: 12.5, poly: rect(397, 493, 139, 185) }
    ];

    // Parque de Combustível (Fuel Farm — 6 tanques) + Quartel de Bombeiros do Aeroporto
    const fuelFarmPoly = rect(538, 636, 48, 128);
    const fireStationPoly = rect(182, 232, -138, -106);

    // Estacionamento de Passageiros (Edifício-Garagem P-Hus + Grande Estacionamento Aberto + Pátio de Caminhões de Carga)
    const garagePoly = rect(-145, -35, 162, 224);
    const openParkingPoly = rect(-22, 168, 162, 268);
    const cargoTruckYardPoly = rect(245, 520, 100, 230);

    // Vias expressas de acesso ligando o Aeroporto a Road[2] (sul, Västermalm) e Road[5] (norte)!
    const accessSouthRoad = [
      toWorld(-55, 142),
      toWorld(-55, 295),
      toWorld(85, 420),
      [-3155, 971] // Conecta direto à Road[2] pt[21]!
    ];
    const accessCargoNorthRoad = [
      toWorld(380, 215),
      toWorld(848, 215),
      toWorld(848, -360),
      [-2540, -851] // Contorna limpo fora da cabeceira 27 e conecta direto à Road[5] pt[15]!
    ];
    const perimeterRoadLine = [
      toWorld(-220, 142),
      toWorld(545, 142)
    ];

    return {
      name: 'Emelle Internationella Flygplats (EME)',
      center: [cx, cy],
      scale: S,
      angle,
      toWorld,
      // Limite geral do sítio aeroportuário (gramado operacional + cerca)
      airfieldBounds: { minX: cx - 825 * S, maxX: cx + 825 * S, minY: cy - 330 * S, maxY: cy + 310 * S },
      airfieldPoly: rect(-820, 820, -325, 305),
      runwayPoly,
      taxiwayMainPoly,
      taxiConnectors,
      mainApronPoly,
      hangarApronPoly,
      cargoApronPoly,
      terminalMainPoly,
      pierAPoly,
      pierBPoly,
      towerPos,
      hangars,
      warehouses,
      fuelFarmPoly,
      fireStationPoly,
      garagePoly,
      openParkingPoly,
      cargoTruckYardPoly,
      accessSouthRoad,
      accessCargoNorthRoad,
      perimeterRoadLine,
      poiPos: toWorld(-55, 92),
      hangarsPoiPos: toWorld(-455, 86),
      cargoPoiPos: toWorld(380, 118),
      towerPoiPos: towerPos
    };
  }

  /**
   * Fonte única da verdade (2D, 2.5D e 3D Livre) para a paisagem escandinava do sul/centro da Suécia:
   * - Colinas e serras suaves arborizadas nos horizontes Norte, Oeste e Leste (sem picos alpinos artificiais)
   * - Manchas florestais orgânicas no cinturão verde ao redor da cidade
   */
  function buildNordicLandscapeGeometry() {
    // Gerador determinístico para manter 2D, 2.5D e 3D 100% idênticos
    let seed = 20260517;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

    const islands = [];

    // 2. Cadeias de colinas e serras suecas suaves (florestadas, arredondadas, sem picos alpinos pontiagudos!)
    // Distribuídas nos horizontes Oeste, Noroeste, Norte, Nordeste e Leste (mantendo o horizonte Sul aberto para o mar!)
    const ridgeCenters = [
      // Colinas suaves intermediárias (3.400u .. 5.400u)
      { x: -4950, z: -1350, rx: 1250, rz: 920,  h: 115, ang: 0.25 },
      { x: -4750, z: 180,   rx: 1050, rz: 780,  h: 95,  ang: -0.18 },
      { x: -3950, z: -3100, rx: 1350, rz: 980,  h: 130, ang: 0.42 },
      { x: -2350, z: -3950, rx: 1400, rz: 960,  h: 135, ang: 0.15 },
      { x: -450,  z: -4350, rx: 1550, rz: 1020, h: 145, ang: -0.12 },
      { x: 1550,  z: -4100, rx: 1450, rz: 980,  h: 140, ang: -0.35 },
      { x: 3450,  z: -3350, rx: 1380, rz: 950,  h: 130, ang: -0.45 },
      { x: 4650,  z: -1650, rx: 1280, rz: 920,  h: 118, ang: 0.22 },
      { x: 4750,  z: 280,   rx: 1200, rz: 850,  h: 105, ang: -0.25 },
      // Serras suecas de fundo no horizonte (6.200u .. 9.600u — silhueta suave e florestada!)
      { x: -7800, z: -2600, rx: 2400, rz: 1650, h: 255, ang: 0.35 },
      { x: -7400, z: 450,   rx: 2100, rz: 1450, h: 215, ang: -0.15 },
      { x: -6400, z: -5600, rx: 2500, rz: 1750, h: 285, ang: 0.50 },
      { x: -3400, z: -7200, rx: 2700, rz: 1850, h: 310, ang: 0.18 },
      { x: 150,   z: -7750, rx: 2850, rz: 1900, h: 325, ang: -0.08 },
      { x: 3650,  z: -7050, rx: 2650, rz: 1800, h: 300, ang: -0.32 },
      { x: 6650,  z: -5150, rx: 2450, rz: 1700, h: 275, ang: -0.48 },
      { x: 7850,  z: -2100, rx: 2350, rz: 1650, h: 245, ang: 0.28 },
      { x: 7500,  z: 1150,  rx: 2150, rz: 1450, h: 205, ang: -0.20 }
    ];

    // 3. Manchas florestais orgânicas (Skogsområden) no cinturão verde ao redor da cidade para 2D/2.5D
    const forestSpecs = [
      { x: -2720, z: -1680, rx: 460, rz: 310 },
      { x: -1850, z: -2050, rx: 480, rz: 340 },
      { x: -950,  z: -2750, rx: 560, rz: 380 },
      { x: -120,  z: -3020, rx: 480, rz: 330 },
      { x: 1480,  z: -2550, rx: 540, rz: 370 },
      { x: 2450,  z: -2250, rx: 520, rz: 350 },
      { x: 3280,  z: -1150, rx: 520, rz: 350 },
      { x: 3150,  z: -180,  rx: 480, rz: 340 },
      { x: 2880,  z: 1440,  rx: 430, rz: 280 },
      { x: -2950, z: 1220,  rx: 520, rz: 320 },
      { x: -4550, z: -220,  rx: 580, rz: 440 },
      { x: -4350, z: -1080, rx: 540, rz: 390 },
      { x: 1620,  z: -1580, rx: 320, rz: 240 },
      { x: 1820,  z: -1120, rx: 260, rz: 190 }
    ];
    const forestPatches = forestSpecs.map((fs, idx) => {
      const pts = [];
      const segs = 16;
      const p1 = rand() * Math.PI * 2, p2 = rand() * Math.PI * 2;
      for (let k = 0; k < segs; k++) {
        const a = (k / segs) * Math.PI * 2;
        const w = 1.0 + 0.18 * Math.sin(a * 3 + p1) + 0.10 * Math.cos(a * 5 + p2);
        pts.push([+(fs.x + Math.cos(a) * fs.rx * w).toFixed(1), +(fs.z + Math.sin(a) * fs.rz * w).toFixed(1)]);
      }
      return { ...fs, id: 'for_' + idx, ring: pts };
    });

    return { islands, ridgeCenters, forestPatches };
  }

  /**
   * Fonte única da verdade (2D, 2.5D e 3D Livre) para os 5 complexos industriais periféricos de Emelle
   * (100 fábricas e centros de distribuição reais em data/emelle-map.js: #24488 .. #24587):
   * - Pátios pavimentados industriais, avenidas internas para carretas, acessos às rodovias arteriais
   * - Ramal ferroviário de carga em Rälsporten conectado à linha tronco Räls System (Road[1])
   * - Pátios de contêineres e zonas de exclusão plana para o terreno 3D!
   */
  function buildIndustrialParksGeometry() {
    const S = 0.60; // Compactação 0.60x em torno do centro de cada parque (100% harmônico com o Estádio e o Porto!)
    const makePark = (cfg) => {
      const ca = Math.cos(cfg.ang), sa = Math.sin(cfg.ang);
      const wS = +(cfg.w * S).toFixed(1), dS = +(cfg.d * S).toFixed(1);
      const toW = (lx, ly) => [
        +(cfg.cx + lx * S * ca - ly * S * sa).toFixed(2),
        +(cfg.cy + lx * S * sa + ly * S * ca).toFixed(2)
      ];
      const hw = cfg.w * 0.5, hd = cfg.d * 0.5;
      const padPoly = [
        toW(-hw, -hd), toW(hw, -hd), toW(hw, hd), toW(-hw, hd)
      ];
      const internalRoads = cfg.localRoads.map(line => line.map(p => toW(p[0], p[1])));
      const accessRoads = cfg.accessRoads || [];
      const railSpurs = (cfg.railSpurs || []);
      const containerYards = (cfg.localYards || []).map(y => ({
        poly: [toW(y[0], y[2]), toW(y[1], y[2]), toW(y[1], y[3]), toW(y[0], y[3])],
        center: toW((y[0] + y[1]) * 0.5, (y[2] + y[3]) * 0.5),
        w: (y[1] - y[0]) * S,
        d: (y[3] - y[2]) * S,
        ang: cfg.ang
      }));
      const bounds = polygonBounds(padPoly);
      const containsLocal = (wx, wy, extra = 0) => {
        const dx = wx - cfg.cx, dy = wy - cfg.cy;
        const lx = dx * ca + dy * sa;
        const ly = -dx * sa + dy * ca;
        return Math.abs(lx) <= wS * 0.5 + extra && Math.abs(ly) <= dS * 0.5 + extra;
      };
      return {
        id: cfg.id,
        name: cfg.name,
        subtitle: cfg.subtitle,
        cx: cfg.cx,
        cy: cfg.cy,
        ang: cfg.ang,
        w: wS,
        d: dS,
        toWorld: toW,
        padPoly,
        bounds,
        internalRoads,
        accessRoads,
        railSpurs,
        containerYards,
        containsLocal
      };
    };

    const parks = [
      // 1. Flyghamnen Logistikpark (22 edifícios — Logística aérea, e-commerce & cadeia fria ao lado do Aeroporto EME)
      makePark({
        id: 'flyghamnen',
        name: 'Flyghamnen Logistikpark',
        subtitle: 'Logística Aérea, E-Commerce & Cadeia Fria',
        cx: -2140, cy: -1100, ang: 0.0, w: 660, d: 420,
        localRoads: [
          [[-318, -104], [318, -104]],
          [[-318, 0],    [318, 0]],
          [[-318, 104],  [318, 104]],
          [[0, -196],    [0, 196]]
        ],
        accessRoads: [
          [[-2140, -982], [-2140, -826], [-2083, -818]],
          [[-2242, -982], [-2242, -822], [-2293, -814]]
        ],
        localYards: [[-312, -210, -204, -184]]
      }),

      // 2. Västhamnen Industriområde (20 edifícios — Automotiva EV, baterias, eólica offshore, robótica & propulsão naval)
      makePark({
        id: 'vasthamnen',
        name: 'Västhamnen Industriområde',
        subtitle: 'Automotiva EV, Baterias, Eólica & Indústria Naval',
        cx: -3525, cy: 528, ang: 0.0, w: 710, d: 396,
        localRoads: [
          [[-342, -66], [342, -66]],
          [[-342, 66],  [342, 66]],
          [[-112, -184], [-112, 184]],
          [[168, -184],  [168, 184]]
        ],
        accessRoads: [
          [[-3320, 568], [-3160, 568]],
          [[-3525, 638], [-3525, 865], [-3455, 911]]
        ],
        localYards: [[180, 256, 28, 54]]
      }),

      // 3. Norra Backa & Skogsberg Företagspark (20 edifícios — BioPharma, MedTech, Telecom, Madeira CLT & Climatização)
      makePark({
        id: 'norra_backa',
        name: 'Norra Backa & Skogsberg',
        subtitle: 'BioPharma, MedTech, Telecom & Madeira CLT',
        cx: 490, cy: -3540, ang: 0.0, w: 630, d: 496,
        localRoads: [
          [[-302, -126], [302, -126]],
          [[-302, 0],    [302, 0]],
          [[-302, 126],  [302, 126]],
          [[-162, -234], [-162, 234]],
          [[176, -234],  [176, 234]]
        ],
        accessRoads: [
          [[672, -3464], [912, -3464], [945, -3425]],
          [[672, -3540], [992, -3540], [1030, -3585]]
        ]
      }),

      // 4. Rälsporten Godsterminal & Industripark (18 edifícios — Terminal Intermodal, Aço Verde, Papel & Economia Circular)
      makePark({
        id: 'ralsporten',
        name: 'Rälsporten Godsterminal',
        subtitle: 'Terminal Ferroviário, Aço Especial & Papel',
        cx: 3510, cy: -1860, ang: 0.0, w: 670, d: 444,
        localRoads: [
          [[-322, -84], [322, -84]],
          [[-322, 60],  [322, 60]],
          [[-188, -206], [-188, 206]],
          [[142, -206],  [142, 206]]
        ],
        accessRoads: [
          [[3316, -1824], [3060, -1824], [2950, -1880]]
        ],
        railSpurs: [
          // Ramal duplo saindo da Räls System (Road[1]) direto para a doca norte compacta do Kombiterminal!
          [[3180, -2098], [3260, -2018], [3350, -1978], [3702, -1978]],
          [[3260, -2045], [3360, -1986], [3696, -1986]]
        ],
        localYards: [[-295, -165, -189, -179], [185, 295, 165, 202]]
      }),

      // 5. Södra Kustverken & Hamnlogistik (20 edifícios — Usina Biokraft, Alimentos, Cervejaria & Logística Portuária)
      makePark({
        id: 'sodra_kustverken',
        name: 'Södra Kustverken',
        subtitle: 'Usina Biokraft, Alimentos, Cervejaria & Porto',
        cx: 3490, cy: 1030, ang: 0.46, w: 716, d: 396,
        localRoads: [
          [[-344, -66], [344, -66]],
          [[-344, 66],  [344, 66]],
          [[-198, -184], [-198, 184]],
          [[108, -184],  [108, 184]]
        ],
        accessRoads: [
          [[3528, 922], [3580, 745], [3643, 673]],
          [[3442, 1134], [3378, 1255], [3334, 1294]]
        ],
        localYards: [[160, 290, 162, 186]]
      })
    ];

    const isInsideAnyPark = (x, z, extra = 0) => {
      for (let i = 0; i < parks.length; i++) {
        if (parks[i].containsLocal(x, z, extra)) return true;
      }
      return false;
    };

    return { parks, isInsideAnyPark };
  }

  /**
   * Fonte única da verdade (2D, 2.5D e 3D Livre) para o Complexo Portuário Internacional de Emelle
   * (Emelle Internationella Hamn — Sydöstra Djuphamnen) e o novo ramal ferroviário de cargas HAMNBANAN
   * conectado diretamente à linha tronco Räls System (Road[1])!
   */
  function buildDeepPortGeometry() {
    const rect = (x0, x1, y0, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

    // 1. Plataforma aterrada principal compacta + 3 píeres profundos proporcionais à escala nativa de Emelle (20x25u/prédio!)
    const mainQuayPoly = rect(2020, 2480, 1920, 2380);
    const pierContainerPoly = rect(1820, 2024, 1934, 2024); // Píer 1: Contêineres (204u x 90u)
    const pierBulkPoly = rect(1855, 2024, 2178, 2254);      // Píer 2: Grãos/Granéis & Ro-Ro (169u x 76u)
    const pierEnergyPoly = rect(1915, 2024, 2334, 2362);    // Píer 3: Petróleo & Biocombustíveis (109u x 28u)

    // 2. Zonas operacionais pavimentadas compactas dentro do porto
    const containerYardPoly = rect(2034, 2244, 1934, 2116);
    const grainSiloPadPoly = rect(2036, 2192, 2146, 2248);
    const tankFarmBundPoly = rect(2036, 2236, 2274, 2368);
    const railYardPadPoly = rect(2256, 2308, 1932, 2354);
    const truckParkingPoly = rect(2322, 2466, 2198, 2276);
    const carParkingPoly = rect(2322, 2466, 2288, 2366);

    // 3. Guindastes de Contêineres STS (Ship-to-Shore) no Píer 1 (5 pórticos em escala real!)
    const stsCranes = [
      { x: 1864, y: 2016, side: 1 },
      { x: 1920, y: 2016, side: 1 },
      { x: 1976, y: 2016, side: 1 },
      { x: 1884, y: 1942, side: -1 },
      { x: 1956, y: 1942, side: -1 }
    ];

    // 4. Guindastes RTG de pátio de contêineres (4 unidades) + 2 RMG sobre o pátio ferroviário
    const rtgCranes = [
      { x: 2088, y: 1982 },
      { x: 2088, y: 2068 },
      { x: 2190, y: 1982 },
      { x: 2190, y: 2068 }
    ];
    const rmgRailCranes = [
      { x: 2282, y: 2005 },
      { x: 2282, y: 2105 }
    ];

    // 5. Bateria de 12 silos verticais de grãos (r=7.5u => Ø 15u, escala real ao lado dos prédios de 20u!)
    const grainSilos = [];
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 6; col++) {
        grainSilos.push({
          x: 2054 + col * 24,
          y: 2174 + row * 44,
          r: 7.5,
          h: 17.5
        });
      }
    }

    // 6. Parque de 10 tanques cilíndricos de combustível e biocombustíveis (r=12.5u => Ø 25u!)
    const fuelTanks = [];
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 5; col++) {
        fuelTanks.push({
          x: 2058 + col * 38,
          y: 2298 + row * 42,
          r: 12.5,
          h: 8.8
        });
      }
    }

    // 7. Esteira elevada de grãos (Silos -> Píer 2) e duto de combustíveis (Tanques -> Píer 3)
    const grainConveyorLine = [[2190, 2196], [2020, 2196], [1900, 2196]];
    const fuelPipelineLine = [[2230, 2348], [2020, 2348], [1930, 2348]];

    // 8. 5 Navios oceânicos em escala real nativa (135u porta-contêineres, 105u graneleiro/Ro-Ro, 95u petroleiro!)
    const ships = [
      { id: 'cont_s', type: 'container', name: 'MV Toliv Crown', x: 1920, y: 2046, len: 138, beam: 19, dir: 1 },
      { id: 'cont_n', type: 'container', name: 'MV Nordica Star', x: 1924, y: 1914, len: 122, beam: 17, dir: -1 },
      { id: 'bulk',   type: 'bulk',      name: 'MV Svea Harvest', x: 1936, y: 2160, len: 108, beam: 16, dir: 1 },
      { id: 'roro',   type: 'roro',      name: 'MV Emelle Auto Express', x: 1938, y: 2272, len: 102, beam: 16, dir: 1 },
      { id: 'tanker', type: 'tanker',    name: 'MT Skagerak Energy', x: 1966, y: 2378, len: 96, beam: 15, dir: -1 }
    ];

    // 9. NOVA LINHA FERROVIÁRIA DO PORTO — HAMNBANAN (conectada diretamente à Räls System / Road[1]!)
    const hamnbananMain = [
      [3860, -2263],
      [3990, -2220],
      [4085, -2100],
      [4140, -1860],
      [4160, -1320],
      [4170, -680],
      [4180, 0],
      [4190, 680],
      [4160, 1280],
      [4020, 1580],
      [3740, 1740],
      [3320, 1830],
      [2760, 1885],
      [2340, 1905],
      [2285, 1945],
      [2285, 2345]
    ];
    const hamnbananWestChord = [
      [3620, -2225],
      [3885, -2170],
      [4055, -2035],
      [4140, -1860]
    ];
    // 4 trilhos paralelos no pátio intermodal ferroviário do Porto (Hamnbangården)
    const portYardTracks = [
      [[2285, 1940], [2274, 1958], [2264, 1978], [2264, 2345]],
      [[2285, 1940], [2279, 1958], [2275, 1978], [2275, 2345]],
      [[2285, 1940], [2285, 2345]],
      [[2285, 1940], [2294, 1958], [2297, 1978], [2297, 2345]]
    ];

    // 10. Vias internas do Porto e Rodovia Expressa Portuária (Hamnleden -> Road[6])
    const portRoads = [
      [[2476, 2124], [2920, 2124], [3440, 2020], [3706, 1880]],
      [[2314, 1930], [2314, 2370]],
      [[2476, 2124], [2314, 2124], [2248, 2128], [2028, 2128]],
      [[2028, 2128], [2028, 1980], [1835, 1980]],
      [[2028, 2128], [2028, 2224], [1870, 2224]],
      [[2472, 1930], [2472, 2370]]
    ];

    const isInsidePort = (x, z, extra = 0) => {
      if (x >= 2020 - extra && x <= 2480 + extra && z >= 1920 - extra && z <= 2380 + extra) return true;
      if (x >= 1820 - extra && x <= 2024 + extra && z >= 1934 - extra && z <= 2024 + extra) return true;
      if (x >= 1855 - extra && x <= 2024 + extra && z >= 2178 - extra && z <= 2254 + extra) return true;
      if (x >= 1915 - extra && x <= 2024 + extra && z >= 2334 - extra && z <= 2362 + extra) return true;
      return false;
    };

    return {
      name: 'Emelle Internationella Hamn',
      center: [2220, 2140],
      cameraTarget: [2150, 2150],
      mainQuayPoly,
      pierContainerPoly,
      pierBulkPoly,
      pierEnergyPoly,
      containerYardPoly,
      grainSiloPadPoly,
      tankFarmBundPoly,
      railYardPadPoly,
      truckParkingPoly,
      carParkingPoly,
      stsCranes,
      rtgCranes,
      rmgRailCranes,
      grainSilos,
      fuelTanks,
      grainConveyorLine,
      fuelPipelineLine,
      ships,
      hamnbananMain,
      hamnbananWestChord,
      portYardTracks,
      portRoads,
      isInsidePort
    };
  }

  /**
   * Fonte única da verdade (2D, 2.5D e 3D Livre) para os 7 grandes marcos metropolitanos e costeiros de Emelle
   * (100% calibrados na escala nativa da cidade: prédios urbanos 20x25u, avenidas 8u!):
   */
  function buildCivicAndCoastalLandmarksGeometry() {
    const rect = (x0, x1, y0, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const ellipsePoly = (cx, cy, rx, ry, segs = 22) => {
      const pts = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push([+(cx + Math.cos(a) * rx).toFixed(1), +(cy + Math.sin(a) * ry).toFixed(1)]);
      }
      return pts;
    };

    // 1. HOSPITAL UNIVERSITÁRIO (campus compacto e proporcional: 190u x 165u ao lado da Road[4]!)
    const hospital = {
      name: 'Emelle Universitetssjukhus',
      center: [1135, -2998],
      campusPoly: rect(1040, 1230, -3080, -2915),
      parkingPoly: rect(1054, 1138, -2950, -2922),
      gardenPoly: rect(1148, 1218, -2992, -2922),
      helipadPos: [1097, -3030],
      ambulanceBay: [1068, -2994],
      accessRoads: [
        [[1042, -2995], [873, -2955]],
        [[1042, -2995], [1222, -2995]],
        [[1136, -3072], [1136, -2922]]
      ],
      bounds: { minX: 1040, maxX: 1230, minY: -3080, maxY: -2915 }
    };

    // 2. GRANDE PARQUE METROPOLITANO, JARDIM BOTÂNICO & CEMITÉRIO-BOSQUE (420u x 320u — pulmão verde proporcional!)
    const park = {
      name: 'Emelle Stadspark & Skogskyrkogården',
      center: [-730, -3660],
      parkPoly: rect(-940, -520, -3820, -3500),
      cemeteryPoly: rect(-640, -528, -3810, -3510),
      lakePoly: ellipsePoly(-805, -3655, 74, 46, 24),
      amphitheaterPos: [-702, -3588],
      bridgeLine: [[-805, -3704], [-805, -3606]],
      paths: [
        [[-930, -3655], [-882, -3655], [-845, -3595], [-740, -3585], [-650, -3655], [-530, -3655]],
        [[-805, -3812], [-805, -3704]],
        [[-805, -3606], [-805, -3508]],
        [[-920, -3752], [-710, -3752], [-645, -3700], [-540, -3700]],
        [[-585, -3802], [-585, -3518]]
      ],
      accessRoads: [
        [[-520, -3655], [180, -3655]]
      ],
      bounds: { minX: -940, maxX: -520, minY: -3820, maxY: -3500 }
    };

    // 3A. PARQUE EÓLICO COSTEIRO OFFSHORE (16 turbinas brancas elegantes na baía sul!)
    const windTurbines = [];
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 8; col++) {
        windTurbines.push({
          x: -1450 + col * 310 + row * 155,
          y: 2680 + row * 320,
          phase: (col * 0.77 + row * 1.9) % (Math.PI * 2)
        });
      }
    }

    // 3B. ESTAÇÃO DE TRATAMENTO DE ÁGUA & SANEAMENTO (planta compacta 180u x 150u, tanques Ø 22u!)
    const waterPlant = {
      name: 'Emelle Vatten- & Reningsverk',
      center: [-3230, -2065],
      padPoly: rect(-3320, -3140, -2140, -1990),
      clarifiers: [
        { x: -3288, y: -2108, r: 11 }, { x: -3250, y: -2108, r: 11 },
        { x: -3212, y: -2108, r: 11 }, { x: -3174, y: -2108, r: 11 },
        { x: -3288, y: -2072, r: 11 }, { x: -3250, y: -2072, r: 11 },
        { x: -3212, y: -2072, r: 11 }, { x: -3174, y: -2072, r: 11 }
      ],
      intakePipe: [[-3230, -2140], [-3230, -2640]],
      accessRoads: [
        [[-3230, -1990], [-3230, -1700], [-3293, -1534]]
      ],
      bounds: { minX: -3320, maxX: -3140, minY: -2140, maxY: -1990 }
    };

    // 4. TERMINAL INTERNACIONAL DE BALSAS & CRUZEIROS + MARINA (plataforma compacta 210u x 210u na costa oeste!)
    const cruiseMarina = {
      name: 'Emelle Färje- & Kryssningsterminal',
      center: [-2335, 2025],
      quayPoly: rect(-2450, -2240, 1920, 2130),
      cruisePierPoly: rect(-2244, -2078, 2032, 2076),
      ferryPierPoly: rect(-2244, -2106, 2106, 2130),
      parkingPoly: rect(-2438, -2346, 1940, 2116),
      marinaPiers: [
        rect(-2130, -2030, 1938, 1944),
        rect(-2148, -2030, 1966, 1972),
        rect(-2166, -2030, 1994, 2000)
      ],
      breakwaterPoly: rect(-2018, -2008, 1926, 2016),
      ships: [
        { type: 'cruise', name: 'MS Aurora Borealis', x: -2158, y: 2016, len: 126, beam: 18 },
        { type: 'ferry',  name: 'MS Toliv Viking',    x: -2166, y: 2091, len: 102, beam: 16 }
      ],
      accessRoads: [
        [[-2630, 2500], [-2530, 2500], [-2462, 2025], [-2740, 1400], [-2965, 1160], [-2965, 960]]
      ],
      bounds: { minX: -2450, maxX: -2010, minY: 1920, maxY: 2130 }
    };

    // 5. POLO COMERCIAL PERIFÉRICO (Nordica Galleria & HEMMA — 230u x 165u, super compacto e realista!)
    const mall = {
      name: 'Nordica Galleria & Emelle Köpcentrum',
      center: [-2965, 1242],
      padPoly: rect(-3080, -2850, 1160, 1325),
      parkingPoly: rect(-3068, -2862, 1172, 1236),
      solarCanopies: [
        rect(-3058, -2872, 1182, 1190),
        rect(-3058, -2872, 1202, 1210),
        rect(-3058, -2872, 1222, 1230)
      ],
      accessRoads: [
        [[-2965, 1160], [-2965, 955]],
        [[-3072, 1248], [-2858, 1248]]
      ],
      bounds: { minX: -3080, maxX: -2850, minY: 1160, maxY: 1325 }
    };

    // 6. BASE DA GUARDA COSTEIRA & SALVAMENTO MARÍTIMO (compacta 135u x 125u na entrada oeste!)
    const coastGuard = {
      name: 'Kustbevakningen — Emelle Sjöbas',
      center: [-2550, 2502],
      quayPoly: rect(-2620, -2485, 2440, 2565),
      patrolPierPoly: rect(-2488, -2385, 2482, 2516),
      helipadPos: [-2520, 2526],
      radarPos: [-2536, 2468],
      cutters: [
        { name: 'KBV-01', x: -2428, y: 2472, len: 30, beam: 5.5 },
        { name: 'KBV-02', x: -2428, y: 2526, len: 26, beam: 5.0 },
        { name: 'SAR-04', x: -2466, y: 2526, len: 18, beam: 4.5 }
      ],
      bounds: { minX: -2620, maxX: -2385, minY: 2440, maxY: 2565 }
    };

    // 7. ROTAS DE VIDA DINÂMICA NA BAÍA (Balsas, Rebocadores e Veleiros animados em 3D!)
    const bayRoutes = {
      ferries: [
        [[-220, 910], [-720, 1280], [-1340, 1650], [-1940, 1980]],
        [[360, 960], [820, 1340], [1260, 1680], [1720, 1960]]
      ],
      tugboats: [
        [[1680, 2090], [1820, 2115], [1940, 2105], [1820, 2075]],
        [[1640, 2295], [1780, 2320], [1880, 2305], [1740, 2260]]
      ],
      sailboats: [
        { cx: -1150, cy: 1750, rx: 320, ry: 180, spd: 0.055, ph: 0.2 },
        { cx: -650,  cy: 1450, rx: 280, ry: 160, spd: -0.048, ph: 1.4 },
        { cx: 120,   cy: 1580, rx: 350, ry: 210, spd: 0.042, ph: 2.7 },
        { cx: 780,   cy: 1880, rx: 290, ry: 175, spd: -0.050, ph: 3.9 },
        { cx: -1480, cy: 2150, rx: 240, ry: 140, spd: 0.060, ph: 4.8 },
        { cx: -320,  cy: 2120, rx: 380, ry: 200, spd: 0.038, ph: 5.5 }
      ]
    };

    const allExclusions = [hospital.bounds, park.bounds, waterPlant.bounds, cruiseMarina.bounds, mall.bounds, coastGuard.bounds];
    const isInsideAnyCivicLandmark = (x, z, extra = 0) => {
      for (let i = 0; i < allExclusions.length; i++) {
        const b = allExclusions[i];
        if (x >= b.minX - extra && x <= b.maxX + extra && z >= b.minY - extra && z <= b.maxY + extra) return true;
      }
      return false;
    };

    return {
      hospital,
      park,
      windTurbines,
      waterPlant,
      cruiseMarina,
      mall,
      coastGuard,
      bayRoutes,
      isInsideAnyCivicLandmark
    };
  }

  return {
    dist,
    polylineLength,
    pointInPolygon,
    polygonAreaAbs,
    polygonCentroid,
    polygonBounds,
    pointToSegmentDistance,
    pointToPolylineDistance,
    samplePolyline,
    findDistrictAt,
    interpolateColor,
    hexToRgb,
    encodeShareState,
    decodeShareState,
    offsetPolylineMiter,
    buildRingWaterfrontGeometry,
    buildRalsSystemGeometry,
    buildStadiumGeometry,
    buildAirportGeometry,
    buildNordicLandscapeGeometry,
    buildIndustrialParksGeometry,
    buildDeepPortGeometry,
    buildCivicAndCoastalLandmarksGeometry,
    uid
  };
})();
