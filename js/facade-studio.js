/**
 * facade-studio.js — Analisador geométrico da planta baixa, renderizador 3D de volumetria (massing)
 * e gerador de prompts arquitetônicos para Emelle (2026, inspiração sueca com variações orgânicas).
 */
window.EmelleFacadeStudio = (function () {
  const ARCH_STYLES = [
    {
      id: 'auto',
      label: 'Automático de Emelle (Sueco 2026 + variação orgânica)',
      short: 'Auto Emelle'
    },
    {
      id: 'stockholm_historic',
      label: 'Clássico de Estocolmo (estuque ocre/terracota, janelas altas)',
      short: 'Estocolmo'
    },
    {
      id: 'gothenburg_wood',
      label: 'Gotemburgo / Landshövdingehus (térreo pedra + madeira pintada)',
      short: 'Gotemburgo'
    },
    {
      id: 'malmo_brick',
      label: 'Malmö / Tijolo Báltico (tijolo aparente + reforma 2026)',
      short: 'Malmö Tijolo'
    },
    {
      id: 'nordic_modern',
      label: 'Escandinavo Contemporâneo (2015–2026, vidro/madeira/zinco)',
      short: 'Nórdico Moderno'
    },
    {
      id: 'eclectic_european',
      label: 'Eclético Continental (Art Nouveau / Neoclássico / Pós-guerra)',
      short: 'Eclético'
    },
    {
      id: 'weathered_urban',
      label: 'Urbano Desgastado 2026 (reboco antigo, oficina, periferia)',
      short: 'Desgastado'
    }
  ];

  const MODEL_PRESETS = [
    { id: 'gemini-3.1-flash-image-preview', label: 'Nano Banana 2 / Gemini 3.1 Flash Image (Rápido)' },
    { id: 'gemini-3-pro-image-preview', label: 'Nano Banana Pro / Gemini 3 Pro Image (Alta Fidelidade)' },
    { id: 'gemini-2.5-flash-image', label: 'Nano Banana / Gemini 2.5 Flash Image (Clássico)' }
  ];

  // Garante orientação consistente do polígono (área com sinal)
  function signedArea(ring) {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
      const p1 = ring[i];
      const p2 = ring[(i + 1) % ring.length];
      a += p1[0] * p2[1] - p2[0] * p1[1];
    }
    return a * 0.5;
  }

  // Normaliza ring para sentido horário em coordenadas de tela (+X direita, +Y baixo => área > 0)
  function normalizeRingCW(rawRing) {
    // Remove ponto final duplicado se existir
    const pts = [];
    for (let i = 0; i < rawRing.length; i++) {
      const p = rawRing[i];
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.25) {
        pts.push([p[0], p[1]]);
      }
    }
    if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.25) {
      pts.pop();
    }
    if (signedArea(pts) < 0) pts.reverse();
    return pts;
  }

  function getNearbyBuildings(renderer, bGeo, radiusWorld) {
    const cs = renderer._buildingCellSize || 120;
    const minX = bGeo.bounds.minX - radiusWorld;
    const maxX = bGeo.bounds.maxX + radiusWorld;
    const minY = bGeo.bounds.minY - radiusWorld;
    const maxY = bGeo.bounds.maxY + radiusWorld;
    const gx0 = Math.floor(minX / cs);
    const gx1 = Math.floor(maxX / cs);
    const gy0 = Math.floor(minY / cs);
    const gy1 = Math.floor(maxY / cs);

    const seen = new Set([bGeo.id]);
    const list = [];
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const cell = renderer._buildingGrid.get(gx + ',' + gy);
        if (!cell) continue;
        for (const cand of cell) {
          if (seen.has(cand.id)) continue;
          seen.add(cand.id);
          if (EmelleGeo.dist(bGeo.centroid, cand.centroid) <= radiusWorld + 40) {
            list.push(cand);
          }
        }
      }
    }
    return list;
  }

  function pointHitsAnyBuilding(pt, neighbors) {
    for (const nb of neighbors) {
      if (pt[0] < nb.bounds.minX - 1 || pt[0] > nb.bounds.maxX + 1 ||
          pt[1] < nb.bounds.minY - 1 || pt[1] > nb.bounds.maxY + 1) continue;
      if (EmelleGeo.pointInPolygon(pt, nb.ring)) return nb;
    }
    return null;
  }

  function minDistToPolylines(pt, polylines) {
    let minD = Infinity;
    for (const pts of polylines) {
      if (!pts || pts.length < 2) continue;
      const d = EmelleGeo.pointToPolylineDistance(pt, pts);
      if (d < minD) minD = d;
    }
    return minD;
  }

  function parseFloorsCount(floorsStr, areaSqm, wealth) {
    if (floorsStr) {
      const m = String(floorsStr).match(/(\d+)/);
      if (m) return Math.max(1, Math.min(14, parseInt(m[1], 10)));
      if (/t[eé]rre/i.test(floorsStr)) return 1;
      if (/sobrado/i.test(floorsStr)) return 2;
      if (/galp[aã]o/i.test(floorsStr)) return 2;
    }
    if (areaSqm > 500) return wealth > 60 ? 4 : 3;
    if (areaSqm > 220) return wealth > 55 ? 3 : 2;
    return wealth > 70 ? 3 : 2;
  }

  /**
   * Analisa geometricamente um prédio e seu entorno real em Emelle.
   */
  function analyzeBuildingGeometry(renderer, world, buildingId, frontChoiceIdx = 0) {
    const bGeo = renderer.buildingsById[buildingId];
    if (!bGeo) return null;

    const mpu = world.metersPerUnit || 1.6;
    const ring = normalizeRingCW(bGeo.ring);
    const neighbors = getNearbyBuildings(renderer, bGeo, 145);

    const roadLines = renderer.baseRoads.map(r => r.points);
    for (const st of (world.streets || [])) {
      if (st.points && st.points.length >= 2) roadLines.push(st.points);
    }
    const riverLines = renderer.riverPaths.map(r => r.points);

    // Analisa cada aresta do prédio
    const edges = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const lenWorld = Math.hypot(dx, dy);
      if (lenWorld < 0.8) continue;

      // Em CW com +Y para baixo, a normal externa apontando para FORA é (dy/len, -dx/len)
      const nx = dy / lenWorld;
      const ny = -dx / lenWorld;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

      // Amostra 3 pontos ao longo da aresta, projetando para fora (2.5 e 5.5 unidades)
      let attachedNb = null;
      let blockedCount = 0;
      const sampleTs = [0.25, 0.5, 0.75];
      for (const t of sampleTs) {
        const sx = a[0] + dx * t;
        const sy = a[1] + dy * t;
        const probeNear = [sx + nx * 2.4, sy + ny * 2.4];
        const probeMid = [sx + nx * 5.2, sy + ny * 5.2];
        const hit1 = pointHitsAnyBuilding(probeNear, neighbors);
        const hit2 = hit1 || pointHitsAnyBuilding(probeMid, neighbors);
        if (hit2) {
          blockedCount++;
          if (!attachedNb) attachedNb = hit2;
        }
      }

      const attached = blockedCount >= 2;
      const distRoad = minDistToPolylines([mid[0] + nx * 8, mid[1] + ny * 8], roadLines);
      const distRiver = minDistToPolylines([mid[0] + nx * 8, mid[1] + ny * 8], riverLines);

      // Pontuação para escolher a fachada principal natural (aberta + mais longa + perto de via)
      const openScore = (attached ? -1000 : 100) +
        Math.min(40, lenWorld) +
        (distRoad < 40 ? (40 - distRoad) * 0.9 : 0) +
        (distRiver < 60 ? 12 : 0);

      edges.push({
        index: edges.length,
        a,
        b,
        mid,
        normal: [nx, ny],
        tangent: [dx / lenWorld, dy / lenWorld],
        lenWorld,
        lenMeters: Math.max(2, Math.round(lenWorld * mpu * 10) / 10),
        attached,
        attachedNeighborId: attachedNb ? attachedNb.id : null,
        openScore
      });
    }

    // Ordena arestas candidatas para frente
    const openEdges = edges.filter(e => !e.attached).sort((x, y) => y.openScore - x.openScore);
    const candidateEdges = openEdges.length ? openEdges : edges.slice().sort((x, y) => y.lenWorld - x.lenWorld);
    const selectedFront = candidateEdges[frontChoiceIdx % candidateEdges.length] || edges[0];
    const fIdx = selectedFront.index;
    const prevEdge = edges[(fIdx - 1 + edges.length) % edges.length];
    const nextEdge = edges[(fIdx + 1) % edges.length];
    const backEdge = edges[(fIdx + Math.floor(edges.length / 2)) % edges.length];

    // Como o ring é CW (+Y baixo), olhando de fora para a fachada principal:
    // o vetor tangente (a -> b) vai da DIREITA para a ESQUERDA do observador!
    // Portanto: a aresta anterior (prevEdge, junto a 'a') fica à DIREITA do observador;
    // a aresta seguinte (nextEdge, junto a 'b') fica à ESQUERDA do observador.
    const leftSideEdge = nextEdge;
    const rightSideEdge = prevEdge;

    const leftAttached = Boolean(leftSideEdge && leftSideEdge.attached);
    const rightAttached = Boolean(rightSideEdge && rightSideEdge.attached);

    // Determina tipologia real
    let typology = 'detached';
    let typologyLabel = 'Prédio isolado (independente)';
    let cornerSide = null; // 'left' | 'right' | 'both' | null
    let cornerAngleDeg = null;

    if (leftAttached && rightAttached) {
      typology = 'infill';
      typologyLabel = 'Meio de quadra (geminado nos dois lados)';
    } else if (!leftAttached && !rightAttached && openEdges.length >= 3) {
      typology = 'detached';
      typologyLabel = 'Prédio independente (faces livres)';
    } else if (!leftAttached || !rightAttached) {
      typology = 'corner';
      cornerSide = (!leftAttached && rightAttached) ? 'left' : ((!rightAttached && leftAttached) ? 'right' : 'both');
      const openSide = cornerSide === 'left' ? leftSideEdge : rightSideEdge;
      if (openSide) {
        const dot = Math.max(-1, Math.min(1,
          selectedFront.normal[0] * openSide.normal[0] + selectedFront.normal[1] * openSide.normal[1]
        ));
        cornerAngleDeg = Math.round(180 - (Math.acos(dot) * 180 / Math.PI));
      }
      typologyLabel = cornerSide === 'both'
        ? 'Prédio de esquina dupla (frente e laterais abertas)'
        : `Prédio de esquina (${cornerAngleDeg || 90}°, aberto à ${cornerSide === 'left' ? 'esquerda' : 'direita'})`;
    }

    // Estima profundidade perpendicular à fachada selecionada
    const fn = selectedFront.normal;
    let minProj = Infinity, maxProj = -Infinity;
    for (const p of ring) {
      const proj = (p[0] - selectedFront.mid[0]) * (-fn[0]) + (p[1] - selectedFront.mid[1]) * (-fn[1]);
      if (proj < minProj) minProj = proj;
      if (proj > maxProj) maxProj = proj;
    }
    const depthMeters = Math.max(3, Math.round((maxProj - minProj) * mpu * 10) / 10);

    // Detecta distrito e contexto urbano
    const dist = EmelleGeo.findDistrictAt(bGeo.centroid, renderer.districts);
    const distData = dist ? (world.districts[dist.id] || {}) : {};
    const metrics = distData.metrics || { wealth: 50, education: 50, crime: 40, security: 50 };

    const nearRiver = minDistToPolylines(bGeo.centroid, riverLines) < 70;
    const nearWater = dist && (dist.id === 'Port District' || dist.id === 'Silk Heath' || dist.id === 'Green Square' || dist.id === 'Blackheart Gate');
    const areaSqm = Math.max(12, Math.round(bGeo.area * mpu * mpu));

    // Nome de rua mais próxima
    let nearestStreetName = null;
    let bestStreetD = 45;
    for (const st of (world.streets || [])) {
      const pts = (st.points && st.points.length >= 2)
        ? st.points
        : (st.baseRoadIndex != null && renderer.baseRoads[st.baseRoadIndex] ? renderer.baseRoads[st.baseRoadIndex].points : null);
      if (!pts) continue;
      const d = EmelleGeo.pointToPolylineDistance(selectedFront.mid, pts);
      if (d < bestStreetD) {
        bestStreetD = d;
        nearestStreetName = st.name;
      }
    }

    const isRuralZone = (!dist) && (bGeo.centroid[0] > 1050 && bGeo.centroid[1] < 450 && bGeo.centroid[1] > -2900);
    const targetData = (world.buildings && world.buildings[buildingId]) || null;
    const targetFloors = typeof renderer._getBuildingFloors === 'function'
      ? renderer._getBuildingFloors(buildingId, targetData, bGeo)
      : parseFloorsCount(targetData?.floors, areaSqm, metrics.wealth);

    // Detalhes reais (andares reais, dados cadastrais e contexto) de cada edifício vizinho próximo!
    const neighborDetails = [];
    for (const nb of neighbors) {
      const nbData = (world.buildings && world.buildings[nb.id]) || null;
      const nbFloors = typeof renderer._getBuildingFloors === 'function'
        ? renderer._getBuildingFloors(nb.id, nbData, nb)
        : parseFloorsCount(nbData?.floors, Math.max(12, Math.round(nb.area * mpu * mpu)), metrics.wealth);
      const nbIsRural = (!dist && nb.centroid[0] > 1050 && nb.centroid[1] < 450 && nb.centroid[1] > -2900);
      neighborDetails.push({
        geo: nb,
        data: nbData,
        floors: nbFloors,
        districtId: dist ? dist.id : null,
        isRuralZone: nbIsRural
      });
    }

    // Coleta trechos de muralhas históricas e torres de vigia próximas (ex: Palácio Real, muralha da cidade)
    const nearbyWalls = [];
    const nearbyTowers = [];
    const wallsFeat = (renderer.mapData && renderer.mapData.features || []).find(ft => ft.id === 'walls');
    if (wallsFeat && wallsFeat.geometries) {
      const cx = bGeo.centroid[0], cy = bGeo.centroid[1];
      const maxWallDist = 185;
      wallsFeat.geometries.forEach((g, wIdx) => {
        // Mantém murado apenas o Castelo / Palácio Real (wIdx === 1); o muro externo (wIdx === 0) virou trilho de bonde!
        if (wIdx !== 1) return;
        const wRing = g.coordinates && g.coordinates[0];
        if (!wRing || wRing.length < 3) return;
        const isCitadel = wIdx === 1;
        const wWidth = isCitadel ? 9 : 6.5;
        const wHeight = isCitadel ? 15.0 : 9.5;
        const tHeight = isCitadel ? 21.0 : 13.5;
        const tRadius = isCitadel ? 8.5 : 6.2;
        for (let wi = 0; wi < wRing.length; wi++) {
          const pA = wRing[wi];
          const pB = wRing[(wi + 1) % wRing.length];
          const prev = wRing[(wi - 1 + wRing.length) % wRing.length];
          const segMidX = (pA[0] + pB[0]) * 0.5;
          const segMidY = (pA[1] + pB[1]) * 0.5;
          if (Math.hypot(segMidX - cx, segMidY - cy) <= maxWallDist ||
              Math.hypot(pA[0] - cx, pA[1] - cy) <= maxWallDist) {
            nearbyWalls.push({ a: pA, b: pB, width: wWidth, height: wHeight });
          }
          if (Math.hypot(pA[0] - prev[0], pA[1] - prev[1]) > 28 &&
              Math.hypot(pA[0] - cx, pA[1] - cy) <= maxWallDist) {
            nearbyTowers.push({ x: pA[0], y: pA[1], radius: tRadius, height: tHeight });
          }
        }
      });
    }

    return {
      buildingId,
      buildingIndex: bGeo.index,
      ring,
      centroid: bGeo.centroid,
      areaSqm,
      mpu,
      targetFloors,
      edges,
      candidateCount: candidateEdges.length,
      frontChoiceIdx: frontChoiceIdx % candidateEdges.length,
      selectedFront,
      leftSideEdge,
      rightSideEdge,
      backEdge,
      leftAttached,
      rightAttached,
      typology,
      typologyLabel,
      cornerSide,
      cornerAngleDeg,
      facadeWidthMeters: selectedFront.lenMeters,
      depthMeters,
      neighbors,
      neighborDetails,
      nearbyWalls,
      nearbyTowers,
      districtId: dist ? dist.id : null,
      districtName: distData.displayName || (dist ? dist.rawName : (isRuralZone ? 'Östra Landsbygden (Zona Agrícola)' : 'Arredores de Emelle')),
      metrics,
      nearRiver,
      nearWater,
      isRuralZone,
      nearestStreetName,
      isComplexShape: ring.length >= 6
    };
  }

  /**
   * Renderiza a mini-planta de topo (2D) mostrando o prédio, os vizinhos e a seta da câmera.
   */
  function renderTopDownMiniPlan(canvas, analysis, roofColor) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Fundo de quadra / rua
    ctx.fillStyle = '#e7e2d5';
    ctx.fillRect(0, 0, W, H);

    // Calcula escala para mostrar o prédio + vizinhos (~55 unidades de raio)
    const span = Math.max(52, analysis.selectedFront.lenWorld * 2.6);
    const scale = Math.min(W, H) / (span * 1.45);
    const cx = analysis.centroid[0];
    const cy = analysis.centroid[1];

    // Rotaciona a mini-planta para que a câmera fique sempre EMBAIXO olhando para CIMA!
    const fn = analysis.selectedFront.normal;
    // Queremos que fn aponte para +Y na tela (para baixo, direção da câmera)
    const rot = Math.atan2(1, 0) - Math.atan2(fn[1], fn[0]);

    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(scale, scale);
    ctx.rotate(rot);
    ctx.translate(-cx, -cy);

    // Vizinhos
    ctx.fillStyle = '#c5beb0';
    ctx.strokeStyle = '#908879';
    ctx.lineWidth = 1 / scale;
    for (const nb of analysis.neighbors) {
      ctx.beginPath();
      nb.ring.forEach((p, idx) => idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Prédio alvo
    ctx.fillStyle = roofColor || '#eab308';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2 / scale;
    ctx.beginPath();
    analysis.ring.forEach((p, idx) => idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Linha destacada na fachada frontal selecionada
    const f = analysis.selectedFront;
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 3.5 / scale;
    ctx.beginPath();
    ctx.moveTo(f.a[0], f.a[1]);
    ctx.lineTo(f.b[0], f.b[1]);
    ctx.stroke();

    // Seta de visão da câmera
    const camPt = [f.mid[0] + fn[0] * 14, f.mid[1] + fn[1] * 14];
    const arrowTip = [f.mid[0] + fn[0] * 4, f.mid[1] + fn[1] * 4];
    ctx.strokeStyle = '#dc2626';
    ctx.fillStyle = '#dc2626';
    ctx.lineWidth = 2.2 / scale;
    ctx.beginPath();
    ctx.moveTo(camPt[0], camPt[1]);
    ctx.lineTo(arrowTip[0], arrowTip[1]);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(camPt[0], camPt[1], 3.2 / scale, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Cria a câmera 3D pinhole unificada usada tanto no Guia 3D (Massing) quanto na Fachada Vetorial SVG,
   * garantindo 100% de correspondência geométrica entre planta baixa, Guia 3D, Fachada SVG e WebGL 3D.
   */
  function createBuildingCamera(analysis, floorsCount, W, H, options = {}) {
    const floors = Math.max(1, floorsCount || analysis.targetFloors || 3);
    const mpu = analysis.mpu || 1.6;
    // Mesma proporção vertical (altura/andar) usada no Visualizador WebGL 3D para unidade 1:1!
    const floorHWorld = (3.2 / mpu) * 1.45;
    const targetH = floors * floorHWorld;

    const f = analysis.selectedFront;
    let dirX = f.normal[0];
    let dirY = f.normal[1];

    // Se for esquina, gira o ponto de vista ~25° na direção da lateral aberta para exibir AMBAS as fachadas!
    if (analysis.typology === 'corner' && analysis.cornerSide && analysis.cornerSide !== 'both') {
      const angShift = analysis.cornerSide === 'left' ? -0.42 : 0.42;
      const ca = Math.cos(angShift);
      const sa = Math.sin(angShift);
      const ndx = dirX * ca - dirY * sa;
      const ndy = dirX * sa + dirY * ca;
      dirX = ndx;
      dirY = ndy;
    } else if (analysis.typology === 'corner' && analysis.cornerSide === 'both') {
      const angShift = 0.34;
      const ca = Math.cos(angShift);
      const sa = Math.sin(angShift);
      const ndx = dirX * ca - dirY * sa;
      const ndy = dirX * sa + dirY * ca;
      dirX = ndx;
      dirY = ndy;
    } else if (analysis.isComplexShape) {
      // Leve ângulo de 14° em prédios complexos (em L / pátio) para revelar o volume real sem distorcer a frente
      const angShift = 0.24;
      const ca = Math.cos(angShift);
      const sa = Math.sin(angShift);
      const ndx = dirX * ca - dirY * sa;
      const ndy = dirX * sa + dirY * ca;
      dirX = ndx;
      dirY = ndy;
    }

    // Calcula extensão real do prédio projetada perpendicularmente à câmera para enquadramento perfeito
    const rxBase = -dirY;
    const ryBase = dirX;
    let minSpanX = Infinity, maxSpanX = -Infinity;
    let minDepth = Infinity, maxDepth = -Infinity;
    for (const p of analysis.ring) {
      const sx = (p[0] - f.mid[0]) * rxBase + (p[1] - f.mid[1]) * ryBase;
      const dp = (p[0] - f.mid[0]) * (-dirX) + (p[1] - f.mid[1]) * (-dirY);
      if (sx < minSpanX) minSpanX = sx;
      if (sx > maxSpanX) maxSpanX = sx;
      if (dp < minDepth) minDepth = dp;
      if (dp > maxDepth) maxDepth = dp;
    }
    const realSpanW = Math.max(10, maxSpanX - minSpanX);
    const centerShiftX = (minSpanX + maxSpanX) * 0.5;
    const centerDepth = Math.min(Math.max(0, (minDepth + maxDepth) * 0.38), realSpanW * 0.45);

    const lookX = f.mid[0] + rxBase * centerShiftX * 0.65 - dirX * centerDepth;
    const lookY = f.mid[1] + ryBase * centerShiftX * 0.65 - dirY * centerDepth;
    const lookZ = targetH * 0.48;

    const aspect = W / Math.max(1, H);
    const focal = (options.focalScale || 0.92) * W;
    // Distância calculada para caber tanto a largura quanto a altura inteira (incluindo telhado!) com respiro lateral
    const distForW = (realSpanW * 0.72) * (focal / (W * 0.42));
    const distForH = ((targetH * 1.28) * 0.58) * (focal / (H * 0.44));
    const camDist = Math.max(18, distForW, distForH, f.lenWorld * 1.35) + Math.max(0, -minDepth);

    const camX = lookX + dirX * camDist;
    const camY = lookY + dirY * camDist;
    const camZ = Math.max(2.2 / mpu, Math.min(targetH * 0.34, 14 / mpu));

    let fwdX = lookX - camX;
    let fwdY = lookY - camY;
    let fwdZ = lookZ - camZ;
    const fwdLen = Math.hypot(fwdX, fwdY, fwdZ) || 1;
    fwdX /= fwdLen; fwdY /= fwdLen; fwdZ /= fwdLen;

    let rX = -fwdY;
    let rY = fwdX;
    const rLen = Math.hypot(rX, rY) || 1;
    rX /= rLen; rY /= rLen;

    const uX = -rY * fwdZ;
    const uY = rX * fwdZ;
    const uZ = -(rX * fwdY - rY * fwdX);

    const centerY = H * (options.centerYRatio || 0.65);

    // Linha do horizonte exata (onde um raio horizontal z=0 no infinito projeta)
    const horizYCam = (fwdX * uX + fwdY * uY);
    const horizZCam = Math.max(0.1, fwdX * fwdX + fwdY * fwdY);
    const horizonY = Math.max(H * 0.54, Math.min(H * 0.86, centerY - (horizYCam / horizZCam) * focal));

    function project(wx, wy, wz, minZ = 1.2) {
      const vx = wx - camX;
      const vy = wy - camY;
      const vz = wz - camZ;
      const zCam = vx * fwdX + vy * fwdY + vz * fwdZ;
      if (zCam <= minZ) return null;
      const xCam = vx * rX + vy * rY;
      const yCam = vx * uX + vy * uY + vz * uZ;
      return {
        x: W / 2 + (xCam / zCam) * focal,
        y: centerY - (yCam / zCam) * focal,
        z: zCam
      };
    }

    return {
      floors,
      mpu,
      floorHWorld,
      targetH,
      dirX,
      dirY,
      camX,
      camY,
      camZ,
      lookX,
      lookY,
      lookZ,
      fwdX,
      fwdY,
      fwdZ,
      rX,
      rY,
      uX,
      uY,
      uZ,
      focal,
      camDist,
      centerY,
      horizonY,
      aspect,
      project
    };
  }

  /**
   * Renderiza um guia arquitetônico 3D em perspectiva ao nível da rua (massing render)
   * usando a geometria REAL do prédio selecionado, vizinhos com alturas reais e muralhas próximas!
   * Sem texto nem marcas na imagem para não vazar para a foto final do Nano Banana.
   */
  function renderMassingGuide(canvas, analysis, options = {}) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const floors = options.floorsCount || analysis.targetFloors || 3;
    const roofColor = options.roofColor || '#d97706';

    const cam = createBuildingCamera(analysis, floors, W, H, options);
    const { floorHWorld, targetH, camX, camY, dirX, dirY, camDist, mpu, project } = cam;
    const f = analysis.selectedFront;

    // 1. Céu neutro claro + chão de rua alinhado ao horizonte 3D real
    const skyGrad = ctx.createLinearGradient(0, 0, 0, cam.horizonY);
    skyGrad.addColorStop(0, '#dbeafe');
    skyGrad.addColorStop(1, '#f1f5f9');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, cam.horizonY, W, H - cam.horizonY);

    // 2. Coleta faces 3D (paredes + telhados) do prédio alvo, vizinhos reais e muralhas próximas
    const faces = [];

    function pushBuildingMesh(ringPts, height, isTarget, seed, bFloors) {
      const cw = normalizeRingCW(ringPts);
      const n = cw.length;
      if (n < 3) return;
      const minZ = isTarget ? 1.0 : Math.max(3.5, camDist * 0.25);

      let rcx = 0, rcy = 0;
      for (const p of cw) { rcx += p[0]; rcy += p[1]; }
      rcx /= n; rcy /= n;
      const roofPeakZ = height + Math.min(2.4 / mpu, Math.max(1.1 / mpu, height * 0.24));
      const ridgePts = cw.map(p => [p[0] + (rcx - p[0]) * 0.28, p[1] + (rcy - p[1]) * 0.28]);

      for (let i = 0; i < n; i++) {
        const a = cw[i];
        const b = cw[(i + 1) % n];
        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const elen = Math.hypot(ex, ey) || 1;
        const enx = ey / elen;
        const eny = -ex / elen;

        const midX = (a[0] + b[0]) / 2;
        const midY = (a[1] + b[1]) / 2;
        const toCamX = camX - midX;
        const toCamY = camY - midY;
        if (enx * toCamX + eny * toCamY < -0.15) continue;

        const lightDot = enx * 0.62 + eny * 0.78;
        const shade = 0.78 + 0.22 * ((lightDot + 1) * 0.5);

        const p0 = project(a[0], a[1], 0, minZ);
        const p1 = project(b[0], b[1], 0, minZ);
        const p2 = project(b[0], b[1], height, minZ);
        const p3 = project(a[0], a[1], height, minZ);
        if (!p0 || !p1 || !p2 || !p3) continue;

        const avgZ = (p0.z + p1.z + p2.z + p3.z) / 4;

        const floorLines = [];
        if (isTarget && bFloors > 1) {
          for (let fl = 1; fl < bFloors; fl++) {
            const fz = fl * floorHWorld;
            const fa = project(a[0], a[1], fz, minZ);
            const fb = project(b[0], b[1], fz, minZ);
            if (fa && fb) floorLines.push([fa, fb]);
          }
        }

        faces.push({
          pts: [p0, p1, p2, p3],
          z: avgZ,
          isTarget,
          kind: 'wall',
          shade,
          floorLines,
          seed
        });
      }

      const topPoly = [];
      let topZSum = 0;
      let allTopOk = true;
      for (let i = 0; i < n; i++) {
        const tp = project(ridgePts[i][0], ridgePts[i][1], roofPeakZ, minZ);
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
        const p2 = project(rb[0], rb[1], roofPeakZ, minZ);
        const p3 = project(ra[0], ra[1], roofPeakZ, minZ);
        if (!p0 || !p1 || !p2 || !p3) continue;
        const avgZ = (p0.z + p1.z + p2.z + p3.z) * 0.25 - 0.1;
        faces.push({
          pts: [p0, p1, p2, p3],
          z: avgZ,
          isTarget,
          kind: 'roof',
          shade: 0.85,
          seed
        });
      }
      if (allTopOk && topPoly.length >= 3) {
        faces.push({
          pts: topPoly,
          z: (topZSum / topPoly.length) - 0.16,
          isTarget,
          kind: 'roof',
          shade: 0.92,
          seed
        });
      }
    }

    // Prédios vizinhos reais com suas ALTURAS REAIS em andares (descarta apenas o que bloquearia a lente à frente!)
    const nbList = analysis.neighborDetails && analysis.neighborDetails.length
      ? analysis.neighborDetails
      : analysis.neighbors.map(nb => ({ geo: nb, floors: Math.max(1, Math.min(5, floors + ((nb.index % 3) - 1))) }));

    for (const item of nbList) {
      const nb = item.geo;
      const nbFrontOffset = (nb.centroid[0] - f.mid[0]) * dirX + (nb.centroid[1] - f.mid[1]) * dirY;
      if (nbFrontOffset > 4.0) continue;
      pushBuildingMesh(nb.ring, item.floors * floorHWorld, false, nb.index, item.floors);
    }

    // Muralhas históricas e torres de vigia próximas (ex: Palácio Real)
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
        faces.push({
          pts: [p0, p1, p2, p3],
          z: (p0.z + p1.z + p2.z + p3.z) / 4,
          isTarget: false,
          kind: 'stone_wall',
          shade: 0.76,
          seed: 0
        });
      }
    }
    if (analysis.nearbyTowers && analysis.nearbyTowers.length) {
      for (const tw of analysis.nearbyTowers) {
        const tOff = (tw.x - f.mid[0]) * dirX + (tw.y - f.mid[1]) * dirY;
        if (tOff > 2.5) continue;
        const towH = tw.height || (13.8 / mpu);
        const baseP = project(tw.x, tw.y, 0, 3);
        const topP = project(tw.x, tw.y, towH, 3);
        const tipP = project(tw.x, tw.y, towH + 4.8 / mpu, 3);
        if (!baseP || !topP || !tipP) continue;
        const rPx = Math.max(3, ((tw.radius || 7) * 0.8 / baseP.z) * cam.focal);
        faces.push({
          pts: [
            { x: topP.x - rPx, y: topP.y },
            { x: topP.x + rPx, y: topP.y },
            { x: baseP.x + rPx, y: baseP.y },
            { x: baseP.x - rPx, y: baseP.y }
          ],
          z: baseP.z,
          isTarget: false,
          kind: 'stone_wall',
          shade: 0.8,
          seed: 0
        });
        faces.push({
          pts: [
            { x: topP.x - rPx * 1.15, y: topP.y },
            { x: tipP.x, y: tipP.y },
            { x: topP.x + rPx * 1.15, y: topP.y }
          ],
          z: baseP.z - 0.1,
          isTarget: false,
          kind: 'tower_roof',
          shade: 0.8,
          seed: 0
        });
      }
    }

    // Adiciona o prédio alvo
    pushBuildingMesh(analysis.ring, targetH, true, analysis.buildingIndex, floors);

    faces.sort((a, b) => b.z - a.z);

    const targetRgb = EmelleGeo.hexToRgb(roofColor);

    for (const face of faces) {
      ctx.beginPath();
      face.pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
      ctx.closePath();

      if (face.isTarget) {
        if (face.kind === 'roof') {
          ctx.fillStyle = `rgb(${Math.round(targetRgb[0] * 0.72)}, ${Math.round(targetRgb[1] * 0.72)}, ${Math.round(targetRgb[2] * 0.72)})`;
        } else {
          const r = Math.min(255, Math.round((238 * 0.72 + targetRgb[0] * 0.28) * face.shade));
          const g = Math.min(255, Math.round((226 * 0.72 + targetRgb[1] * 0.28) * face.shade));
          const b = Math.min(255, Math.round((204 * 0.72 + targetRgb[2] * 0.28) * face.shade));
          ctx.fillStyle = `rgb(${r},${g},${b})`;
        }
        ctx.fill();
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2;
        ctx.stroke();

        if (face.floorLines && face.floorLines.length) {
          ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
          ctx.lineWidth = 1.2;
          for (const [fa, fb] of face.floorLines) {
            ctx.beginPath();
            ctx.moveTo(fa.x, fa.y);
            ctx.lineTo(fb.x, fb.y);
            ctx.stroke();
          }
        }
      } else if (face.kind === 'stone_wall') {
        ctx.fillStyle = '#9e978b';
        ctx.fill();
        ctx.strokeStyle = '#57534e';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (face.kind === 'tower_roof') {
        ctx.fillStyle = '#475961';
        ctx.fill();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      } else {
        const base = face.kind === 'roof' ? 148 : Math.round(188 * face.shade);
        ctx.fillStyle = `rgb(${base},${base + 2},${base + 6})`;
        ctx.fill();
        ctx.strokeStyle = 'rgba(71, 85, 105, 0.48)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }
  }

  /**
   * Escolhe uma referência arquitetônica coerente com Emelle 2026 (inspirada em Estocolmo, Gotemburgo e Malmö)
   * com oscilação orgânica determinística baseada no índice do prédio + métricas do distrito.
   */
  function pickAutoArchDescription(analysis, kindId) {
    if (analysis.isRuralZone) {
      if (kindId === 'industry' || kindId === 'warehouse') {
        return 'contemporary 2026 Swedish countryside agro-industrial facility or farm barn inspired by Skåne and Västra Götaland: Falu red painted timber siding or modern corrugated metal and brick, wide tractor/loading doors, gravel farmyard, surrounded by open Nordic agricultural fields';
      }
      return 'authentic 2026 Swedish countryside farmhouse inspired by Skåne and Gothenburg rural outskirts: traditional Falu red (Faluröd) painted vertical timber siding with crisp white window trims, pitched tile or metal roof, modern solar panels or heat pump, gravel lane, birch trees and open agricultural fields around it';
    }
    const w = analysis.metrics.wealth ?? 50;
    const cr = analysis.metrics.crime ?? 40;
    const roll = (analysis.buildingIndex * 37 + 13) % 100;

    if (kindId === 'warehouse' || analysis.nearWater) {
      if (roll < 55) {
        return 'contemporary 2026 Nordic harbourfront architecture inspired by Gothenburg and Malmö docks: renovated historic red/dark brick masonry mixed with modern steel-and-glass ground-floor openings, timber cladding accents, and clean Scandinavian signage';
      }
      return 'modernized 2026 Swedish maritime commercial building inspired by Stockholm waterfront: crisp painted plaster and brick, large contemporary windows, weathered copper/zinc roof, modern streetlamp and paved quay';
    }

    if (w >= 72) {
      if (roll < 55) {
        return 'upscale 2026 Swedish historic urban architecture inspired by Stockholm (Gamla Stan / Östermalm): well-maintained warm ochre, terracotta, or cream stucco facade, tall symmetrically spaced windows, stone trim, dark slate or verdigris copper mansard roof, tasteful modern 2026 shopfront/entrance';
      } else if (roll < 80) {
        return 'prestigious 2026 Nordic Classicism / Jugendstil building inspired by central Gothenburg and Malmö: sculpted limestone base, refined pastel plaster upper stories, wrought-iron balconies, contemporary clean Scandinavian street details';
      }
      return 'refined 2026 contemporary Scandinavian architectural infill: sleek brick, natural Nordic timber slats, generous triple-glazed windows, minimalist zinc roofline harmonizing with historic neighbors';
    }

    if (w <= 30 || cr >= 70) {
      if (roll < 60) {
        return 'gritty contemporary 2026 working-class Nordic urban building: aging weathered stucco or dark painted timber siding, mismatched modern replacement windows, faded metal shutters, worn asphalt/cobblestone sidewalk, subtle contemporary urban wear and muted street signage';
      }
      return 'modest 2026 post-industrial brick building inspired by older Malmö outskirts: darkened brick walls, utilitarian metal doors, modern utility pipes and rain gutters, lived-in realistic everyday atmosphere';
    }

    // Bairros intermediários — mistura orgânica entre Estocolmo, Gotemburgo, Malmö e oscilações europeias
    if (roll < 35) {
      return 'classic Gothenburg-style Landshövdingehus adapted for 2026: solid stone or brick ground floor with painted wooden upper stories (muted sage, dusty blue, warm yellow, or Falu red), crisp white window frames, modern cozy street-level entrance';
    } else if (roll < 65) {
      return 'historic-meets-modern 2026 Malmö / southern Swedish urban building: textured red or buff Baltic brick facade, stepped or pitched dark tile roof, contemporary Scandinavian glass shopfront or clean residential doorway, parked bicycles outside';
    } else if (roll < 85) {
      return 'Stockholm neighborhood 2026 residential/mixed-use building: muted warm plaster facade, slate/metal roof, contemporary Nordic street fixtures, clean paved sidewalk';
    }
    return 'eclectic 2026 Northern European continental building (subtle non-Swedish architectural variation): early-20th-century European masonry or mid-century modernist facade updated with contemporary 2026 windows and signage';
  }

  function getStyleDescription(archStyleId, analysis, kindId) {
    switch (archStyleId) {
      case 'stockholm_historic':
        return 'historic 2026 Stockholm architecture (Gamla Stan / Östermalm style): warm ochre, mustard, or terracotta plaster facade, tall multi-pane windows, stone trim, pitched metal/copper roof, seamlessly updated for modern 2026 daily life';
      case 'gothenburg_wood':
        return 'classic 2026 Gothenburg Landshövdingehus architecture: stone/brick ground floor with painted timber upper floors (Falu red, muted blue, sage, or warm ochre), white window trims, cozy modern Scandinavian ground-floor details';
      case 'malmo_brick':
        return '2026 Malmö Baltic brick architecture: rich red or dark brick masonry, crisp mortar lines, contemporary black-framed windows and modern Nordic ground-floor storefront/entrance';
      case 'nordic_modern':
        return 'contemporary 2026 Scandinavian architecture (inspired by modern Stockholm/Malmö developments): clean minimalist proportions, light timber, architectural brick, glass and dark zinc cladding';
      case 'eclectic_european':
        return 'eclectic 2026 European architectural variation (non-Swedish influence): Art Nouveau or continental neoclassical stone/plaster detailing updated with contemporary 2026 street-level fixtures';
      case 'weathered_urban':
        return 'gritty weathered 2026 urban building: peeling aged plaster, worn brick, utilitarian doors, lived-in lower-income Nordic neighborhood atmosphere with realistic modern urban wear';
      case 'auto':
      default:
        return pickAutoArchDescription(analysis, kindId);
    }
  }

  /**
   * Monta o prompt completo ligando a geometria exata da planta baixa + contexto de Emelle (2026).
   */
  function buildFacadePrompt(analysis, formValues) {
    const floorsCount = parseFloorsCount(formValues.floors, analysis.areaSqm, analysis.metrics.wealth);
    const renderMode = formValues.renderStyle || 'photorealistic';
    const archDesc = getStyleDescription(formValues.archStyle || 'auto', analysis, formValues.kind);

    const styleHeader = renderMode === 'illustrated'
      ? 'Clean, refined architectural street-level illustration (crisp ink linework with soft Scandinavian architectural watercolor/gouache tones, clean editorial look, no labels or text overlays)'
      : 'Photorealistic street-level architectural photograph shot on a 35mm lens in natural soft Nordic overcast daylight, crisp realistic textures, candid contemporary 2026 European city atmosphere';

    // Instruções geométricas rígidas ancoradas na imagem-guia 3D
    let geometryClause = `STRICT GEOMETRIC FIDELITY TO THE ATTACHED 3D MASSING GUIDE: `;
    geometryClause += `Transform the highlighted colored central building volume in the reference 3D guide into a real finished building, preserving its exact silhouette, facade width (approximately ${analysis.facadeWidthMeters} meters wide, ~${analysis.depthMeters} meters deep), ${floorsCount} floor(s) height, roofline angle, and camera perspective. `;

    if (analysis.typology === 'corner') {
      geometryClause += `This is a CORNER BUILDING (${analysis.cornerAngleDeg || 90}-degree corner, open on the ${analysis.cornerSide === 'left' ? 'left' : (analysis.cornerSide === 'right' ? 'right' : 'both sides')}): clearly show BOTH street-facing facades turning the corner just like the 3D guide. `;
    } else if (analysis.typology === 'infill') {
      geometryClause += `This is a MID-BLOCK ATTACHED BUILDING: tightly flanked on both left and right by neighboring buildings matching the neutral gray neighbor blocks shown in the 3D guide. `;
    } else {
      geometryClause += `This is a DETACHED / FREESTANDING BUILDING with visible space around its sides matching the 3D guide. `;
    }

    if (analysis.leftAttached && !analysis.rightAttached) {
      geometryClause += `Keep an attached neighboring building flush on the left side and open street space on the right. `;
    } else if (!analysis.leftAttached && analysis.rightAttached) {
      geometryClause += `Keep an attached neighboring building flush on the right side and open street space on the left. `;
    }

    geometryClause += `Also render the adjacent gray blocks from the 3D guide as realistic neighboring buildings in the same neighborhood so the streetscape feels authentic and grounded.`;

    // Tipo de estabelecimento em 2026
    const kindDescMap = {
      shop: 'active 2026 ground-floor retail shop, café, or boutique with contemporary glass display windows and understated Scandinavian signage',
      services: 'contemporary 2026 professional services building (office, clinic, salon, agency, or studio) with clean modern entrance, directory plaque, and tidy Nordic facade',
      residence: 'residential townhouse or apartment building with tidy Nordic entryway, modern intercom/mailbox details, warm interior curtains and plants in windows',
      mixed: 'classic 2026 Nordic mixed-use urban building with active street-level shops, cafés, or offices on the ground floor and residential apartments with warm curtains, potted plants, and subtle balconies on the upper stories',
      industry: 'contemporary 2026 light industrial facility, factory, or urban manufacturing hall with robust brick/steel/concrete facade, wide industrial windows, and modern loading doors',
      warehouse: 'converted or working 2026 urban warehouse or workshop with wide service doors, loading bay, or industrial studio windows',
      civic: 'civic public building, municipal office, school, or administrative landmark with dignified Scandinavian architectural presence',
      cultural: '2026 cultural venue (museum, art gallery, theater, library, or cultural center) with expressive Nordic facade, clean architectural lighting, and welcoming public entrance',
      religious: 'historic or contemporary Nordic religious building (Nordic church, chapel, parish house, or sanctuary) with characteristic steep pitched roof, tall arched or geometric windows, brick or stone masonry',
      for_sale: 'well-proportioned property currently vacant or available for lease/sale, clean quiet facade ready for new tenants'
    };
    const functionDesc = kindDescMap[formValues.kind] || 'mixed-use urban building';

    // Contexto ambiental real do mapa
    const envNotes = [];
    if (analysis.nearWater) envNotes.push('subtle hint of Nordic coastal harbour air / nearby waterfront atmosphere');
    if (analysis.nearRiver) envNotes.push('riverside urban neighborhood character');
    if (analysis.districtName) envNotes.push(`located in the "${analysis.districtName}" district of the fictional contemporary Nordic city of Emelle`);

    const statusNotes = [];
    if (formValues.status === 'Em Ruínas' || formValues.status === 'Abandonado') {
      statusNotes.push('visibly vacant, weathered, boarded or dusty windows, neglected maintenance');
    } else if (formValues.status === 'À Venda' || formValues.status === 'Alugável') {
      statusNotes.push('vacant ground floor ready for new tenants');
    }

    const userContext = [];
    if (formValues.name) userContext.push(`Building name/identity: "${formValues.name}" (do NOT write garbled text; only include very subtle, realistic or minimal Scandinavian signage if appropriate).`);
    if (formValues.description) userContext.push(`Lore/visual context: ${formValues.description}`);
    if (formValues.extraPrompt) userContext.push(`Additional art direction: ${formValues.extraPrompt}`);

    return [
      `${styleHeader}.`,
      `TIME PERIOD: Strictly contemporary present-day year 2026 (modern European urban street details: paved sidewalks or historic cobblestones with modern curbs, bicycles, modern streetlights, modern glazing, NO medieval costumes, NO horses, NO fantasy clichés).`,
      geometryClause,
      `ARCHITECTURAL STYLE: ${archDesc}. Roof/accent color harmony subtly echoing ${formValues.color || 'natural Nordic tones'}.`,
      `BUILDING USE: ${functionDesc}. ${statusNotes.join('. ')}`,
      `SETTING: ${envNotes.join(', ')}.`,
      userContext.join(' '),
      `Do NOT include any UI overlays, arrows, diagrams, floating text, or watermarks.`
    ].filter(Boolean).join('\n\n');
  }

  return {
    ARCH_STYLES,
    MODEL_PRESETS,
    normalizeRingCW,
    parseFloorsCount,
    analyzeBuildingGeometry,
    createBuildingCamera,
    renderTopDownMiniPlan,
    renderMassingGuide,
    buildFacadePrompt
  };
})();
