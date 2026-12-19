/**
 * renderer.js — Motor de renderização vetorial Canvas 2D HiDPI de alta performance para o mapa de Emelle.
 * Pré-compila Path2D para os 4.767 prédios, campos, água, rio, muralhas, cais e 13 distritos.
 */
window.EmelleRenderer = class EmelleRenderer {
  constructor(canvas, mapData) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.mapData = mapData;
    this.theme = 'parchment'; // 'parchment' | 'maps' | 'night'
    this._buildingCacheVersion = 0;
    this._builtCacheSig = '';
    this._heightCache = Object.create(null);

    this.themes = {
      parchment: {
        bg: '#a8c6c9',
        earth: '#efe5cc',
        earthStroke: '#c5b492',
        water: '#8eb6bc',
        waterCoast: '#6b949c',
        waterRipple: 'rgba(255, 255, 255, 0.22)',
        river: '#87b1b8',
        riverBank: '#6c9197',
        fieldFill: '#e1d7b3',
        fieldStroke: '#c7bb93',
        roadCasing: '#b9a684',
        roadFill: '#faf4e6',
        buildingShadow: 'rgba(65, 48, 28, 0.22)',
        buildingFill: '#c98863',
        buildingStroke: '#7a4d34',
        wallStroke: '#4c433a',
        wallCore: '#7a6e61',
        towerFill: '#5a5046',
        towerStroke: '#2d2620',
        plankStroke: '#7c5332',
        districtBorder: 'rgba(92, 61, 35, 0.58)',
        districtHoverFill: 'rgba(180, 118, 45, 0.14)',
        districtLabel: '#3b2615',
        districtLabelHalo: 'rgba(248, 241, 224, 0.88)',
        streetLabel: '#2c1e12',
        streetLabelHalo: 'rgba(250, 244, 230, 0.92)',
        customRoadCasing: 'rgba(130, 96, 56, 0.65)',
        customRoadFill: '#fff8ea',
        pinLabel: '#23180f',
        pinLabelHalo: 'rgba(255, 250, 240, 0.92)'
      },
      maps: {
        bg: '#aad3df',
        earth: '#f3f2ed',
        earthStroke: '#d3d1c9',
        water: '#9cc8f0',
        waterCoast: '#78aee0',
        waterRipple: 'rgba(255, 255, 255, 0.28)',
        river: '#9cc8f0',
        riverBank: '#7ab0e0',
        fieldFill: '#dcedc8',
        fieldStroke: '#c2dca5',
        roadCasing: '#d6cfc2',
        roadFill: '#ffffff',
        buildingShadow: 'rgba(15, 23, 42, 0.12)',
        buildingFill: '#dadce0',
        buildingStroke: '#b9bec7',
        wallStroke: '#475569',
        wallCore: '#64748b',
        towerFill: '#334155',
        towerStroke: '#1e293b',
        plankStroke: '#a17c56',
        districtBorder: 'rgba(37, 99, 235, 0.52)',
        districtHoverFill: 'rgba(59, 130, 246, 0.10)',
        districtLabel: '#1e293b',
        districtLabelHalo: 'rgba(255, 255, 255, 0.92)',
        streetLabel: '#334155',
        streetLabelHalo: 'rgba(255, 255, 255, 0.94)',
        customRoadCasing: '#cbd5e1',
        customRoadFill: '#ffffff',
        pinLabel: '#0f172a',
        pinLabelHalo: 'rgba(255, 255, 255, 0.94)'
      },
      night: {
        bg: '#0c192c',
        earth: '#162032',
        earthStroke: '#24344f',
        water: '#0c1c34',
        waterCoast: '#1e3a5f',
        waterRipple: 'rgba(148, 197, 255, 0.08)',
        river: '#0f2744',
        riverBank: '#1e3f66',
        fieldFill: '#182b2e',
        fieldStroke: '#213a3d',
        roadCasing: '#0f172a',
        roadFill: '#334155',
        buildingShadow: 'rgba(0, 0, 0, 0.45)',
        buildingFill: '#273549',
        buildingStroke: '#3b4e68',
        wallStroke: '#94a3b8',
        wallCore: '#cbd5e1',
        towerFill: '#64748b',
        towerStroke: '#e2e8f0',
        plankStroke: '#785a3a',
        districtBorder: 'rgba(148, 163, 184, 0.48)',
        districtHoverFill: 'rgba(56, 189, 248, 0.12)',
        districtLabel: '#e2e8f0',
        districtLabelHalo: 'rgba(15, 23, 42, 0.92)',
        streetLabel: '#cbd5e1',
        streetLabelHalo: 'rgba(15, 23, 42, 0.94)',
        customRoadCasing: '#0f172a',
        customRoadFill: '#475569',
        pinLabel: '#f8fafc',
        pinLabelHalo: 'rgba(15, 23, 42, 0.92)'
      }
    };

    this._compileGeometry();
  }

  _compileGeometry() {
    const byId = {};
    for (const f of this.mapData.features) {
      byId[f.id] = f;
    }

    this.values = byId.values || { roadWidth: 8, towerRadius: 7.6, wallThickness: 7.6, riverWidth: 61.4 };

    // Earth polygon
    this.earthPath = new Path2D();
    if (byId.earth && byId.earth.coordinates) {
      this._addRing(this.earthPath, byId.earth.coordinates[0], true);
    }

    // Water MultiPolygon
    this.waterPath = new Path2D();
    if (byId.water && byId.water.coordinates) {
      for (const poly of byId.water.coordinates) {
        for (const ring of poly) {
          this._addRing(this.waterPath, ring, true);
        }
      }
    }

    // Fields MultiPolygon
    this.fieldsPath = new Path2D();
    if (byId.fields && byId.fields.coordinates) {
      for (const poly of byId.fields.coordinates) {
        for (const ring of poly) {
          this._addRing(this.fieldsPath, ring, true);
        }
      }
    }

    // Rivers
    this.riverPaths = [];
    if (byId.rivers && byId.rivers.geometries) {
      for (const g of byId.rivers.geometries) {
        const p = new Path2D();
        this._addRing(p, g.coordinates, false);
        this.riverPaths.push({ path: p, width: g.width || this.values.riverWidth, points: g.coordinates });
      }
    }

    // Planks (píeres de madeira — projetados limpos para fora da orla alargada Kajpromenaden!)
    this.planksPath = new Path2D();
    this.plankWidth = 4.8;
    const rawPlanks = (byId.planks && byId.planks.geometries) ? byId.planks.geometries : [];

    // Räls System — Corredor Ferroviário Troncal (ex-Road[1]) + Nova Emelle Station + Estação Central Riksplan!
    this.ralsGeo = EmelleGeo.buildRalsSystemGeometry(this.mapData);
    this.ralsMainPath = new Path2D();
    this.ralsYardTracksPath = new Path2D();
    this.ralsYardGroundPath = new Path2D();
    this.ralsForecourtPath = new Path2D();
    this.ralsPlatformsPath = new Path2D();
    this.ralsTerminalPath = new Path2D();
    this.ralsCanopyPath = new Path2D();
    this.ralsDepotPath = new Path2D();
    this.ralsRiksplanPlazaPath = new Path2D();
    this.ralsRiksplanBldPath = new Path2D();
    this.ralsRiksplanCanopyPath = new Path2D();
    if (this.ralsGeo) {
      const rg = this.ralsGeo;
      this._addRing(this.ralsMainPath, rg.mainTrack, false);
      const es = rg.emelleStation;
      this._addRing(this.ralsYardGroundPath, es.yardGroundPoly, true);
      this._addRing(this.ralsForecourtPath, es.forecourtPoly, true);
      for (const pl of es.platforms) this._addRing(this.ralsPlatformsPath, pl.poly, true);
      for (const tr of es.yardTracks) this._addRing(this.ralsYardTracksPath, tr, false);
      for (const tr of es.depotTracks) this._addRing(this.ralsYardTracksPath, tr, false);
      this._addRing(this.ralsTerminalPath, es.terminalPoly, true);
      this._addRing(this.ralsCanopyPath, es.roofCanopyPoly, true);
      this._addRing(this.ralsDepotPath, es.depotPoly, true);

      const rk = rg.riksplan;
      this._addRing(this.ralsRiksplanPlazaPath, rk.plazaPoly, true);
      this._addRing(this.ralsPlatformsPath, rk.southPlatformPoly, true);
      this._addRing(this.ralsPlatformsPath, rk.northPlatformPoly, true);
      this._addRing(this.ralsRiksplanBldPath, rk.buildingPoly, true);
      this._addRing(this.ralsRiksplanCanopyPath, rk.canopyPoly, true);
    }

    // Toliv Nationalarena (Grande Estádio Escandinavo atrás de #21465 + Amplo Estacionamento)
    this.stadiumGeo = EmelleGeo.buildStadiumGeometry();
    this.stadiumEsplanadePath = new Path2D();
    this.stadiumParkingPath = new Path2D();
    this.stadiumRoadPath = new Path2D();
    this.stadiumPitchPath = new Path2D();
    this.stadiumRoofRingPath = new Path2D();
    if (this.stadiumGeo) {
      const sg = this.stadiumGeo;
      this._addRing(this.stadiumEsplanadePath, sg.esplanadePoly, true);
      this._addRing(this.stadiumParkingPath, sg.parkingPoly, true);
      this._addRing(this.stadiumParkingPath, sg.busParkingPoly, true);
      this._addRing(this.stadiumRoadPath, sg.accessRoadLine, false);
      this._addRing(this.stadiumPitchPath, sg.pitchPoly, true);
      this._addRing(this.stadiumRoofRingPath, sg.outerBowlPoly, true);
      this._addRing(this.stadiumRoofRingPath, sg.roofInnerHolePoly, true);
    }

    // Emelle Internationella Flygplats (EME) — Aeroporto Internacional no lado oeste de Västermalm
    this.airportGeo = EmelleGeo.buildAirportGeometry();
    this.airportFieldPath = new Path2D();
    this.airportRunwayPath = new Path2D();
    this.airportTaxiPath = new Path2D();
    this.airportApronPath = new Path2D();
    this.airportParkingPath = new Path2D();
    this.airportRoadsPath = new Path2D();
    if (this.airportGeo) {
      const ag = this.airportGeo;
      this._addRing(this.airportFieldPath, ag.airfieldPoly, true);
      this._addRing(this.airportRunwayPath, ag.runwayPoly, true);
      this._addRing(this.airportTaxiPath, ag.taxiwayMainPoly, true);
      for (const tc of ag.taxiConnectors) this._addRing(this.airportTaxiPath, tc, true);
      this._addRing(this.airportApronPath, ag.mainApronPoly, true);
      this._addRing(this.airportApronPath, ag.hangarApronPoly, true);
      this._addRing(this.airportApronPath, ag.cargoApronPoly, true);
      this._addRing(this.airportParkingPath, ag.openParkingPoly, true);
      this._addRing(this.airportParkingPath, ag.cargoTruckYardPoly, true);
      this._addRing(this.airportParkingPath, ag.fuelFarmPoly, true);
      this._addRing(this.airportRoadsPath, ag.accessSouthRoad, false);
      this._addRing(this.airportRoadsPath, ag.accessCargoNorthRoad, false);
      this._addRing(this.airportRoadsPath, ag.perimeterRoadLine, false);
    }

    // 5 Complexos Industriais Periféricos (100 fábricas & centros logísticos suecos: #24488 .. #24587)
    this.industrialParksGeo = EmelleGeo.buildIndustrialParksGeometry();
    this.indPadsPath = new Path2D();
    this.indRoadsPath = new Path2D();
    this.indRailSpursPath = new Path2D();
    this.indYardsPath = new Path2D();
    if (this.industrialParksGeo && this.industrialParksGeo.parks) {
      for (const pk of this.industrialParksGeo.parks) {
        this._addRing(this.indPadsPath, pk.padPoly, true);
        for (const r of pk.internalRoads) this._addRing(this.indRoadsPath, r, false);
        for (const r of pk.accessRoads) this._addRing(this.indRoadsPath, r, false);
        for (const sp of pk.railSpurs) this._addRing(this.indRailSpursPath, sp, false);
        for (const yd of pk.containerYards) this._addRing(this.indYardsPath, yd.poly, true);
      }
    }

    // Complexo Portuário Internacional de Emelle (Emelle Internationella Hamn) + Ferrovia Hamnbanan
    this.deepPortGeo = EmelleGeo.buildDeepPortGeometry();
    this.portQuaysPath = new Path2D();
    this.portYardsPath = new Path2D();
    this.portParkingPath = new Path2D();
    this.portRoadsPath = new Path2D();
    this.portRailPath = new Path2D();
    if (this.deepPortGeo) {
      const dp = this.deepPortGeo;
      this._addRing(this.portQuaysPath, dp.mainQuayPoly, true);
      this._addRing(this.portQuaysPath, dp.pierContainerPoly, true);
      this._addRing(this.portQuaysPath, dp.pierBulkPoly, true);
      this._addRing(this.portQuaysPath, dp.pierEnergyPoly, true);
      this._addRing(this.portYardsPath, dp.containerYardPoly, true);
      this._addRing(this.portYardsPath, dp.grainSiloPadPoly, true);
      this._addRing(this.portYardsPath, dp.tankFarmBundPoly, true);
      this._addRing(this.portYardsPath, dp.railYardPadPoly, true);
      this._addRing(this.portParkingPath, dp.truckParkingPoly, true);
      this._addRing(this.portParkingPath, dp.carParkingPoly, true);
      for (const r of dp.portRoads) this._addRing(this.portRoadsPath, r, false);
      this._addRing(this.portRailPath, dp.hamnbananMain, false);
      this._addRing(this.portRailPath, dp.hamnbananWestChord, false);
      for (const tr of dp.portYardTracks) this._addRing(this.portRailPath, tr, false);
    }

    // 7 Grandes Marcos Metropolitanos e Costeiros (Hospital, Parque/Botânico/Cemitério, Eólicas, Água, Cruzeiros/Marina, Shopping, Guarda Costeira)
    this.civicLandmarksGeo = EmelleGeo.buildCivicAndCoastalLandmarksGeometry();
    this.civicRoadsPath = new Path2D();
    this.civicQuaysPath = new Path2D();
    this.civicParkingPath = new Path2D();
    if (this.civicLandmarksGeo) {
      const cl = this.civicLandmarksGeo;
      for (const r of cl.hospital.accessRoads) this._addRing(this.civicRoadsPath, r, false);
      for (const r of cl.park.accessRoads) this._addRing(this.civicRoadsPath, r, false);
      for (const r of cl.waterPlant.accessRoads) this._addRing(this.civicRoadsPath, r, false);
      for (const r of cl.cruiseMarina.accessRoads) this._addRing(this.civicRoadsPath, r, false);
      for (const r of cl.mall.accessRoads) this._addRing(this.civicRoadsPath, r, false);

      this._addRing(this.civicQuaysPath, cl.cruiseMarina.quayPoly, true);
      this._addRing(this.civicQuaysPath, cl.cruiseMarina.cruisePierPoly, true);
      this._addRing(this.civicQuaysPath, cl.cruiseMarina.ferryPierPoly, true);
      this._addRing(this.civicQuaysPath, cl.cruiseMarina.breakwaterPoly, true);
      this._addRing(this.civicQuaysPath, cl.coastGuard.quayPoly, true);
      this._addRing(this.civicQuaysPath, cl.coastGuard.patrolPierPoly, true);

      this._addRing(this.civicParkingPath, cl.hospital.parkingPoly, true);
      this._addRing(this.civicParkingPath, cl.cruiseMarina.parkingPoly, true);
      this._addRing(this.civicParkingPath, cl.mall.parkingPoly, true);
    }

    // Paisagem Escandinava (florestas no cinturão verde e curvas de nível vetoriais infinitamente nítidas!)
    this.landscapeGeo = EmelleGeo.buildNordicLandscapeGeometry();
    this._vectorHillBands = this._buildVectorHillContours();
    this.forestPatchesPath = new Path2D();
    if (this.landscapeGeo) {
      for (const fp of this.landscapeGeo.forestPatches) {
        this._addRing(this.forestPatchesPath, fp.ring, true);
      }
    }

    // Base Roads (estradas arteriais rodoviárias — exclui Road[1], convertida na linha férrea Räls System!)
    this.baseRoads = [];
    this.allBaseRoadsPath = new Path2D();
    if (byId.roads && byId.roads.geometries) {
      byId.roads.geometries.forEach((g, idx) => {
        if (this.ralsGeo && idx === this.ralsGeo.roadIndex) return;
        const p = new Path2D();
        this._addRing(p, g.coordinates, false);
        this._addRing(this.allBaseRoadsPath, g.coordinates, false);
        this.baseRoads.push({
          index: idx,
          path: p,
          width: g.width || this.values.roadWidth || 8,
          points: g.coordinates
        });
      });
    }

    // Buildings (24,487+ polygons: spatial-tiled Path2D cache + lazy individual Path2D for locked 60 FPS!)
    this.buildings = [];
    this.buildingsById = Object.create(null);
    this._buildingGrid = new Map();
    this._buildingCellSize = 140;
    this._buildingTiles = new Map();
    this._buildingTileSize = 550;
    let bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
    if (byId.buildings && byId.buildings.coordinates) {
      const coords = byId.buildings.coordinates;
      const cs = this._buildingCellSize;
      const ts = this._buildingTileSize;
      for (let i = 0; i < coords.length; i++) {
        const ring = coords[i][0];
        if (!ring || ring.length < 3) continue;

        const bounds = EmelleGeo.polygonBounds(ring);
        const centroid = EmelleGeo.polygonCentroid(ring);
        const area = EmelleGeo.polygonAreaAbs(ring);
        const id = 'b_' + i;
        const rec = { id, index: i, number: i + 1, ring, path: null, bounds, centroid, area };
        this.buildings.push(rec);
        this.buildingsById[id] = rec;

        // Agrupa em tiles Path2D de 550x550 para viewport culling ultra-rápido em 24k+ prédios
        const tx = Math.floor(centroid[0] / ts);
        const ty = Math.floor(centroid[1] / ts);
        const tKey = tx + ',' + ty;
        let tile = this._buildingTiles.get(tKey);
        if (!tile) {
          tile = {
            path: new Path2D(),
            minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity
          };
          this._buildingTiles.set(tKey, tile);
        }
        this._addRing(tile.path, ring, true);
        if (bounds.minX < tile.minX) tile.minX = bounds.minX;
        if (bounds.minY < tile.minY) tile.minY = bounds.minY;
        if (bounds.maxX > tile.maxX) tile.maxX = bounds.maxX;
        if (bounds.maxY > tile.maxY) tile.maxY = bounds.maxY;

        // Insere no grid espacial para hit-testing instantâneo (<0.01ms)
        const gx0 = Math.floor(bounds.minX / cs);
        const gx1 = Math.floor(bounds.maxX / cs);
        const gy0 = Math.floor(bounds.minY / cs);
        const gy1 = Math.floor(bounds.maxY / cs);
        for (let gx = gx0; gx <= gx1; gx++) {
          for (let gy = gy0; gy <= gy1; gy++) {
            const key = gx + ',' + gy;
            let cell = this._buildingGrid.get(key);
            if (!cell) { cell = []; this._buildingGrid.set(key, cell); }
            cell.push(rec);
          }
        }

        if (bounds.minX < bMinX) bMinX = bounds.minX;
        if (bounds.minY < bMinY) bMinY = bounds.minY;
        if (bounds.maxX > bMaxX) bMaxX = bounds.maxX;
        if (bounds.maxY > bMaxY) bMaxY = bounds.maxY;
      }
    }
    this.cityBounds = { minX: bMinX - 240, minY: bMinY - 240, maxX: bMaxX + 240, maxY: bMaxY + 240 };

    // Walls & Towers: mantém murado APENAS o Castelo / Palácio Real (geometries[1]).
    // A antiga muralha externa (geometries[0]) virou o anel de bonde circular Ringlinjen (R1) com ponte curva em meia-lua
    // e calçadão alargado Kajpromenaden até as duas entradas da ponte — 100% coeso com a visão 3D!
    this.wallsPath = new Path2D();
    this.towers = [];
    this.ringTrackPath = new Path2D();
    this.ringTrackRing = null;
    this.harborQuayPath = new Path2D();
    this.harborRoadPath = new Path2D();
    const harborSegs = [];
    if (byId.walls && byId.walls.geometries) {
      byId.walls.geometries.forEach((g, wi) => {
        const ring = g.coordinates[0];
        if (!ring) return;
        if (wi === 0) {
          const wfGeo = EmelleGeo.buildRingWaterfrontGeometry(ring);
          this.ringTrackRing = wfGeo ? wfGeo.smoothedRing : ring;
          this._addRing(this.ringTrackPath, this.ringTrackRing, true);
          if (wfGeo && wfGeo.harborPointArcs) {
            for (const arcPts of wfGeo.harborPointArcs) {
              const inPts = EmelleGeo.offsetPolylineMiter(arcPts, -7.5);
              const outPts = EmelleGeo.offsetPolylineMiter(arcPts, 22.0);
              const roadMid = EmelleGeo.offsetPolylineMiter(arcPts, 10.3);
              if (inPts.length >= 2 && outPts.length >= 2) {
                const poly = inPts.concat(outPts.slice().reverse());
                this._addRing(this.harborQuayPath, poly, true);
                this._addRing(this.harborRoadPath, roadMid, false);
              }
              for (let k = 0; k < arcPts.length - 1; k++) {
                harborSegs.push([arcPts[k], arcPts[k + 1]]);
              }
            }
          }
          return;
        }
        this._addRing(this.wallsPath, ring, true);
        for (let i = 0; i < ring.length; i++) {
          const pt = ring[i];
          const prev = ring[(i - 1 + ring.length) % ring.length];
          if (EmelleGeo.dist(pt, prev) > 28) {
            this.towers.push(pt);
          }
        }
      });
    }

    // Constrói os píeres projetando os da orla portuária para fora da borda do calçadão Kajpromenaden
    for (const g of rawPlanks) {
      if (g.width) this.plankWidth = g.width;
      const pts = g.coordinates;
      if (!pts || pts.length < 2) continue;
      const a = pts[0], b = pts[pts.length - 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      let nearHarbor = false;
      for (let hi = 0; hi < harborSegs.length; hi++) {
        if (EmelleGeo.pointToSegmentDistance(a, harborSegs[hi][0], harborSegs[hi][1]) < 16) {
          nearHarbor = true;
          break;
        }
      }
      if (nearHarbor) {
        const ux = dx / len, uy = dy / len;
        const p0 = [a[0] + ux * 20.0, a[1] + uy * 20.0];
        const p1 = [p0[0] + ux * 34, p0[1] + uy * 34];
        this._addRing(this.planksPath, [p0, p1], false);
      } else {
        this._addRing(this.planksPath, pts, false);
      }
    }

    // Districts (13 named polygons)
    this.districts = [];
    if (byId.districts && byId.districts.geometries) {
      for (const g of byId.districts.geometries) {
        const ring = g.coordinates[0];
        const path = new Path2D();
        this._addRing(path, ring, true);
        const centroid = EmelleGeo.polygonCentroid(ring);
        const bounds = EmelleGeo.polygonBounds(ring);
        const area = EmelleGeo.polygonAreaAbs(ring);
        this.districts.push({
          id: g.name,
          rawName: g.name,
          ring,
          path,
          centroid,
          bounds,
          area
        });
      }
    }
  }

  _addRing(path, pts, close) {
    if (!pts || pts.length === 0) return;
    path.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      path.lineTo(pts[i][0], pts[i][1]);
    }
    if (close) path.closePath();
  }

  invalidateBuildingCache() {
    this._buildingCacheVersion++;
    this._heightCache = Object.create(null);
  }

  /**
   * Calcula a altura em unidades de mundo (baseada no nº real de andares do imóvel) para extrusão 2.5D.
   */
  _getBuildingFloors(bId, bData, geo) {
    let cached = this._heightCache[bId];
    if (cached !== undefined) return cached;
    let floors = 2.5;
    if (bData && bData.floors) {
      const fStr = String(bData.floors);
      const mMeters = fStr.match(/(\d+)\s*m\b/i);
      const m = fStr.match(/(\d+)/);
      if (mMeters) {
        // Galpões industriais e usinas descritos em metros de pé-direito (ex: "Galpão 12 m" -> ~3.5 andares equivalentes!)
        floors = Math.max(2.4, Math.min(5.8, parseInt(mMeters[1], 10) / 3.4));
      } else if (m) {
        floors = Math.max(1, Math.min(14, parseInt(m[1], 10)));
      } else if (/t[eé]rreo/i.test(fStr)) {
        floors = 1.2;
      } else if (/galp[aã]o/i.test(fStr)) {
        floors = 2.6;
      }
      if (!mMeters && /s[oó]t[aã]o|c[uú]pula|torre|nave/i.test(fStr)) floors += 0.7;
    } else if (geo) {
      floors = geo.area > 450 ? 3.5 : 2.2;
    }
    if (bData && bData.notable) {
      if (/Pal[aá]cio|Slottet/i.test(bData.name || '')) floors = Math.max(floors, 5.5);
      else if (/Nationalbibliotek|Kammaren|Stadshus/i.test(bData.name || '')) floors = Math.max(floors, 5.0);
    }
    this._heightCache[bId] = floors;
    return floors;
  }

  _hexToRgbArr(hex) {
    const clean = (hex || '#94a3b8').replace('#', '');
    const n = parseInt(clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  _getNordicRoofStyle(geo, bData) {
    const sig = bData ? `${bData.kind || ''}|${bData.name || ''}` : '';
    if (geo._nordicPal && geo._nordicPalSig === sig) return geo._nordicPal;
    if (geo._cachedDistrictId === undefined) {
      const dObj = EmelleGeo.findDistrictAt(geo.centroid, this.districts);
      geo._cachedDistrictId = dObj ? dObj.id : null;
    }
    const isRural = (!geo._cachedDistrictId) && geo.centroid[0] > 1050 && geo.centroid[1] < 450 && geo.centroid[1] > -2900;
    const floors = this._getBuildingFloors(geo.id, bData, geo);
    let pal = { roof: '#6b4c3b', wall: '#d8ccb8' };
    if (window.EmelleSvgFacade && typeof window.EmelleSvgFacade.getBuildingStyle === 'function') {
      const st = window.EmelleSvgFacade.getBuildingStyle(geo.index, bData, geo._cachedDistrictId, isRural, floors);
      if (st && st.pal) pal = st.pal;
    }
    geo._nordicPal = pal;
    geo._nordicPalSig = sig;
    return pal;
  }

  _ensureBuildingKindTileCache(state) {
    const filter = state.view.buildingFilter || 'all';
    const roofMode = state.view.roofMode || 'realistic';
    const sig = `${this._buildingCacheVersion}|${state.isAdmin ? 1 : 0}|${filter}|${state.view.showBuildings ? 1 : 0}|${roofMode}`;
    if (this._builtCacheSig === sig) return;
    this._builtCacheSig = sig;

    for (const tile of this._buildingTiles.values()) {
      tile.kindPaths = null;
      tile.secretPaths = null;
    }

    if (!state.view.showBuildings || !state.world || !state.world.buildings) return;
    const registered = state.world.buildings;
    const kindMap = Object.create(null);
    for (const k of (state.world.buildingKinds || [])) kindMap[k.id] = k;
    const ts = this._buildingTileSize;

    for (const bId of Object.keys(registered)) {
      const bData = registered[bId];
      if (!bData) continue;
      if (bData.secret && !state.isAdmin) continue;
      if (filter !== 'all') {
        if (filter === 'for_sale') {
          if (bData.kind !== 'for_sale' && !/venda|alug/i.test(bData.status || '')) continue;
        } else if (bData.kind !== filter) {
          continue;
        }
      }
      const geo = this.buildingsById[bId];
      if (!geo) continue;

      const tKey = Math.floor(geo.centroid[0] / ts) + ',' + Math.floor(geo.centroid[1] / ts);
      const tile = this._buildingTiles.get(tKey);
      if (!tile) continue;

      if (!tile.kindPaths) tile.kindPaths = Object.create(null);
      let fillColor;
      if (roofMode === 'realistic') {
        fillColor = this._getNordicRoofStyle(geo, bData).roof;
      } else {
        const km = kindMap[bData.kind || 'residence'];
        fillColor = (km && km.color) || '#3b82f6';
      }
      let kp = tile.kindPaths[fillColor];
      if (!kp) { kp = new Path2D(); tile.kindPaths[fillColor] = kp; }
      this._addRing(kp, geo.ring, true);

      if (bData.secret) {
        if (!tile.secretPaths) tile.secretPaths = new Path2D();
        this._addRing(tile.secretPaths, geo.ring, true);
      }
    }
  }

  getBuildingPath(rec) {
    if (!rec.path) {
      const p = new Path2D();
      this._addRing(p, rec.ring, true);
      rec.path = p;
    }
    return rec.path;
  }

  /**
   * Busca instantânea do prédio individual sob um ponto no mundo (via grid espacial).
   */
  findBuildingAt(worldPt) {
    const cs = this._buildingCellSize;
    const key = Math.floor(worldPt[0] / cs) + ',' + Math.floor(worldPt[1] / cs);
    const candidates = this._buildingGrid.get(key);
    if (!candidates) return null;
    for (let i = 0; i < candidates.length; i++) {
      const b = candidates[i];
      if (worldPt[0] < b.bounds.minX || worldPt[0] > b.bounds.maxX ||
          worldPt[1] < b.bounds.minY || worldPt[1] > b.bounds.maxY) continue;
      if (EmelleGeo.pointInPolygon(worldPt, b.ring)) {
        return b;
      }
    }
    return null;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    return { width: rect.width, height: rect.height, dpr };
  }

  /**
   * Renderiza o quadro completo do mapa.
   */
  render(camera, state) {
    const { width, height, dpr } = this.resize();
    const ctx = this.ctx;
    const T = this.themes[this.theme] || this.themes.parchment;
    const zoom = camera.zoom;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Fundo
    ctx.fillStyle = T.bg;
    ctx.fillRect(0, 0, width, height);

    // Aplica transformação de mundo da câmera
    ctx.translate(width / 2, height / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-camera.x, -camera.y);

    // 2. Massa terrestre (Earth) + Cinturão Verde & Florestas Suecas (Skogsområden) + Curvas suaves das serras
    ctx.fillStyle = T.earth;
    ctx.fill(this.earthPath);
    ctx.strokeStyle = T.earthStroke;
    ctx.lineWidth = 4 / zoom;
    ctx.stroke(this.earthPath);

    if (this.landscapeGeo) {
      ctx.save();
      const isNight = this.theme === 'night';
      // Recorta o relevo vetorial estritamente dentro da massa terrestre (nunca vaza sobre o mar!)
      ctx.clip(this.earthPath);
      if (this._vectorHillBands && this._vectorHillBands.length) {
        // Faixas hipsométricas vetoriais suaves + curvas de nível 100% vetoriais (nítidas em qualquer zoom!)
        const fillStyle = isNight
          ? 'rgba(26, 56, 44, 0.18)'
          : (this.theme === 'maps' ? 'rgba(136, 174, 126, 0.13)' : 'rgba(144, 166, 118, 0.13)');
        const strokeMinor = isNight
          ? 'rgba(104, 152, 132, 0.24)'
          : (this.theme === 'maps' ? 'rgba(98, 134, 90, 0.24)' : 'rgba(116, 132, 92, 0.24)');
        const strokeMajor = isNight
          ? 'rgba(128, 184, 158, 0.40)'
          : (this.theme === 'maps' ? 'rgba(78, 114, 72, 0.40)' : 'rgba(96, 114, 74, 0.38)');
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let bi = 0; bi < this._vectorHillBands.length; bi++) {
          const band = this._vectorHillBands[bi];
          ctx.fillStyle = fillStyle;
          ctx.fill(band.fillPath, 'evenodd');
          ctx.strokeStyle = band.major ? strokeMajor : strokeMinor;
          ctx.lineWidth = (band.major ? 1.35 : 0.85) / zoom;
          ctx.stroke(band.strokePath);
        }
      }
      // Manchas de florestas de pinheiros e bétulas no cinturão verde ao redor da cidade
      ctx.fillStyle = isNight ? 'rgba(22, 54, 38, 0.72)' : (this.theme === 'maps' ? 'rgba(155, 194, 142, 0.55)' : 'rgba(154, 178, 126, 0.48)');
      ctx.fill(this.forestPatchesPath);
      ctx.restore();
    }

    // 3. Campos agrícolas
    ctx.fillStyle = T.fieldFill;
    ctx.fill(this.fieldsPath);
    ctx.strokeStyle = T.fieldStroke;
    ctx.lineWidth = Math.max(1.2, 1.5 / zoom);
    ctx.stroke(this.fieldsPath);

    // 4. Rio
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of this.riverPaths) {
      ctx.strokeStyle = T.riverBank;
      ctx.lineWidth = r.width + 6;
      ctx.stroke(r.path);
      ctx.strokeStyle = T.river;
      ctx.lineWidth = r.width;
      ctx.stroke(r.path);
    }

    // 5. Água / Mar / Baía
    ctx.fillStyle = T.water;
    ctx.fill(this.waterPath);
    ctx.strokeStyle = T.waterCoast;
    ctx.lineWidth = Math.max(2.5, 4 / zoom);
    ctx.stroke(this.waterPath);
    // Linha costeira suave (ripple)
    ctx.save();
    ctx.strokeStyle = T.waterRipple;
    ctx.lineWidth = Math.max(6, 12 / zoom);
    ctx.stroke(this.waterPath);
    ctx.restore();

    // 5.5. Orla Portuária Alargada (Kajpromenaden) + Pista Litorânea (coesa com o 3D até as entradas da ponte em meia-lua!)
    ctx.save();
    ctx.fillStyle = this.theme === 'night' ? '#2c3645' : (this.theme === 'maps' ? '#d9d5cc' : '#dfd7c6');
    ctx.fill(this.harborQuayPath);
    ctx.strokeStyle = this.theme === 'night' ? '#475569' : '#9c9484';
    ctx.lineWidth = Math.max(1.5, 2.2 / zoom);
    ctx.stroke(this.harborQuayPath);
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = T.roadCasing;
    ctx.lineWidth = 9.4;
    ctx.stroke(this.harborRoadPath);
    ctx.strokeStyle = T.roadFill;
    ctx.lineWidth = 7.2;
    ctx.stroke(this.harborRoadPath);
    ctx.restore();

    // 6. Cais e pontes de madeira (Planks)
    ctx.strokeStyle = T.plankStroke;
    ctx.lineWidth = this.plankWidth;
    ctx.lineCap = 'butt';
    ctx.stroke(this.planksPath);

    // 7. Estradas principais do mapa base
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = T.roadCasing;
    ctx.lineWidth = (this.values.roadWidth || 8) + 3.2;
    ctx.stroke(this.allBaseRoadsPath);
    ctx.strokeStyle = T.roadFill;
    ctx.lineWidth = this.values.roadWidth || 8;
    ctx.stroke(this.allBaseRoadsPath);

    // 7.5. Complexo Ferroviário Räls System (pátio de brita, praças, 6+5 trilhos, plataformas e linha-tronco!)
    if (this.ralsGeo) {
      ctx.save();
      const isNight = this.theme === 'night';
      // Pátio de brita + praças de acesso da Emelle Station e Riksplan Station
      ctx.fillStyle = isNight ? '#1e2530' : '#c7c1b3';
      ctx.fill(this.ralsYardGroundPath);
      ctx.fillStyle = isNight ? '#2b3544' : '#e2ddd1';
      ctx.fill(this.ralsForecourtPath);
      ctx.fill(this.ralsRiksplanPlazaPath);

      // Leito ferroviário troncal (ex-Road[1]) + feixe de 11 trilhos do pátio e depósito
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = isNight ? '#334155' : '#6b655c';
      ctx.lineWidth = 8.4;
      ctx.stroke(this.ralsMainPath);
      ctx.lineWidth = 3.2;
      ctx.stroke(this.ralsYardTracksPath);

      // Dormentes e trilhos metálicos duplos
      ctx.strokeStyle = isNight ? '#94a3b8' : '#26303d';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([5, 4]);
      ctx.stroke(this.ralsMainPath);
      ctx.lineWidth = 1.3;
      ctx.setLineDash([3, 3]);
      ctx.stroke(this.ralsYardTracksPath);
      ctx.setLineDash([]);

      // Plataformas de embarque (Emelle Station + Riksplan Station)
      ctx.fillStyle = isNight ? '#475569' : '#e7e2d7';
      ctx.fill(this.ralsPlatformsPath);
      ctx.strokeStyle = isNight ? '#94a3b8' : '#857d6e';
      ctx.lineWidth = Math.max(0.8, 1.1 / zoom);
      ctx.stroke(this.ralsPlatformsPath);
      ctx.restore();
    }

    // 7.6. Esplanada, Amplo Estacionamento e Via de Acesso da Toliv Nationalarena (Estádio de Emelle)
    if (this.stadiumGeo) {
      ctx.save();
      const sg = this.stadiumGeo;
      const isNight = this.theme === 'night';
      // Estacionamento pavimentado + bolsão de ônibus
      ctx.fillStyle = isNight ? '#26303d' : '#9c9a94';
      ctx.fill(this.stadiumParkingPath);
      ctx.strokeStyle = isNight ? '#475569' : '#7a7870';
      ctx.lineWidth = Math.max(1.0, 1.4 / zoom);
      ctx.stroke(this.stadiumParkingPath);

      // Faixas de vagas e ilhas arborizadas dentro do estacionamento em zoom médio/próximo
      if (zoom > 0.25) {
        ctx.strokeStyle = isNight ? 'rgba(226,232,240,0.32)' : 'rgba(255,255,255,0.48)';
        ctx.lineWidth = 0.9;
        for (let row = -50; row <= 46; row += 19) {
          const pA = sg.toWorld(-248, row), pB = sg.toWorld(-104, row);
          ctx.beginPath(); ctx.moveTo(pA[0], pA[1]); ctx.lineTo(pB[0], pB[1]); ctx.stroke();
        }
        // Ilhas verdes centrais no estacionamento
        ctx.fillStyle = isNight ? '#254a34' : '#658f51';
        for (const rOff of [-31, 7, 45]) {
          const c0 = sg.toWorld(-242, rOff - 2.2), c1 = sg.toWorld(-110, rOff - 2.2);
          const c2 = sg.toWorld(-110, rOff + 2.2), c3 = sg.toWorld(-242, rOff + 2.2);
          ctx.beginPath();
          ctx.moveTo(c0[0], c0[1]); ctx.lineTo(c1[0], c1[1]); ctx.lineTo(c2[0], c2[1]); ctx.lineTo(c3[0], c3[1]);
          ctx.closePath(); ctx.fill();
        }
      }

      // Via de acesso pavimentada ligando ao bairro
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = T.roadCasing; ctx.lineWidth = 11.4; ctx.stroke(this.stadiumRoadPath);
      ctx.strokeStyle = T.roadFill; ctx.lineWidth = 8.4; ctx.stroke(this.stadiumRoadPath);

      // Esplanada de granito (Arenatorget)
      ctx.fillStyle = isNight ? '#2f3b4c' : '#ded8ca';
      ctx.fill(this.stadiumEsplanadePath);
      ctx.strokeStyle = isNight ? '#475569' : '#a8a090';
      ctx.lineWidth = Math.max(1.0, 1.5 / zoom);
      ctx.stroke(this.stadiumEsplanadePath);
      ctx.restore();
    }

    // 7.7. Sítio Aeroportuário, Pista 09/27, Taxiways, Pátios e Rodovias de Acesso do Aeroporto Internacional (EME)
    if (this.airportGeo) {
      ctx.save();
      const ag = this.airportGeo;
      const isNight = this.theme === 'night';

      // Gramado operacional cercado
      ctx.fillStyle = isNight ? '#1b2b24' : '#b7c79a';
      ctx.fill(this.airportFieldPath);
      ctx.strokeStyle = isNight ? '#334155' : '#85966a';
      ctx.lineWidth = Math.max(1.0, 1.8 / zoom);
      ctx.stroke(this.airportFieldPath);

      // Pátios de concreto (Terminal, Hangares e Carga)
      ctx.fillStyle = isNight ? '#2b3544' : '#d2cec4';
      ctx.fill(this.airportApronPath);

      // Estacionamentos, pátio de carretas e base de combustível
      ctx.fillStyle = isNight ? '#252e3a' : '#a19f98';
      ctx.fill(this.airportParkingPath);

      // Taxiway paralela e conexões + linha guia amarela
      ctx.fillStyle = isNight ? '#334155' : '#737882';
      ctx.fill(this.airportTaxiPath);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.2;
      const twA = ag.toWorld(-760, -170), twB = ag.toWorld(760, -170);
      ctx.beginPath(); ctx.moveTo(twA[0], twA[1]); ctx.lineTo(twB[0], twB[1]); ctx.stroke();

      // Pista 09/27 em asfalto escuro + eixo tracejado branco + cabeceiras piano-keys!
      ctx.fillStyle = isNight ? '#1e293b' : '#404652';
      ctx.fill(this.airportRunwayPath);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2.0;
      ctx.setLineDash([18, 14]);
      const rwA = ag.toWorld(-730, -255), rwB = ag.toWorld(730, -255);
      ctx.beginPath(); ctx.moveTo(rwA[0], rwA[1]); ctx.lineTo(rwB[0], rwB[1]); ctx.stroke();
      ctx.setLineDash([]);
      if (zoom > 0.14) {
        const aSc = ag.scale || 1;
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        for (const endX of [-755, 735]) {
          for (let k = -12; k <= 12; k += 4) {
            const p = ag.toWorld(endX, -255 + k);
            ctx.fillRect(p[0], p[1] - 0.8, 18 * aSc, 1.8);
          }
        }
      }

      // Rodovias expressas de acesso ligando o Aeroporto a Road[2] (sul) e Road[5] (norte)
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = T.roadCasing; ctx.lineWidth = 13.0; ctx.stroke(this.airportRoadsPath);
      ctx.strokeStyle = T.roadFill; ctx.lineWidth = 9.6; ctx.stroke(this.airportRoadsPath);
      ctx.restore();
    }

    // 7.8. Complexos Industriais Periféricos (Pátios pavimentados, avenidas internas para carretas e ramal ferroviário!)
    if (this.industrialParksGeo) {
      ctx.save();
      const isNight = this.theme === 'night';
      // Pátios pavimentados em concreto industrial cinza-claro/ardósia
      ctx.fillStyle = isNight ? '#232c38' : (this.theme === 'maps' ? '#d4d5d8' : '#d6d1c6');
      ctx.fill(this.indPadsPath);
      ctx.strokeStyle = isNight ? '#3e4c5e' : '#9c9689';
      ctx.lineWidth = Math.max(1.2, 1.8 / zoom);
      ctx.stroke(this.indPadsPath);

      // Pátios de contêineres / docas de carga pesada
      ctx.fillStyle = isNight ? '#2e3b4e' : '#b8b4aa';
      ctx.fill(this.indYardsPath);

      // Avenidas industriais largas (internas + ligações diretas às rodovias arteriais)
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = T.roadCasing; ctx.lineWidth = 11.4; ctx.stroke(this.indRoadsPath);
      ctx.strokeStyle = T.roadFill; ctx.lineWidth = 8.4; ctx.stroke(this.indRoadsPath);

      // Ramal ferroviário de carga em Rälsporten conectado à Räls System!
      ctx.lineCap = 'butt';
      ctx.strokeStyle = isNight ? '#334155' : '#6b655c';
      ctx.lineWidth = 6.0;
      ctx.stroke(this.indRailSpursPath);
      ctx.strokeStyle = isNight ? '#94a3b8' : '#26303d';
      ctx.lineWidth = 1.9;
      ctx.setLineDash([4, 4]);
      ctx.stroke(this.indRailSpursPath);
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 7.9. Complexo Portuário Internacional (Emelle Internationella Hamn) + Ferrovia Hamnbanan!
    if (this.deepPortGeo) {
      ctx.save();
      const dp = this.deepPortGeo;
      const isNight = this.theme === 'night';

      // Plataforma aterrada + 3 píeres profundos projetados sobre a água da baía
      ctx.fillStyle = isNight ? '#273240' : (this.theme === 'maps' ? '#d1d5db' : '#d5d0c4');
      ctx.fill(this.portQuaysPath);
      ctx.strokeStyle = isNight ? '#475569' : '#78716c';
      ctx.lineWidth = Math.max(1.8, 2.6 / zoom);
      ctx.stroke(this.portQuaysPath);

      // Pátios operacionais (contêineres, silos, tanques, ferroviário) + estacionamentos de caminhões e carros
      ctx.fillStyle = isNight ? '#303e50' : '#bcb9b0';
      ctx.fill(this.portYardsPath);
      ctx.fillStyle = isNight ? '#222b37' : '#9c9b96';
      ctx.fill(this.portParkingPath);

      // Rodovia expressa Hamnleden + avenidas internas do porto
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = T.roadCasing; ctx.lineWidth = 12.2; ctx.stroke(this.portRoadsPath);
      ctx.strokeStyle = T.roadFill; ctx.lineWidth = 9.0; ctx.stroke(this.portRoadsPath);

      // Nova Ferrovia do Porto (Hamnbanan + triângulo de reversão + pátio de 4 trilhos Hamnbangården!)
      ctx.lineCap = 'butt';
      ctx.strokeStyle = isNight ? '#334155' : '#6b655c';
      ctx.lineWidth = 7.0;
      ctx.stroke(this.portRailPath);
      ctx.strokeStyle = isNight ? '#94a3b8' : '#1e293b';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([5, 4]);
      ctx.stroke(this.portRailPath);
      ctx.setLineDash([]);

      // Pilhas de contêineres coloridas no pátio em 2D/2.5D (escala real 6.4u x 1.6u!)
      const cPal = ['#1d4ed8', '#dc2626', '#0f766e', '#d97706', '#0369a1', '#475569'];
      for (let bx = 0; bx < 4; bx++) {
        for (let by = 0; by < 8; by++) {
          const rx = 2044 + bx * 48;
          const ry = 1942 + by * 21;
          ctx.fillStyle = cPal[(bx * 5 + by * 3) % cPal.length];
          ctx.fillRect(rx, ry, 36, 12);
        }
      }

      // 12 Silos de grãos (Spannmålsterminalen) + esteira elevada para o Píer 2
      ctx.strokeStyle = isNight ? '#94a3b8' : '#475569';
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      dp.grainConveyorLine.forEach((p, i) => i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
      ctx.stroke();
      for (const s of dp.grainSilos) {
        ctx.fillStyle = isNight ? '#94a3b8' : '#e2dfd6';
        ctx.strokeStyle = isNight ? '#cbd5e1' : '#64748b';
        ctx.lineWidth = Math.max(0.8, 1.1 / zoom);
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }

      // 10 Tanques cilíndricos de combustíveis e biocombustíveis + duto para o Píer 3
      ctx.strokeStyle = isNight ? '#cbd5e1' : '#e2e8f0';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      dp.fuelPipelineLine.forEach((p, i) => i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
      ctx.stroke();
      for (const tk of dp.fuelTanks) {
        ctx.fillStyle = isNight ? '#cbd5e1' : '#f8fafc';
        ctx.strokeStyle = isNight ? '#64748b' : '#94a3b8';
        ctx.lineWidth = Math.max(0.9, 1.2 / zoom);
        ctx.beginPath(); ctx.arc(tk.x, tk.y, tk.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }

      // 5 Navios oceânicos atracados (Porta-contêineres, Graneleiro, Ro-Ro e Petroleiro!)
      for (const sh of dp.ships) {
        const hl = sh.len * 0.5, hb = sh.beam * 0.5;
        ctx.save();
        ctx.translate(sh.x, sh.y);
        ctx.beginPath();
        ctx.moveTo(-hl, -hb);
        ctx.lineTo(hl * 0.78, -hb);
        ctx.lineTo(hl, 0);
        ctx.lineTo(hl * 0.78, hb);
        ctx.lineTo(-hl, hb);
        ctx.closePath();
        ctx.fillStyle = sh.type === 'container' ? '#1e3a5f' : (sh.type === 'tanker' ? '#7f1d1d' : (sh.type === 'roro' ? '#1d4ed8' : '#334155'));
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = Math.max(0.9, 1.2 / zoom);
        ctx.stroke();
        // Carga/superestrutura no convés
        if (sh.type === 'container') {
          const cntW = sh.len * 0.11;
          for (let ci = 0; ci < 6; ci++) {
            ctx.fillStyle = cPal[(ci * 2 + 1) % cPal.length];
            ctx.fillRect(-hl * 0.68 + ci * (cntW + 2.2), -hb * 0.65, cntW, hb * 1.3);
          }
        }
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(-hl * 0.88, -hb * 0.62, sh.len * 0.08, hb * 1.24);
        ctx.restore();
      }

      // 5 Guindastes de Contêineres STS (pórticos azuis e laranjas proporcionais sobre os navios!)
      for (const cr of dp.stsCranes) {
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(cr.x, cr.y - cr.side * 10);
        ctx.lineTo(cr.x, cr.y + cr.side * 30);
        ctx.stroke();
        ctx.fillStyle = '#0369a1';
        ctx.fillRect(cr.x - 5.5, cr.y - 4.5, 11, 9);
      }
      ctx.restore();
    }

    // 7.10. 7 Novos Marcos Metropolitanos & Costeiros (Hospital, Parque/Botânico/Cemitério, Água, Eólicas, Cruzeiros/Marina, Shopping, Guarda Costeira!)
    if (this.civicLandmarksGeo) {
      ctx.save();
      const cl = this.civicLandmarksGeo;
      const isNight = this.theme === 'night';
      const fillPoly = (poly, fill, stroke) => {
        ctx.beginPath();
        poly.forEach((p, i) => i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
        ctx.closePath();
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = Math.max(1.2, 1.8 / zoom); ctx.stroke(); }
      };

      // A. Parque Metropolitano, Jardim Botânico & Skogskyrkogården
      fillPoly(cl.park.parkPoly, isNight ? '#1c3a2c' : '#b7d49e', isNight ? '#2e5945' : '#85a86c');
      fillPoly(cl.park.cemeteryPoly, isNight ? '#173026' : '#9dbc8a', isNight ? '#2b4d3e' : '#718f62');
      fillPoly(cl.park.lakePoly, T.water, T.waterCoast);
      // Caminhos sinuosos do parque + ponte sobre o Lago dos Cisnes
      ctx.strokeStyle = isNight ? '#475569' : '#e6decb';
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const pathPts of cl.park.paths) {
        ctx.beginPath();
        pathPts.forEach((p, i) => i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
        ctx.stroke();
      }
      ctx.strokeStyle = '#92400e'; ctx.lineWidth = 6.5;
      ctx.beginPath(); ctx.moveTo(cl.park.bridgeLine[0][0], cl.park.bridgeLine[0][1]); ctx.lineTo(cl.park.bridgeLine[1][0], cl.park.bridgeLine[1][1]); ctx.stroke();
      // Anfiteatro ao ar livre (anéis concêntricos proporcionais)
      for (let ar = 20; ar >= 8; ar -= 4) {
        ctx.beginPath();
        ctx.arc(cl.park.amphitheaterPos[0], cl.park.amphitheaterPos[1], ar, Math.PI * 0.15, Math.PI * 0.85);
        ctx.strokeStyle = isNight ? '#64748b' : '#b8b09e'; ctx.lineWidth = 2.0; ctx.stroke();
      }

      // B. Hospital Universitário (campus + jardim terapêutico) & Polo Comercial Nordica Galleria + Estação de Água
      fillPoly(cl.hospital.campusPoly, isNight ? '#25303e' : '#dcd8ce', isNight ? '#475569' : '#a39d90');
      fillPoly(cl.hospital.gardenPoly, isNight ? '#1e3d2f' : '#b5d19b', null);
      fillPoly(cl.mall.padPoly, isNight ? '#26303d' : '#d5d2c9', isNight ? '#475569' : '#9c988e');
      fillPoly(cl.waterPlant.padPoly, isNight ? '#222c38' : '#cfccc4', isNight ? '#475569' : '#949088');

      // C. Costa Oeste: Terminal Internacional de Cruzeiros/Balsas + Marina + Base da Guarda Costeira!
      ctx.fillStyle = isNight ? '#2a3544' : '#d8d3c6';
      ctx.fill(this.civicQuaysPath);
      ctx.strokeStyle = isNight ? '#475569' : '#78716c';
      ctx.lineWidth = Math.max(1.5, 2.2 / zoom);
      ctx.stroke(this.civicQuaysPath);

      // Píeres flutuantes de madeira da Marina Västra Gästhamnen + veleiros atracados
      for (const mp of cl.cruiseMarina.marinaPiers) fillPoly(mp, '#b48a5a', '#785630');
      ctx.fillStyle = '#ffffff';
      for (const mp of cl.cruiseMarina.marinaPiers) {
        for (let sx = mp[0][0] + 12; sx < mp[1][0] - 6; sx += 12) {
          ctx.fillRect(sx, mp[0][1] - 6, 3.0, 5.5);
          ctx.fillRect(sx + 5, mp[2][1] + 0.8, 3.0, 5.5);
        }
      }

      // Estacionamentos + coberturas solares do Shopping Nordica Galleria
      ctx.fillStyle = isNight ? '#1e2733' : '#9b9a95';
      ctx.fill(this.civicParkingPath);
      for (const sc of cl.mall.solarCanopies) fillPoly(sc, isNight ? '#1e3a8a' : '#25437c', '#60a5fa');

      // Rodovias e avenidas de ligação dos 6 complexos
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = T.roadCasing; ctx.lineWidth = 11.4; ctx.stroke(this.civicRoadsPath);
      ctx.strokeStyle = T.roadFill; ctx.lineWidth = 8.4; ctx.stroke(this.civicRoadsPath);

      // D. 8 Tanques Decantadores Circulares da Estação de Água (Vatten- & Reningsverk) + adutora do rio
      ctx.strokeStyle = '#0284c7'; ctx.lineWidth = 4.2;
      ctx.beginPath(); ctx.moveTo(cl.waterPlant.intakePipe[0][0], cl.waterPlant.intakePipe[0][1]); ctx.lineTo(cl.waterPlant.intakePipe[1][0], cl.waterPlant.intakePipe[1][1]); ctx.stroke();
      for (const cf of cl.waterPlant.clarifiers) {
        ctx.fillStyle = isNight ? '#0c4a6e' : '#38bdf8';
        ctx.strokeStyle = isNight ? '#94a3b8' : '#64748b';
        ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(cf.x, cf.y, cf.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.moveTo(cf.x - cf.r, cf.y); ctx.lineTo(cf.x + cf.r, cf.y); ctx.stroke();
      }

      // E. Navio de Cruzeiro + Balsa Internacional + 3 Patrulheiros da Guarda Costeira
      for (const sh of cl.cruiseMarina.ships) {
        const hl = sh.len * 0.5, hb = sh.beam * 0.5;
        ctx.save(); ctx.translate(sh.x, sh.y);
        ctx.beginPath();
        ctx.moveTo(-hl, -hb); ctx.lineTo(hl * 0.78, -hb); ctx.lineTo(hl, 0); ctx.lineTo(hl * 0.78, hb); ctx.lineTo(-hl, hb);
        ctx.closePath();
        ctx.fillStyle = '#f8fafc'; ctx.fill();
        ctx.strokeStyle = sh.type === 'cruise' ? '#0284c7' : '#dc2626';
        ctx.lineWidth = Math.max(1.5, 2.0 / zoom); ctx.stroke();
        ctx.restore();
      }
      for (const ct of cl.coastGuard.cutters) {
        ctx.save(); ctx.translate(ct.x, ct.y);
        ctx.fillStyle = '#f8fafc'; ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 1.6;
        ctx.fillRect(-ct.len * 0.5, -ct.beam * 0.5, ct.len, ct.beam);
        ctx.strokeRect(-ct.len * 0.5, -ct.beam * 0.5, ct.len, ct.beam);
        ctx.fillStyle = '#0284c7'; ctx.fillRect(-ct.len * 0.15, -ct.beam * 0.5, ct.len * 0.3, ct.beam);
        ctx.restore();
      }

      // Heliponto da Guarda Costeira (H azul/amarelo)
      ctx.fillStyle = '#1e293b'; ctx.strokeStyle = '#facc15'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(cl.coastGuard.helipadPos[0], cl.coastGuard.helipadPos[1], 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      // F. 16 Turbinas Eólicas Offshore (Emelle Havsvindpark) na baía sul!
      for (const wt of cl.windTurbines) {
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.arc(wt.x, wt.y, Math.max(3.5, 4.5 / zoom), 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.8, 2.2 / zoom);
        for (let b = 0; b < 3; b++) {
          const a = wt.phase + b * (Math.PI * 2 / 3);
          ctx.beginPath();
          ctx.moveTo(wt.x, wt.y);
          ctx.lineTo(wt.x + Math.cos(a) * Math.max(18, 12 / zoom), wt.y + Math.sin(a) * Math.max(18, 12 / zoom));
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 8. (Traçados de ruas customizadas ficam invisíveis para manter o mapa limpo; exibem apenas os nomes e destaque laranja no hover/seleção)

    // 9. Prédios (Modo 2D por tiles em zoom afastado OU Extrusão Volumétrica 2.5D com paralaxe real em zoom médio/próximo!)
    const vis = camera.getVisibleWorldBounds();
    const visibleTiles = [];
    for (const tile of this._buildingTiles.values()) {
      if (tile.maxX < vis.minX || tile.minX > vis.maxX || tile.maxY < vis.minY || tile.minY > vis.maxY) continue;
      visibleTiles.push(tile);
    }

    const use25D = Boolean(state.view.is3D) && zoom >= 0.45;
    if (use25D) {
      this._drawBuildings25D(ctx, camera, state, T, zoom, vis);
    } else {
      if (zoom > 0.36) {
        ctx.save();
        ctx.translate(2.2, 2.5);
        ctx.fillStyle = T.buildingShadow;
        for (let i = 0; i < visibleTiles.length; i++) {
          ctx.fill(visibleTiles[i].path);
        }
        ctx.restore();
      }
      ctx.fillStyle = T.buildingFill;
      for (let i = 0; i < visibleTiles.length; i++) {
        ctx.fill(visibleTiles[i].path);
      }
      if (zoom > 0.5) {
        ctx.strokeStyle = T.buildingStroke;
        ctx.lineWidth = Math.min(1.6, 1.1 / zoom);
        for (let i = 0; i < visibleTiles.length; i++) {
          ctx.stroke(visibleTiles[i].path);
        }
      }

      // 9.5. Prédios individuais cadastrados (Imóveis e Estabelecimentos) — cache por tile e tipo (60 FPS em 24.487 prédios!)
      this._drawHighlightedBuildings(ctx, state, T, zoom, visibleTiles);
    }

    // 10. Leito ferroviário do Anel de Bonde (antiga muralha externa) + Estações Räls System (2D/2.5D) + Muralhas do Palácio Real
    if (this.ralsGeo) {
      ctx.save();
      const isNight = this.theme === 'night';
      const drawPoly25D = (poly, heightH, wallCol, roofCol, strokeCol) => {
        if (!poly || poly.length < 3) return;
        if (use25D) {
          const cx = camera.x, cy = camera.y;
          const par = Math.min(0.055, 0.032 * heightH / 12);
          const shifted = poly.map(p => [p[0] + (p[0] - cx) * par * 0.55 - heightH * 0.16, p[1] + (p[1] - cy) * par * 0.55 - heightH * 0.34]);
          ctx.fillStyle = wallCol;
          for (let k = 0; k < poly.length; k++) {
            const a = poly[k], b = poly[(k + 1) % poly.length];
            const sa = shifted[k], sb = shifted[(k + 1) % poly.length];
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
            ctx.lineTo(sb[0], sb[1]); ctx.lineTo(sa[0], sa[1]);
            ctx.closePath();
            ctx.fill();
          }
          ctx.beginPath();
          shifted.forEach((p, idx) => idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
          ctx.closePath();
          ctx.fillStyle = roofCol;
          ctx.fill();
          ctx.strokeStyle = strokeCol;
          ctx.lineWidth = Math.max(1.0, 1.4 / zoom);
          ctx.stroke();
        } else {
          ctx.beginPath();
          poly.forEach((p, idx) => idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
          ctx.closePath();
          ctx.fillStyle = roofCol;
          ctx.fill();
          ctx.strokeStyle = strokeCol;
          ctx.lineWidth = Math.max(1.0, 1.4 / zoom);
          ctx.stroke();
        }
      };

      const es = this.ralsGeo.emelleStation;
      const rk = this.ralsGeo.riksplan;
      // Armazém de manutenção (Vagnhall — 4 baias industriais)
      drawPoly25D(es.depotPoly, 13, isNight ? '#334155' : '#64748b', isNight ? '#475569' : '#85919e', isNight ? '#94a3b8' : '#334155');
      // Prédio principal da nova Emelle Station (vidro + cobertura escultural metálica em balanço Moroff&Malbot!)
      drawPoly25D(es.terminalPoly, 16, isNight ? '#1e3a5f' : '#385775', isNight ? '#334155' : '#4a5568', isNight ? '#93c5fd' : '#1e293b');
      drawPoly25D(es.roofCanopyPoly, 20, isNight ? '#1e293b' : '#475569', isNight ? '#475569' : '#64748b', isNight ? '#cbd5e1' : '#1e293b');

      // Estação Central Menor Emelle Riksplan Station (Gamla Stan — pavilhão nórdico + nave envidraçada sobre as 2 vias)
      drawPoly25D(rk.buildingPoly, 12, isNight ? '#5c4b3b' : '#9c8669', isNight ? '#38525c' : '#53737a', isNight ? '#cbd5e1' : '#2d3b42');
      drawPoly25D(rk.canopyPoly, 9.5, isNight ? '#2c4c63' : '#6088a3', isNight ? 'rgba(125,211,252,0.42)' : 'rgba(147,197,253,0.58)', isNight ? '#7dd3fc' : '#334155');
      ctx.restore();
    }

    // 10.5. Toliv Nationalarena (Gramado FIFA + Anel de Cobertura Escandinava + Arcos Treliçados em 2D/2.5D!)
    if (this.stadiumGeo) {
      ctx.save();
      const sg = this.stadiumGeo;
      const isNight = this.theme === 'night';

      // Base interna das arquibancadas + gramado esmeralda oficial FIFA visível pela abertura central do teto!
      ctx.beginPath();
      sg.outerBowlPoly.forEach((p, idx) => idx === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
      ctx.closePath();
      ctx.fillStyle = isNight ? '#1e3a5f' : '#2a4c7a';
      ctx.fill();

      ctx.fillStyle = isNight ? '#227541' : '#3ba55c';
      ctx.fill(this.stadiumPitchPath);

      // Marcações brancas do campo FIFA (meio-campo, círculo central, grandes áreas!)
      ctx.strokeStyle = 'rgba(255,255,255,0.88)';
      ctx.lineWidth = Math.max(0.7, 0.9 / zoom);
      ctx.stroke(this.stadiumPitchPath);
      const mTop = sg.toWorld(0, -21.5), mBot = sg.toWorld(0, 21.5);
      ctx.beginPath(); ctx.moveTo(mTop[0], mTop[1]); ctx.lineTo(mBot[0], mBot[1]); ctx.stroke();
      const cCtr = sg.toWorld(0, 0);
      ctx.beginPath(); ctx.arc(cCtr[0], cCtr[1], 6.0, 0, Math.PI * 2); ctx.stroke();
      for (const s of [-1, 1]) {
        const b0 = sg.toWorld(s * 33, -12.5), b1 = sg.toWorld(s * 22.5, -12.5);
        const b2 = sg.toWorld(s * 22.5, 12.5), b3 = sg.toWorld(s * 33, 12.5);
        ctx.beginPath();
        ctx.moveTo(b0[0], b0[1]); ctx.lineTo(b1[0], b1[1]); ctx.lineTo(b2[0], b2[1]); ctx.lineTo(b3[0], b3[1]);
        ctx.stroke();
      }

      // Extrusão 2.5D da fachada externa curva de madeira nórdica/aço + Anel de cobertura com vão central aberto!
      if (use25D) {
        const cx = camera.x, cy = camera.y;
        const par = 0.048;
        const shiftP = (p) => [p[0] + (p[0] - cx) * par * 0.55 - 3.5, p[1] + (p[1] - cy) * par * 0.55 - 7.4];
        const outerS = sg.outerBowlPoly.map(shiftP);
        const holeS = sg.roofInnerHolePoly.map(shiftP);
        ctx.fillStyle = isNight ? '#4f4338' : '#b28e64';
        for (let k = 0; k < sg.outerBowlPoly.length; k++) {
          const a = sg.outerBowlPoly[k], b = sg.outerBowlPoly[(k + 1) % sg.outerBowlPoly.length];
          const sa = outerS[k], sb = outerS[(k + 1) % outerS.length];
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(sb[0], sb[1]); ctx.lineTo(sa[0], sa[1]);
          ctx.closePath(); ctx.fill();
        }
        const roof25 = new Path2D();
        this._addRing(roof25, outerS, true);
        this._addRing(roof25, holeS, true);
        ctx.fillStyle = isNight ? '#475569' : '#d6dbe0';
        ctx.fill(roof25, 'evenodd');
        ctx.strokeStyle = isNight ? '#94a3b8' : '#475569';
        ctx.lineWidth = Math.max(1.2, 1.6 / zoom);
        ctx.stroke(roof25);
        // Dois grandes arcos treliçados sobre a cobertura
        ctx.strokeStyle = isNight ? '#cbd5e1' : '#334155';
        ctx.lineWidth = Math.max(1.6, 2.2 / zoom);
        for (const archC of [-27, 27]) {
          const a0 = shiftP(sg.toWorld(-66, archC)), a1 = shiftP(sg.toWorld(66, archC));
          ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); ctx.stroke();
        }
      } else {
        ctx.fillStyle = isNight ? '#475569' : '#d6dbe0';
        ctx.fill(this.stadiumRoofRingPath, 'evenodd');
        ctx.strokeStyle = isNight ? '#94a3b8' : '#475569';
        ctx.lineWidth = Math.max(1.2, 1.5 / zoom);
        ctx.stroke(this.stadiumRoofRingPath);
        ctx.strokeStyle = isNight ? '#cbd5e1' : '#334155';
        ctx.lineWidth = Math.max(1.5, 2.0 / zoom);
        for (const archC of [-27, 27]) {
          const a0 = sg.toWorld(-66, archC), a1 = sg.toWorld(66, archC);
          ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0], a1[1]); ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 10.6. Edificações do Aeroporto Internacional de Emelle (Terminal, Píeres, 3 Hangares, 4 Galpões de Carga, Torre e Tanques!)
    if (this.airportGeo) {
      ctx.save();
      const ag = this.airportGeo;
      const isNight = this.theme === 'night';
      const drawAirPoly = (poly, h, wallCol, roofCol, strokeCol) => {
        if (!poly || poly.length < 3) return;
        if (use25D) {
          const cx = camera.x, cy = camera.y;
          const par = Math.min(0.055, 0.032 * h / 14);
          const sh = poly.map(p => [p[0] + (p[0] - cx) * par * 0.55 - h * 0.14, p[1] + (p[1] - cy) * par * 0.55 - h * 0.32]);
          ctx.fillStyle = wallCol;
          for (let k = 0; k < poly.length; k++) {
            const a = poly[k], b = poly[(k + 1) % poly.length];
            const sa = sh[k], sb = sh[(k + 1) % sh.length];
            ctx.beginPath();
            ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(sb[0], sb[1]); ctx.lineTo(sa[0], sa[1]);
            ctx.closePath(); ctx.fill();
          }
          ctx.beginPath();
          sh.forEach((p, i) => i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
          ctx.closePath();
          ctx.fillStyle = roofCol; ctx.fill();
          ctx.strokeStyle = strokeCol; ctx.lineWidth = Math.max(1.0, 1.3 / zoom); ctx.stroke();
        } else {
          ctx.beginPath();
          poly.forEach((p, i) => i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1]));
          ctx.closePath();
          ctx.fillStyle = roofCol; ctx.fill();
          ctx.strokeStyle = strokeCol; ctx.lineWidth = Math.max(1.0, 1.3 / zoom); ctx.stroke();
        }
      };

      // 3 Hangares de manutenção (oeste)
      for (const h of ag.hangars) {
        drawAirPoly(h.poly, h.h, isNight ? '#334155' : '#64748b', isNight ? '#475569' : '#9aa5b1', isNight ? '#94a3b8' : '#334155');
      }
      // 4 Galpões de logística e carga aérea (leste)
      for (const w of ag.warehouses) {
        drawAirPoly(w.poly, w.h, isNight ? '#3b4a5e' : '#7a8796', isNight ? '#526275' : '#aeb6bf', isNight ? '#94a3b8' : '#475569');
      }
      // Quartel de bombeiros + Edifício-garagem P-Hus
      drawAirPoly(ag.fireStationPoly, 9, isNight ? '#7f1d1d' : '#b91c1c', isNight ? '#991b1b' : '#dc2626', '#7f1d1d');
      drawAirPoly(ag.garagePoly, 12, isNight ? '#475569' : '#9c8b75', isNight ? '#64748b' : '#b8b2a6', '#475569');
      // Terminal Internacional Escandinavo + Pir A & Pir B
      drawAirPoly(ag.pierAPoly, 12, isNight ? '#1e3a5f' : '#4d6f8f', isNight ? '#64748b' : '#cbd5e1', isNight ? '#93c5fd' : '#334155');
      drawAirPoly(ag.pierBPoly, 12, isNight ? '#1e3a5f' : '#4d6f8f', isNight ? '#64748b' : '#cbd5e1', isNight ? '#93c5fd' : '#334155');
      drawAirPoly(ag.terminalMainPoly, 17, isNight ? '#2c4c6e' : '#3b5f80', isNight ? '#7c8b9c' : '#dce2e8', isNight ? '#cbd5e1' : '#1e293b');

      // 6 Tanques cilíndricos de combustível (Fuel Farm)
      const aSc = ag.scale || 1;
      ctx.fillStyle = isNight ? '#cbd5e1' : '#f1f5f9';
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = Math.max(0.8, 1.1 / zoom);
      for (let rx = 0; rx < 3; rx++) {
        for (let rz = 0; rz < 2; rz++) {
          const tp = ag.toWorld(560 + rx * 28, 72 + rz * 32);
          ctx.beginPath(); ctx.arc(tp[0], tp[1], 10.5 * aSc, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
      }
      // Torre de Controle (círculo branco com topo envidraçado)
      ctx.fillStyle = isNight ? '#e2e8f0' : '#ffffff';
      ctx.strokeStyle = '#0284c7'; ctx.lineWidth = Math.max(1.2, 1.8 / zoom);
      ctx.beginPath(); ctx.arc(ag.towerPos[0], ag.towerPos[1], 9.5 * aSc, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    if (this.ringTrackRing) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = this.theme === 'night' ? 'rgba(148,163,184,0.34)' : 'rgba(71,85,105,0.38)';
      ctx.lineWidth = 6.2;
      ctx.stroke(this.ringTrackPath);
      ctx.strokeStyle = this.theme === 'night' ? '#94a3b8' : '#334155';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.stroke(this.ringTrackPath);
      ctx.restore();
    }

    const wallW = this.values.wallThickness || 7.6;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = T.wallStroke;
    ctx.lineWidth = wallW + 2.4;
    ctx.stroke(this.wallsPath);
    ctx.strokeStyle = T.wallCore;
    ctx.lineWidth = wallW * 0.55;
    ctx.stroke(this.wallsPath);

    const towerR = (this.values.towerRadius || 7.6) * 0.85;
    ctx.fillStyle = T.towerFill;
    ctx.strokeStyle = T.towerStroke;
    ctx.lineWidth = Math.max(1, 1.4 / zoom);
    for (const t of this.towers) {
      ctx.beginPath();
      ctx.arc(t[0], t[1], towerR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 11. Camada sobreposta temática (Riqueza, Educação, Criminalidade, etc.) e Demarcação de Distritos
    this._drawDistrictOverlaysAndBorders(ctx, state, T, zoom);

    // 12. Destaque laranja de rua selecionada / hover (+ guia discreto das vias já traçadas enquanto a ferramenta Ruas está ativa no Modo Gestor)
    if (state.view.showStreets) {
      if (state.isAdmin && (state.activeTool === 'draw-street' || state.activeTool === 'edit-street-path')) {
        this._drawAdminStreetGuides(ctx, state, zoom);
      }
      this._drawStreetHighlights(ctx, state, zoom);
    }

    // 13. Linhas de transporte público
    if (state.view.showTransit) {
      this._drawTransitLines(ctx, state, zoom);
    }

    // 14. Nomes das ruas ao longo da curva
    if (state.view.showStreets && zoom >= 0.34) {
      this._drawStreetLabels(ctx, state, T, zoom);
    }

    // 15. Rótulos dos distritos + Complexos Industriais Periféricos
    if (state.view.showDistricts || state.view.activeOverlayId) {
      this._drawDistrictLabels(ctx, state, T, zoom);
    }
    if (this.industrialParksGeo && zoom >= 0.06 && zoom <= 0.58) {
      ctx.save();
      const isNight = this.theme === 'night';
      const fontSize = Math.max(10.5, Math.min(13.5, 11.5)) / zoom;
      ctx.font = `700 ${fontSize}px 'Inter', system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      for (const pk of this.industrialParksGeo.parks) {
        const lbl = pk.name.toUpperCase();
        const lx = pk.cx, ly = pk.cy - (pk.d * 0.5 + 24);
        ctx.lineWidth = 3.5 / zoom;
        ctx.strokeStyle = isNight ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.92)';
        ctx.strokeText(lbl, lx, ly);
        ctx.fillStyle = isNight ? '#fdba74' : '#9a3412';
        ctx.fillText(lbl, lx, ly);
      }
      if (this.deepPortGeo) {
        const dp = this.deepPortGeo;
        const pLbl = 'EMELLE INTERNATIONELLA HAMN';
        ctx.lineWidth = 4.0 / zoom;
        ctx.strokeStyle = isNight ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.94)';
        ctx.strokeText(pLbl, dp.center[0], dp.center[1] - 245);
        ctx.fillStyle = isNight ? '#38bdf8' : '#0c4a6e';
        ctx.fillText(pLbl, dp.center[0], dp.center[1] - 245);
      }
      if (this.civicLandmarksGeo) {
        const cl = this.civicLandmarksGeo;
        const zoneLabels = [
          { t: 'EMELLE UNIVERSITETSSJUKHUS', x: cl.hospital.center[0], y: cl.hospital.bounds.minY - 22, c: isNight ? '#c4b5fd' : '#5b21b6' },
          { t: 'STADSPARKEN & SKOGSKYRKOGÅRDEN', x: cl.park.center[0], y: cl.park.bounds.minY - 22, c: isNight ? '#86efac' : '#166534' },
          { t: 'EMELLE VATTEN- & RENINGSVERK', x: cl.waterPlant.center[0], y: cl.waterPlant.bounds.minY - 22, c: isNight ? '#7dd3fc' : '#0369a1' },
          { t: 'NORDICA GALLERIA & KÖPCENTRUM', x: cl.mall.center[0], y: cl.mall.bounds.minY - 22, c: isNight ? '#93c5fd' : '#1d4ed8' },
          { t: 'KRYSSNINGSTERMINAL & MARINA', x: cl.cruiseMarina.center[0], y: cl.cruiseMarina.bounds.minY - 22, c: isNight ? '#38bdf8' : '#0c4a6e' },
          { t: 'KUSTBEVAKNINGEN (GUARDA COSTEIRA)', x: cl.coastGuard.center[0], y: cl.coastGuard.bounds.maxY + 26, c: isNight ? '#93c5fd' : '#1e3a8a' },
          { t: 'EMELLE HAVSVINDPARK', x: -180, y: 2770, c: isNight ? '#fde047' : '#0369a1' }
        ];
        ctx.lineWidth = 3.6 / zoom;
        ctx.strokeStyle = isNight ? 'rgba(15,23,42,0.90)' : 'rgba(255,255,255,0.92)';
        for (const zl of zoneLabels) {
          ctx.strokeText(zl.t, zl.x, zl.y);
          ctx.fillStyle = zl.c;
          ctx.fillText(zl.t, zl.x, zl.y);
        }
      }
      ctx.restore();
    }

    // 16. Rascunho ao vivo (ferramenta de desenhar rua, linha de transporte ou régua)
    this._drawActiveDraft(ctx, state, zoom);

    // 17. Pontos de Interesse (Pins) — desenhados em espaço de tela para tamanho nítido!
    ctx.restore();

    if (state.view.showPois) {
      this._drawPoisScreenSpace(ctx, camera, state, T, dpr);
    }

    // 17.5. Números nativos dos edifícios (zoom próximo, estilo Google Maps) e rótulos dos imóveis cadastrados
    this._drawNativeBuildingNumbers(ctx, camera, state, T, dpr);
    if (state.view.showBuildings) {
      this._drawBuildingBadgesScreenSpace(ctx, camera, state, T, dpr);
    }

    // 18. Rótulos das estações de transporte em espaço de tela
    if (state.view.showTransit && zoom >= 0.55) {
      this._drawTransitStopLabelsScreenSpace(ctx, camera, state, T, dpr);
    }

    // 19. Rótulos da régua de distância em espaço de tela
    if (state.measure && state.measure.points.length > 0) {
      this._drawMeasureScreenSpace(ctx, camera, state, dpr);
    }

    // 20. Alças interativas de edição de traçado de via (vértices + pontos médios '+' em espaço de tela)
    if (state.streetEdit && state.streetEdit.points) {
      this._drawStreetEditHandlesScreenSpace(ctx, camera, state, dpr);
    }
  }

  /**
   * Renderização Volumétrica 2.5D com paralaxe radial real (estilo Google Maps 3D / OSM Buildings),
   * ordenação back-to-front (Painter's Algorithm), sombreamento direcional e alturas reais por nº de andares!
   */
  /**
   * Constrói curvas de nível e faixas hipsométricas 100% VETORIAIS (Path2D com Marching Squares + suavização Chaikin)
   * para as colinas e serras suecas no 2D e 2.5D — nitidez vetorial infinita em qualquer nível de zoom, zero pixelação!
   */
  _buildVectorHillContours() {
    if (!this.landscapeGeo || !this.landscapeGeo.ridgeCenters) return [];
    const ridges = this.landscapeGeo.ridgeCenters;

    // Grade vetorial sobre todo o entorno (150 x 96 => 14.400 amostras, ~8ms uma única vez no carregamento!)
    const W = 150, H = 96;
    const minX = -11200, maxX = 11200, minZ = -10800, maxZ = 2000;
    const dxW = (maxX - minX) / (W - 1);
    const dzW = (maxZ - minZ) / (H - 1);

    const field = new Float32Array(W * H);
    for (let iy = 0; iy < H; iy++) {
      const z = minZ + iy * dzW;
      for (let ix = 0; ix < W; ix++) {
        const x = minX + ix * dxW;
        // Garante borda externa zero para que todos os polígonos de curva de nível fechem limpo!
        if (ix === 0 || ix === W - 1 || iy === 0 || iy === H - 1) {
          field[iy * W + ix] = 0;
          continue;
        }
        const coastStart = 360 + 340 * Math.sin(x * 0.00055) + 190 * Math.cos(x * 0.00105);
        const coastEnd = coastStart + 1450;
        const coastFade = z >= coastEnd ? 0 : (z <= coastStart ? 1 : (1 - (z - coastStart) / 1450));
        const cf = coastFade * coastFade * (3 - 2 * coastFade);
        if (cf <= 0) { field[iy * W + ix] = 0; continue; }

        let raw = 0;
        for (let i = 0; i < ridges.length; i++) {
          const rc = ridges[i];
          const dx = x - rc.x, dz = z - rc.z;
          const ca = Math.cos(-rc.ang), sa = Math.sin(-rc.ang);
          const lx = (dx * ca - dz * sa) / rc.rx;
          const lz = (dx * sa + dz * ca) / rc.rz;
          const r2 = lx * lx + lz * lz;
          if (r2 < 3.6) raw += rc.h * Math.exp(-r2 * 1.48);
        }
        if (raw > 2) {
          const mod =
            1.0 +
            0.16 * Math.sin(x * 0.00085 + z * 0.00062) * Math.cos(x * 0.00051 - z * 0.00079) +
            0.09 * Math.sin(x * 0.0017 - z * 0.0013);
          raw = Math.max(0, raw * mod);
        }
        field[iy * W + ix] = raw * cf;
      }
    }

    // Suavização vetorial Chaikin (2 passagens => curvas spline perfeitamente orgânicas!)
    const chaikinSmooth = (pts, closed) => {
      if (pts.length < 3) return pts;
      let cur = pts;
      for (let pass = 0; pass < 2; pass++) {
        const next = [];
        const n = cur.length;
        const last = closed ? n : n - 1;
        if (!closed) next.push(cur[0]);
        for (let i = 0; i < last; i++) {
          const a = cur[i];
          const b = cur[(i + 1) % n];
          next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
          next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
        }
        if (!closed) next.push(cur[n - 1]);
        cur = next;
      }
      return cur;
    };

    // Extrai segmentos Marching Squares e costura em polilinhas contínuas fechadas!
    const levels = [
      { lv: 36,  major: false },
      { lv: 76,  major: true  },
      { lv: 122, major: false },
      { lv: 174, major: true  },
      { lv: 232, major: false }
    ];
    const bands = [];

    for (const cfg of levels) {
      const lv = cfg.lv;
      const segs = [];
      const adj = new Map();
      const addEdge = (nA, nB) => {
        const id = segs.length;
        segs.push([nA, nB]);
        if (!adj.has(nA.k)) adj.set(nA.k, []);
        if (!adj.has(nB.k)) adj.set(nB.k, []);
        adj.get(nA.k).push({ id, other: nB });
        adj.get(nB.k).push({ id, other: nA });
      };

      const interp = (a, b) => Math.max(0.01, Math.min(0.99, (lv - a) / ((b - a) || 1e-6)));
      for (let iy = 0; iy < H - 1; iy++) {
        const z0 = minZ + iy * dzW;
        for (let ix = 0; ix < W - 1; ix++) {
          const v0 = field[iy * W + ix];
          const v1 = field[iy * W + ix + 1];
          const v2 = field[(iy + 1) * W + ix + 1];
          const v3 = field[(iy + 1) * W + ix];
          const c0 = v0 >= lv ? 1 : 0;
          const c1 = v1 >= lv ? 1 : 0;
          const c2 = v2 >= lv ? 1 : 0;
          const c3 = v3 >= lv ? 1 : 0;
          const mask = c0 | (c1 << 1) | (c2 << 2) | (c3 << 3);
          if (mask === 0 || mask === 15) continue;

          const x0 = minX + ix * dxW;
          const nodes = [];
          if (c0 !== c1) nodes.push({ pt: [x0 + interp(v0, v1) * dxW, z0], k: `H:${ix},${iy}` });
          if (c1 !== c2) nodes.push({ pt: [x0 + dxW, z0 + interp(v1, v2) * dzW], k: `V:${ix + 1},${iy}` });
          if (c2 !== c3) nodes.push({ pt: [x0 + (1 - interp(v2, v3)) * dxW, z0 + dzW], k: `H:${ix},${iy + 1}` });
          if (c3 !== c0) nodes.push({ pt: [x0, z0 + (1 - interp(v3, v0)) * dzW], k: `V:${ix},${iy}` });
          if (nodes.length === 2) {
            addEdge(nodes[0], nodes[1]);
          } else if (nodes.length === 4) {
            const centerHigh = (v0 + v1 + v2 + v3) * 0.25 >= lv;
            if ((mask === 5 && centerHigh) || (mask === 10 && !centerHigh)) {
              addEdge(nodes[0], nodes[3]);
              addEdge(nodes[1], nodes[2]);
            } else {
              addEdge(nodes[0], nodes[1]);
              addEdge(nodes[2], nodes[3]);
            }
          }
        }
      }

      // Costura segmentos usando chaves topológicas exatas de aresta (garante 100% de loops fechados!)
      const used = new Uint8Array(segs.length);
      const fillPath = new Path2D();
      const strokePath = new Path2D();

      for (let si = 0; si < segs.length; si++) {
        if (used[si]) continue;
        used[si] = 1;
        const chain = [segs[si][0].pt, segs[si][1].pt];
        const startKey = segs[si][0].k;
        let curKey = segs[si][1].k;
        let closed = false;

        while (true) {
          if (curKey === startKey && chain.length > 3) { closed = true; chain.pop(); break; }
          const list = adj.get(curKey);
          let nextEdge = null;
          if (list) {
            for (let li = 0; li < list.length; li++) {
              if (!used[list[li].id]) { nextEdge = list[li]; break; }
            }
          }
          if (!nextEdge) break;
          used[nextEdge.id] = 1;
          chain.push(nextEdge.other.pt);
          curKey = nextEdge.other.k;
        }
        if (chain.length < 4) continue;

        const smooth = chaikinSmooth(chain, closed);
        if (closed) {
          this._addRing(fillPath, smooth, true);
          this._addRing(strokePath, smooth, true);
        } else {
          this._addRing(strokePath, smooth, false);
        }
      }
      bands.push({ lv, major: cfg.major, fillPath, strokePath });
    }
    return bands;
  }

  _drawBuildings25D(ctx, camera, state, T, zoom, vis) {
    // Transição suave da altura entre zoom 0.45 e 0.72 para não dar "salto" brusco
    const zoomBlend = Math.min(1, (zoom - 0.45) / 0.27);
    const heightScale = (state.view.heightScale3D ?? 1.15) * zoomBlend;
    const persp = 0.0022 * heightScale; // paralaxe radial a partir do centro da câmera
    const tiltX = 0.16 * heightScale;   // leve deslocamento Leste
    const tiltY = -0.62 * heightScale;  // elevação vertical 2.5D (para o Norte na tela)

    // Margem expandida para que prédios altos logo abaixo da tela ainda projetem seus telhados visivelmente
    const pad = 110 / zoom + 60;
    const minX = vis.minX - pad;
    const maxX = vis.maxX + pad;
    const minY = vis.minY - pad;
    const maxY = vis.maxY + pad;

    const cs = this._buildingCellSize;
    const gx0 = Math.floor(minX / cs);
    const gx1 = Math.floor(maxX / cs);
    const gy0 = Math.floor(minY / cs);
    const gy1 = Math.floor(maxY / cs);

    // Ponto de foco efetivo para ordenação back-to-front matematicamente consistente com a projeção radial+tilt
    const focusX = camera.x - tiltX / (persp || 0.001);
    const focusY = camera.y - tiltY / (persp || 0.001);

    const registered = state.world.buildings || {};
    const kindMap = Object.create(null);
    for (const k of (state.world.buildingKinds || [])) kindMap[k.id] = k;
    const filter = state.view.buildingFilter || 'all';
    const roofMode = state.view.roofMode || 'realistic';

    const seen = new Set();
    const items = [];

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const cell = this._buildingGrid.get(gx + ',' + gy);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const geo = cell[i];
          if (seen.has(geo.id)) continue;
          if (geo.bounds.maxX < minX || geo.bounds.minX > maxX ||
              geo.bounds.maxY < minY || geo.bounds.minY > maxY) continue;
          seen.add(geo.id);

          const bData = registered[geo.id] || null;
          const floors = this._getBuildingFloors(geo.id, bData, geo);
          const h = floors * 3.8; // altura em unidades de mundo

          const dx = geo.centroid[0] - focusX;
          const dy = geo.centroid[1] - focusY;
          const distSq = dx * dx + dy * dy;

          items.push({ geo, bData, floors, h, distSq });
        }
      }
    }

    // Painter's Algorithm: mais distantes primeiro, mais próximos por cima!
    items.sort((a, b) => b.distSq - a.distSq);

    const isNight = this.theme === 'night';
    const isParchment = this.theme === 'parchment';
    const baseWallRgb = isNight ? [42, 56, 78] : (isParchment ? [232, 220, 198] : [236, 239, 244]);
    const strokeW = Math.min(1.4, 0.95 / zoom);

    // 1º passe: sombras projetadas no chão (SE)
    ctx.save();
    ctx.fillStyle = isNight ? 'rgba(0, 0, 0, 0.42)' : 'rgba(25, 22, 18, 0.16)';
    for (let i = 0; i < items.length; i++) {
      const { geo, h } = items[i];
      const shX = h * 0.42 * heightScale;
      const shY = h * 0.34 * heightScale;
      const ring = geo.ring;
      ctx.beginPath();
      ctx.moveTo(ring[0][0] + shX, ring[0][1] + shY);
      for (let k = 1; k < ring.length; k++) {
        ctx.lineTo(ring[k][0] + shX, ring[k][1] + shY);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 2º passe: paredes extrudadas + telhados elevados (back-to-front)
    for (let i = 0; i < items.length; i++) {
      const { geo, bData, floors, h } = items[i];
      const ring = geo.ring;
      const n = ring.length;
      if (n < 3) continue;

      const isSelected = state.selected && state.selected.type === 'building' && state.selected.id === geo.id;
      const isHovered = state.hover && state.hover.type === 'building' && state.hover.id === geo.id;

      // Determina cor do telhado (Nórdicos realistas por padrão, ou Cores por Tipo de imóvel)
      let roofColor = T.buildingFill;
      let nordicPal = null;
      let isVisibleReg = false;
      if (state.view.showBuildings && bData && (!bData.secret || state.isAdmin)) {
        let passFilter = true;
        if (filter !== 'all') {
          if (filter === 'for_sale') passFilter = (bData.kind === 'for_sale' || /venda|alug/i.test(bData.status || ''));
          else passFilter = (bData.kind === filter);
        }
        if (passFilter) {
          if (roofMode === 'realistic') {
            nordicPal = this._getNordicRoofStyle(geo, bData);
            roofColor = nordicPal.roof;
            isVisibleReg = true;
          } else {
            const km = kindMap[bData.kind];
            if (km) {
              roofColor = km.color;
              isVisibleReg = true;
            }
          }
        }
      }

      // Calcula vértices elevados do telhado (projeção radial + elevação 2.5D)
      const topPts = new Array(n);
      const hPersp = h * persp;
      const hTiltX = h * tiltX;
      const hTiltY = h * tiltY;
      for (let k = 0; k < n; k++) {
        const x = ring[k][0];
        const y = ring[k][1];
        topPts[k] = [
          x + (x - camera.x) * hPersp + hTiltX,
          y + (y - camera.y) * hPersp + hTiltY
        ];
      }

      // Cor real da fachada nórdica (no modo Nórdicos) ou mistura sutil da categoria (no modo Tipos)
      let wr, wg, wb;
      if (nordicPal) {
        const wRgb = this._hexToRgbArr(nordicPal.wall);
        if (isNight) {
          wr = baseWallRgb[0] * 0.58 + wRgb[0] * 0.42;
          wg = baseWallRgb[1] * 0.58 + wRgb[1] * 0.42;
          wb = baseWallRgb[2] * 0.58 + wRgb[2] * 0.42;
        } else {
          wr = wRgb[0];
          wg = wRgb[1];
          wb = wRgb[2];
        }
      } else {
        const rRgb = isVisibleReg ? this._hexToRgbArr(roofColor) : baseWallRgb;
        const wallMix = isVisibleReg ? (isNight ? 0.34 : 0.22) : 0;
        wr = baseWallRgb[0] * (1 - wallMix) + rRgb[0] * wallMix;
        wg = baseWallRgb[1] * (1 - wallMix) + rRgb[1] * wallMix;
        wb = baseWallRgb[2] * (1 - wallMix) + rRgb[2] * wallMix;
      }

      // Determina orientação exata (CW vs CCW) do polígono inteiro (perfeito inclusive para prédios em L ou com pátio!)
      let signedA = 0;
      for (let k = 0; k < n; k++) {
        const p1 = ring[k], p2 = ring[(k + 1) % n];
        signedA += p1[0] * p2[1] - p2[0] * p1[1];
      }
      // Em coords de tela (+Y baixo), ring CW tem signedA > 0 e sua normal externa é (ey, -ex); se CCW, inverte sinal
      const polySign = signedA >= 0 ? 1 : -1;

      // Desenha apenas faces de parede voltadas para a câmera
      for (let k = 0; k < n; k++) {
        const next = (k + 1) % n;
        const a = ring[k];
        const b = ring[next];
        const aT = topPts[k];
        const bT = topPts[next];

        const ex = b[0] - a[0];
        const ey = b[1] - a[1];
        const elen = Math.hypot(ex, ey);
        if (elen < 0.2) continue;

        const nx = (ey / elen) * polySign;
        const ny = (-ex / elen) * polySign;
        const midX = (a[0] + b[0]) * 0.5;
        const midY = (a[1] + b[1]) * 0.5;
        // Só desenha faces cuja normal externa aponta em direção ao foco da câmera
        if (nx * (midX - focusX) + ny * (midY - focusY) > 0) continue;

        const sunDot = nx * 0.55 + ny * 0.83;
        const shade = isNight
          ? (0.62 + 0.32 * ((sunDot + 1) * 0.5))
          : (0.72 + 0.28 * ((sunDot + 1) * 0.5));

        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.lineTo(bT[0], bT[1]);
        ctx.lineTo(aT[0], aT[1]);
        ctx.closePath();

        ctx.fillStyle = `rgb(${Math.round(wr * shade)},${Math.round(wg * shade)},${Math.round(wb * shade)})`;
        ctx.fill();

        // Faixas sutis de janelas iluminadas à noite em edifícios altos ou quando zoomed in!
        if (isNight && zoom >= 1.1 && floors >= 3 && elen * zoom >= 16) {
          ctx.strokeStyle = 'rgba(253, 224, 71, 0.32)';
          ctx.lineWidth = Math.max(0.7, 1.1 / zoom);
          const bands = Math.min(6, Math.floor(floors));
          for (let fl = 1; fl < bands; fl++) {
            const t = fl / bands;
            const lx1 = a[0] + (aT[0] - a[0]) * t;
            const ly1 = a[1] + (aT[1] - a[1]) * t;
            const lx2 = b[0] + (bT[0] - b[0]) * t;
            const ly2 = b[1] + (bT[1] - b[1]) * t;
            ctx.beginPath();
            ctx.moveTo(lx1 + (lx2 - lx1) * 0.14, ly1 + (ly2 - ly1) * 0.14);
            ctx.lineTo(lx1 + (lx2 - lx1) * 0.86, ly1 + (ly2 - ly1) * 0.86);
            ctx.stroke();
          }
        }

        ctx.strokeStyle = isNight ? 'rgba(15,23,42,0.55)' : 'rgba(40,34,28,0.28)';
        ctx.lineWidth = strokeW * 0.85;
        ctx.stroke();
      }

      // Desenha o telhado elevado no topo do prisma!
      ctx.beginPath();
      ctx.moveTo(topPts[0][0], topPts[0][1]);
      for (let k = 1; k < n; k++) ctx.lineTo(topPts[k][0], topPts[k][1]);
      ctx.closePath();

      if (isSelected || isHovered) {
        ctx.save();
        ctx.shadowColor = isVisibleReg ? roofColor : '#2563eb';
        ctx.shadowBlur = isSelected ? 14 : 8;
        ctx.fillStyle = isVisibleReg ? roofColor : (isSelected ? '#3b82f6' : '#f59e0b');
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = isSelected ? '#ffffff' : '#0f172a';
        ctx.lineWidth = (isSelected ? 2.8 : 2) / zoom;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.fillStyle = roofColor;
        ctx.fill();
        ctx.strokeStyle = (bData && bData.secret && state.isAdmin)
          ? '#fde047'
          : (isNight ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.34)');
        ctx.lineWidth = strokeW;
        ctx.stroke();
      }
    }
  }

  _drawHighlightedBuildings(ctx, state, T, zoom, visibleTiles) {
    const registered = state.world.buildings || {};
    const kindMap = {};
    for (const k of (state.world.buildingKinds || [])) kindMap[k.id] = k;

    // 1. Pinta todos os prédios cadastrados visíveis em lote (por tile e por categoria => 60 FPS mesmo com 24.487 imóveis!)
    if (state.view.showBuildings) {
      this._ensureBuildingKindTileCache(state);
      const tiles = visibleTiles || Array.from(this._buildingTiles.values());
      const strokeW = Math.min(1.6, 1.15 / zoom);

      for (let i = 0; i < tiles.length; i++) {
        const tile = tiles[i];
        if (!tile.kindPaths) continue;
        for (const fillColor of Object.keys(tile.kindPaths)) {
          const kp = tile.kindPaths[fillColor];
          ctx.fillStyle = fillColor;
          ctx.fill(kp);
          if (zoom > 0.52) {
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.32)';
            ctx.lineWidth = strokeW;
            ctx.stroke(kp);
          }
        }
        if (tile.secretPaths && state.isAdmin) {
          ctx.save();
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 2 / zoom;
          ctx.setLineDash([4 / zoom, 3 / zoom]);
          ctx.stroke(tile.secretPaths);
          ctx.restore();
        }
      }
    }

    // 2. Destaque nítido do prédio em hover ou selecionado (cadastrado ou não)
    const roofMode = state.view.roofMode || 'realistic';
    const activeIds = [];
    if (state.hover && state.hover.type === 'building') {
      activeIds.push({ id: state.hover.id, isSelected: false });
    }
    if (state.selected && state.selected.type === 'building') {
      activeIds.push({ id: state.selected.id, isSelected: true });
    }
    for (const item of activeIds) {
      const geo = this.buildingsById[item.id];
      if (!geo) continue;
      const geoPath = this.getBuildingPath(geo);
      const bData = registered[item.id];
      const isVisibleReg = bData && (!bData.secret || state.isAdmin);
      const km = isVisibleReg ? (kindMap[bData.kind] || { color: '#3b82f6' }) : null;
      const activeFill = isVisibleReg
        ? (roofMode === 'realistic' ? this._getNordicRoofStyle(geo, bData).roof : (km ? km.color : '#3b82f6'))
        : null;

      ctx.save();
      if (isVisibleReg && activeFill) {
        ctx.shadowColor = activeFill;
        ctx.shadowBlur = item.isSelected ? 14 : 8;
        ctx.fillStyle = activeFill;
        ctx.fill(geoPath);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = item.isSelected ? '#ffffff' : 'rgba(15, 23, 42, 0.92)';
        ctx.lineWidth = (item.isSelected ? 3.2 : 2.2) / zoom;
        ctx.stroke(geoPath);
      } else {
        ctx.fillStyle = item.isSelected ? 'rgba(37, 99, 235, 0.45)' : 'rgba(245, 158, 11, 0.42)';
        ctx.fill(geoPath);
        ctx.strokeStyle = item.isSelected ? '#2563eb' : '#d97706';
        ctx.lineWidth = 2.4 / zoom;
        ctx.stroke(geoPath);
      }
      ctx.restore();
    }
  }

  _drawNativeBuildingNumbers(ctx, camera, state, T, dpr) {
    // Em mapas densos (24k+ imóveis), os números nativos + nomes são desenhados de forma unificada e sem sobreposição em _drawBuildingBadgesScreenSpace
    if (state.view.showBuildings && state.world.buildings && Object.keys(state.world.buildings).length > 500) {
      return;
    }
    if (camera.zoom < 2.1) return;

    const vis = camera.getVisibleWorldBounds();
    const cs = this._buildingCellSize;
    const gx0 = Math.floor(vis.minX / cs);
    const gx1 = Math.floor(vis.maxX / cs);
    const gy0 = Math.floor(vis.minY / cs);
    const gy1 = Math.floor(vis.maxY / cs);

    const registered = (state.view.showBuildings && state.world.buildings) ? state.world.buildings : {};
    const seen = new Set();

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "600 10px 'Inter', system-ui, sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.4;

    const alpha = Math.min(0.82, (camera.zoom - 2.0) * 0.75);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = T.pinLabelHalo;
    ctx.fillStyle = T.pinLabel;

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const cell = this._buildingGrid.get(gx + ',' + gy);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          if (seen.has(b.id)) continue;
          seen.add(b.id);

          const regData = registered[b.id];
          if (regData && (!regData.secret || state.isAdmin)) continue;

          if (b.centroid[0] < vis.minX || b.centroid[0] > vis.maxX ||
              b.centroid[1] < vis.minY || b.centroid[1] > vis.maxY) continue;

          const screenW = (b.bounds.maxX - b.bounds.minX) * camera.zoom;
          if (screenW < 18) continue;

          const [sx, sy] = camera.worldToScreen(b.centroid[0], b.centroid[1]);
          const txt = String(b.number);
          ctx.strokeText(txt, sx, sy);
          ctx.fillText(txt, sx, sy);
        }
      }
    }

    ctx.restore();
  }

  _drawBuildingBadgesScreenSpace(ctx, camera, state, T, dpr) {
    const registered = state.world.buildings || {};
    const filter = state.view.buildingFilter || 'all';
    const zoom = camera.zoom;

    // Usa o grid espacial da viewport para consultar APENAS prédios visíveis na tela (instantâneo em 24.487 prédios!)
    const vis = camera.getVisibleWorldBounds();
    const cs = this._buildingCellSize;
    const gx0 = Math.floor(vis.minX / cs);
    const gx1 = Math.floor(vis.maxX / cs);
    const gy0 = Math.floor(vis.minY / cs);
    const gy1 = Math.floor(vis.maxY / cs);

    const candidates = [];
    const seen = new Set();

    // Sempre inclui hover e selecionado
    const priorityIds = [];
    if (state.selected && state.selected.type === 'building') priorityIds.push(state.selected.id);
    if (state.hover && state.hover.type === 'building') priorityIds.push(state.hover.id);
    for (const pid of priorityIds) {
      const geo = this.buildingsById[pid];
      if (geo && !seen.has(pid)) {
        seen.add(pid);
        candidates.push({ geo, data: registered[pid] || null, prio: 100 });
      }
    }

    // Só varre a tela quando o zoom permite ler marcos (zoom >= 0.7) ou nomes/números (zoom >= 1.75)
    if (zoom >= 0.7) {
      const maxCells = 900;
      const cellCount = (gx1 - gx0 + 1) * (gy1 - gy0 + 1);
      if (cellCount <= maxCells) {
        for (let gx = gx0; gx <= gx1; gx++) {
          for (let gy = gy0; gy <= gy1; gy++) {
            const cell = this._buildingGrid.get(gx + ',' + gy);
            if (!cell) continue;
            for (let i = 0; i < cell.length; i++) {
              const geo = cell[i];
              if (seen.has(geo.id)) continue;
              if (geo.centroid[0] < vis.minX || geo.centroid[0] > vis.maxX ||
                  geo.centroid[1] < vis.minY || geo.centroid[1] > vis.maxY) continue;
              seen.add(geo.id);

              const bData = registered[geo.id];
              if (!bData) {
                if (zoom >= 2.2) candidates.push({ geo, data: null, prio: 1 });
                continue;
              }
              if (bData.secret && !state.isAdmin) continue;
              if (filter !== 'all') {
                if (filter === 'for_sale') {
                  if (bData.kind !== 'for_sale' && !/venda|alug/i.test(bData.status || '')) continue;
                } else if (bData.kind !== filter) {
                  continue;
                }
              }

              if (bData.notable) {
                candidates.push({ geo, data: bData, prio: 80 });
              } else if (zoom >= 1.85 && bData.name) {
                candidates.push({ geo, data: bData, prio: 40 });
              } else if (zoom >= 2.25) {
                candidates.push({ geo, data: bData, prio: 10 });
              }
            }
          }
        }
      }
    }

    if (!candidates.length) return;
    candidates.sort((a, b) => b.prio - a.prio);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const placedBoxes = [];
    const maxW = this.canvas.width / dpr;
    const maxH = this.canvas.height / dpr;

    const use25D = Boolean(state.view.is3D) && zoom >= 0.45;
    const zoomBlend = use25D ? Math.min(1, (zoom - 0.45) / 0.27) : 0;
    const hScale = (state.view.heightScale3D ?? 1.15) * zoomBlend;
    const persp = 0.0022 * hScale;
    const tiltX = 0.16 * hScale;
    const tiltY = -0.62 * hScale;

    for (let i = 0; i < candidates.length; i++) {
      const { geo, data, prio } = candidates[i];
      let wx = geo.centroid[0], wy = geo.centroid[1];
      if (use25D) {
        const h = this._getBuildingFloors(geo.id, data, geo) * 3.8;
        wx = wx + (wx - camera.x) * (h * persp) + h * tiltX;
        wy = wy + (wy - camera.y) * (h * persp) + h * tiltY;
      }
      const [sx, sy] = camera.worldToScreen(wx, wy);
      if (sx < -40 || sy < -20 || sx > maxW + 40 || sy > maxH + 20) continue;

      const isPrio = prio >= 80;
      const hasName = data && data.name && data.name.trim().length > 0;
      const label = hasName ? `#${geo.number} · ${data.name}` : `#${geo.number}`;
      const fontSize = isPrio ? 11.5 : (hasName ? 10.5 : 9.5);

      ctx.font = `${isPrio ? '700' : '600'} ${fontSize}px 'Inter', system-ui, sans-serif`;
      const tw = ctx.measureText(label).width;
      const box = { x1: sx - tw / 2 - 4, y1: sy - 8, x2: sx + tw / 2 + 4, y2: sy + 8 };

      // Evita sobreposição visual de rótulos (exceto item selecionado/hover)
      if (prio < 100) {
        let collides = false;
        for (let j = 0; j < placedBoxes.length; j++) {
          const b = placedBoxes[j];
          if (!(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)) {
            collides = true;
            break;
          }
        }
        if (collides) continue;
      }
      placedBoxes.push(box);

      ctx.globalAlpha = isPrio ? 1 : (hasName ? 0.94 : 0.78);
      ctx.lineWidth = isPrio ? 3.5 : 2.8;
      ctx.strokeStyle = T.pinLabelHalo;
      ctx.strokeText(label, sx, sy);
      ctx.fillStyle = T.pinLabel;
      ctx.fillText(label, sx, sy);

      if (placedBoxes.length >= 110) break;
    }

    ctx.restore();
  }

  _drawDistrictOverlaysAndBorders(ctx, state, T, zoom) {
    const activeOverlay = state.view.activeOverlayId
      ? state.world.overlays.find(o => o.id === state.view.activeOverlayId)
      : null;
    const opacity = state.view.overlayOpacity ?? 0.45;

    for (const d of this.districts) {
      const data = state.world.districts[d.id] || {};
      const isHovered = state.hover && state.hover.type === 'district' && state.hover.id === d.id;
      const isSelected = state.selected && state.selected.type === 'district' && state.selected.id === d.id;

      if (activeOverlay) {
        const val = (data.metrics && typeof data.metrics[activeOverlay.id] === 'number')
          ? data.metrics[activeOverlay.id]
          : 50;
        const t = val / 100;
        const fillAlpha = isSelected ? Math.min(0.75, opacity + 0.18) : (isHovered ? Math.min(0.7, opacity + 0.1) : opacity);
        ctx.fillStyle = EmelleGeo.interpolateColor(t, activeOverlay.palette, fillAlpha);
        ctx.fill(d.path);
      } else if (isSelected || (isHovered && state.view.showDistricts)) {
        ctx.fillStyle = isSelected ? 'rgba(59, 130, 246, 0.18)' : T.districtHoverFill;
        ctx.fill(d.path);
      }

      if (state.view.showDistricts || activeOverlay || isSelected) {
        ctx.save();
        ctx.strokeStyle = isSelected ? '#2563eb' : (activeOverlay ? 'rgba(15, 23, 42, 0.52)' : T.districtBorder);
        ctx.lineWidth = (isSelected ? 3.2 : 1.8) / zoom;
        if (!isSelected && !activeOverlay) {
          ctx.setLineDash([7 / zoom, 5 / zoom]);
        }
        ctx.stroke(d.path);
        ctx.restore();
      }
    }
  }

  _drawDistrictLabels(ctx, state, T, zoom) {
    const activeOverlay = state.view.activeOverlayId
      ? state.world.overlays.find(o => o.id === state.view.activeOverlayId)
      : null;

    // Suaviza opacidade do nome do distrito quando dá zoom profundo (estilo Google Maps)
    const labelAlpha = zoom > 1.7 ? Math.max(0.24, 1 - (zoom - 1.7) / 2.2) : 1;

    ctx.save();
    ctx.globalAlpha = labelAlpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const fontSize = Math.max(10, Math.min(16, 12.5 + zoom * 1.4)) / zoom;
    const fontFamily = this.theme === 'parchment'
      ? "'Cinzel', 'Georgia', serif"
      : "'Inter', system-ui, sans-serif";

    for (const d of this.districts) {
      const data = state.world.districts[d.id] || {};
      const label = (data.displayName || d.rawName).toUpperCase();
      const [cx, cy] = d.centroid;

      ctx.font = `700 ${fontSize}px ${fontFamily}`;
      ctx.lineWidth = 4 / zoom;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = T.districtLabelHalo;
      ctx.strokeText(label, cx, cy);
      ctx.fillStyle = T.districtLabel;
      ctx.fillText(label, cx, cy);

      // Se houver camada temática ativa, mostra o badge numérico abaixo do nome
      if (activeOverlay) {
        const val = (data.metrics && typeof data.metrics[activeOverlay.id] === 'number')
          ? data.metrics[activeOverlay.id]
          : 50;
        const badgeText = `${activeOverlay.icon || ''} ${val}${activeOverlay.unit || ''}`.trim();
        const bFont = (11.5) / zoom;
        ctx.font = `700 ${bFont}px 'Inter', system-ui, sans-serif`;
        const tw = ctx.measureText(badgeText).width;
        const padX = 7 / zoom;
        const bh = 18 / zoom;
        const bw = tw + padX * 2;
        const by = cy + fontSize * 1.15;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
        this._roundRect(ctx, cx - bw / 2, by - bh / 2, bw, bh, 9 / zoom);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(badgeText, cx, by + 0.5 / zoom);
      }
    }
    ctx.restore();
  }

  _getStreetPoints(st) {
    if (st.points && st.points.length >= 2) return st.points;
    if (st.baseRoadIndex !== null && st.baseRoadIndex !== undefined && this.baseRoads[st.baseRoadIndex]) {
      return this.baseRoads[st.baseRoadIndex].points;
    }
    return null;
  }

  _drawCustomStreetsGeometry(ctx, state, T, zoom) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const st of state.world.streets) {
      if (!st.points || st.points.length < 2 || st.type === 'bridge') continue;
      if (state.streetEdit && state.streetEdit.streetId === st.id) continue;
      if (st.type === 'alley' && zoom < 0.7) continue;
      const w = st.type === 'avenue' ? 6.8 : (st.type === 'alley' ? 2.6 : 4.4);
      ctx.beginPath();
      this._addRing(ctx, st.points, false);
      ctx.strokeStyle = T.customRoadCasing;
      ctx.lineWidth = w + 1.8;
      ctx.stroke();
      ctx.strokeStyle = T.customRoadFill;
      ctx.lineWidth = w;
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawBridgesGeometry(ctx, state, T, zoom) {
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    for (const st of state.world.streets) {
      if (st.type !== 'bridge' || !st.points || st.points.length < 2) continue;
      if (state.streetEdit && state.streetEdit.streetId === st.id) continue;
      ctx.beginPath();
      this._addRing(ctx, st.points, false);
      // Parapeito / borda estrutural da ponte ou cais
      ctx.strokeStyle = this.theme === 'night' ? '#94a3b8' : '#57534e';
      ctx.lineWidth = 10.5;
      ctx.stroke();
      // Tabuleiro central da ponte
      ctx.strokeStyle = this.theme === 'night' ? '#475569' : '#f5f0e6';
      ctx.lineWidth = 6.8;
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawAdminStreetGuides(ctx, state, zoom) {
    // Mostra um traço sutil das vias já criadas apenas enquanto o gestor está traçando/editando ruas (para não repetir vias)
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const colors = { avenue: 'rgba(245, 158, 11, 0.55)', street: 'rgba(217, 119, 6, 0.45)', alley: 'rgba(180, 83, 9, 0.4)', bridge: 'rgba(2, 132, 199, 0.6)' };
    for (const st of state.world.streets) {
      if (state.streetEdit && state.streetEdit.streetId === st.id) continue;
      const pts = this._getStreetPoints(st);
      if (!pts || pts.length < 2) continue;
      ctx.beginPath();
      this._addRing(ctx, pts, false);
      ctx.strokeStyle = colors[st.type] || 'rgba(245, 158, 11, 0.45)';
      ctx.lineWidth = (st.type === 'avenue' ? 4.5 : (st.type === 'alley' ? 2.5 : 3.5)) / zoom;
      ctx.setLineDash([7 / zoom, 5 / zoom]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawStreetHighlights(ctx, state, zoom) {
    for (const st of state.world.streets) {
      if (state.streetEdit && state.streetEdit.streetId === st.id) continue;
      const isSelected = state.selected && state.selected.type === 'street' && state.selected.id === st.id;
      const isHovered = state.hover && state.hover.type === 'street' && state.hover.id === st.id;
      if (!isSelected && !isHovered) continue;
      const pts = this._getStreetPoints(st);
      if (!pts || pts.length < 2) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      this._addRing(ctx, pts, false);
      ctx.strokeStyle = isSelected ? 'rgba(245, 158, 11, 0.72)' : 'rgba(245, 158, 11, 0.4)';
      ctx.lineWidth = Math.max(10, 12 / zoom);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawStreetLabels(ctx, state, T, zoom) {
    // Hierarquia estilo Google Maps + anti-colisão em espaço de tela para as 142+ vias
    const prioMap = { avenue: 4, bridge: 3, street: 2, alley: 1 };
    const ordered = state.world.streets.slice().sort((a, b) => (prioMap[b.type] || 1) - (prioMap[a.type] || 1));
    const placed = [];

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const st of ordered) {
      if (!st.name) continue;
      if (st.type === 'alley' && zoom < 1.55) continue;
      if (st.type === 'street' && zoom < 0.78) continue;
      if (st.type === 'bridge' && zoom < 0.45) continue;
      if (st.type === 'avenue' && zoom < 0.28) continue;

      const pts = this._getStreetPoints(st);
      if (!pts || pts.length < 2) continue;

      const totalLen = EmelleGeo.polylineLength(pts);
      const pxFont = st.type === 'avenue' ? 11.5 : (st.type === 'bridge' ? 10.5 : (st.type === 'alley' ? 9.5 : 10.2));
      const worldFont = pxFont / zoom;
      ctx.font = `${st.type === 'avenue' || st.type === 'bridge' ? '700' : '600'} ${worldFont}px 'Inter', system-ui, sans-serif`;

      const textWidthWorld = ctx.measureText(st.name).width;
      if (st.type !== 'bridge' && totalLen < textWidthWorld * 0.52) continue;

      let sampleDist = totalLen * 0.5;
      if (st.baseRoadIndex !== null && st.baseRoadIndex !== undefined) {
        sampleDist = Math.min(totalLen * 0.36, 760);
      }
      const sample = EmelleGeo.samplePolyline(pts, sampleDist);
      if (!sample) continue;

      let angle = sample.angle;
      if (angle > Math.PI / 2 || angle < -Math.PI / 2) {
        angle += Math.PI;
      }

      // Anti-colisão real considerando a rotação do texto ao longo da via (evita sobreposição em vias verticais!)
      const halfW = (textWidthWorld * 0.54) + (10 / zoom);
      const halfH = (pxFont * 0.78) / zoom;
      const ca = Math.abs(Math.cos(angle));
      const sa = Math.abs(Math.sin(angle));
      const extX = ca * halfW + sa * halfH;
      const extY = sa * halfW + ca * halfH;
      const box = { x1: sample.x - extX, y1: sample.y - extY, x2: sample.x + extX, y2: sample.y + extY };
      let overlaps = false;
      for (let j = 0; j < placed.length; j++) {
        const b = placed[j];
        if (!(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      placed.push(box);

      ctx.save();
      ctx.translate(sample.x, sample.y);
      ctx.rotate(angle);
      ctx.lineWidth = 3.4 / zoom;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = T.streetLabelHalo;
      ctx.strokeText(st.name, 0, 0);
      ctx.fillStyle = st.type === 'bridge' ? (this.theme === 'night' ? '#7dd3fc' : '#0369a1') : T.streetLabel;
      ctx.fillText(st.name, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  _drawTransitLines(ctx, state, zoom) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const line of state.world.transitLines) {
      if (line.visible === false || !line.points || line.points.length < 2) continue;
      const isSelected = state.selected && state.selected.type === 'transit' && state.selected.id === line.id;
      const isHovered = state.hover && state.hover.type === 'transit' && state.hover.id === line.id;

      const coreW = (isSelected ? 5.5 : (isHovered ? 4.8 : 3.8)) / zoom;

      // Casing branco/escuro para contraste estilo metrô/Google Transit
      ctx.beginPath();
      this._addRing(ctx, line.points, false);
      ctx.setLineDash([]);
      ctx.strokeStyle = this.theme === 'night' ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.92)';
      ctx.lineWidth = coreW + 3.2 / zoom;
      ctx.stroke();

      // Linha colorida principal
      ctx.beginPath();
      this._addRing(ctx, line.points, false);
      if (line.style === 'dashed' || line.mode === 'ferry') {
        ctx.setLineDash([10 / zoom, 7 / zoom]);
      } else {
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = line.color || '#e11d48';
      ctx.lineWidth = coreW;
      ctx.stroke();

      // Estações / paradas
      ctx.setLineDash([]);
      const stopR = (isSelected ? 6.5 : 5.2) / zoom;
      if (line.stops) {
        for (const stop of line.stops) {
          ctx.beginPath();
          ctx.arc(stop.x, stop.y, stopR, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.lineWidth = 2.6 / zoom;
          ctx.strokeStyle = line.color || '#e11d48';
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  _drawTransitStopLabelsScreenSpace(ctx, camera, state, T, dpr) {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "600 10.5px 'Inter', system-ui, sans-serif";
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const line of state.world.transitLines) {
      if (line.visible === false || !line.stops) continue;
      for (const stop of line.stops) {
        if (!stop.name) continue;
        const [sx, sy] = camera.worldToScreen(stop.x, stop.y);
        const text = `${line.code ? line.code + ' · ' : ''}${stop.name}`;
        const tw = ctx.measureText(text).width;
        const bx = sx + 10;
        const by = sy + 14;

        ctx.fillStyle = this.theme === 'night' ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.92)';
        ctx.strokeStyle = line.color || '#e11d48';
        ctx.lineWidth = 1.4;
        this._roundRect(ctx, bx, by - 9, tw + 12, 18, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = this.theme === 'night' ? '#f8fafc' : '#0f172a';
        ctx.fillText(text, bx + 6, by + 0.5);
      }
    }
    ctx.restore();
  }

  _drawPoisScreenSpace(ctx, camera, state, T, dpr) {
    const catMap = {};
    for (const c of state.world.poiCategories) catMap[c.id] = c;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const visiblePois = state.world.pois.filter(p => {
      if (p.secret && !state.isAdmin) return false;
      if (state.view.poiCategoryFilter && state.view.poiCategoryFilter !== 'all' && p.category !== state.view.poiCategoryFilter) {
        return false;
      }
      return true;
    });

    for (const poi of visiblePois) {
      const [sx, sy] = camera.worldToScreen(poi.x, poi.y);
      if (sx < -60 || sy < -60 || sx > this.canvas.width / dpr + 60 || sy > this.canvas.height / dpr + 60) continue;

      const cat = catMap[poi.category] || { color: '#b45309', icon: '★' };
      const isSelected = state.selected && state.selected.type === 'poi' && state.selected.id === poi.id;
      const isHovered = state.hover && state.hover.type === 'poi' && state.hover.id === poi.id;
      const scale = isSelected ? 1.2 : (isHovered ? 1.12 : 1);

      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(scale, scale);

      // Sombra no chão
      ctx.beginPath();
      ctx.ellipse(0, 1, 7, 3, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fill();

      // Forma de pin (gota estilo Google Maps)
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-9, -10, -14, -17, -14, -23);
      ctx.arc(0, -23, 14, Math.PI, 0, false);
      ctx.bezierCurveTo(14, -17, 9, -10, 0, 0);
      ctx.closePath();

      ctx.fillStyle = cat.color;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.6 : 1.8;
      ctx.strokeStyle = poi.secret ? '#fde047' : '#ffffff';
      if (poi.secret) ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Ícone central
      ctx.font = "13px 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(cat.icon || '★', 0, -22.5);

      // Emblema de segredo (só aparece para o Mestre)
      if (poi.secret) {
        ctx.beginPath();
        ctx.arc(10, -33, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.font = "9px sans-serif";
        ctx.fillStyle = '#fde047';
        ctx.fillText('👁', 10, -32.5);
      }

      ctx.restore();

      // Rótulo do POI
      if (camera.zoom >= 0.42 || isSelected || isHovered) {
        ctx.font = `${isSelected ? '700' : '600'} 11.5px 'Inter', system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineWidth = 3.5;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = T.pinLabelHalo;
        ctx.strokeText(poi.name, sx, sy + 5);
        ctx.fillStyle = T.pinLabel;
        ctx.fillText(poi.name, sx, sy + 5);
      }
    }

    ctx.restore();
  }

  _drawActiveDraft(ctx, state, zoom) {
    // Rascunho de rua ou linha de transporte
    if (state.draft && state.draft.points && state.draft.points.length > 0) {
      const pts = state.draft.points;
      const color = state.draft.color || (state.draft.kind === 'street' ? '#f59e0b' : '#e11d48');

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (pts.length >= 2) {
        ctx.beginPath();
        this._addRing(ctx, pts, false);
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 8 / zoom;
        ctx.stroke();

        ctx.strokeStyle = color;
        ctx.lineWidth = 4.5 / zoom;
        ctx.stroke();
      }

      // Rubberband até o cursor
      if (state.cursorWorld) {
        const last = pts[pts.length - 1];
        ctx.beginPath();
        ctx.moveTo(last[0], last[1]);
        ctx.lineTo(state.cursorWorld[0], state.cursorWorld[1]);
        ctx.setLineDash([6 / zoom, 6 / zoom]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5 / zoom;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Vértices clicados
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        ctx.beginPath();
        ctx.arc(p[0], p[1], 5 / zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2 / zoom;
        ctx.stroke();
      }

      // Estações marcadas no rascunho de transporte
      if (state.draft.stops) {
        for (const s of state.draft.stops) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, 7.5 / zoom, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.4 / zoom;
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    // Régua de medição (linha no espaço de mundo)
    if (state.measure && state.measure.points.length > 0) {
      const pts = state.measure.points;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (pts.length >= 2) {
        ctx.beginPath();
        this._addRing(ctx, pts, false);
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 6 / zoom;
        ctx.stroke();
        ctx.setLineDash([8 / zoom, 6 / zoom]);
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 3 / zoom;
        ctx.stroke();
      }
      if (state.cursorWorld && state.activeTool === 'measure') {
        const last = pts[pts.length - 1];
        ctx.beginPath();
        ctx.moveTo(last[0], last[1]);
        ctx.lineTo(state.cursorWorld[0], state.cursorWorld[1]);
        ctx.setLineDash([5 / zoom, 5 / zoom]);
        ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)';
        ctx.lineWidth = 2 / zoom;
        ctx.stroke();
      }
      ctx.setLineDash([]);
      for (const p of pts) {
        ctx.beginPath();
        ctx.arc(p[0], p[1], 5 / zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#2563eb';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 / zoom;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawStreetEditHandlesScreenSpace(ctx, camera, state, dpr) {
    const se = state.streetEdit;
    const pts = se.points;
    if (!pts) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Converte vértices para coordenadas de tela
    const sPts = pts.map(p => camera.worldToScreen(p[0], p[1]));

    // Linha de destaque do traçado em edição
    if (sPts.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(sPts[0][0], sPts[0][1]);
      for (let i = 1; i < sPts.length; i++) ctx.lineTo(sPts[i][0], sPts[i][1]);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 4.5;
      ctx.stroke();
    }

    // Linha tracejada até o cursor quando modo "Adicionar ao fim" ou redesenho estiver ativo
    if ((se.appendMode || sPts.length < 2) && sPts.length >= 1 && state.cursorWorld) {
      const last = sPts[sPts.length - 1];
      const cur = camera.worldToScreen(state.cursorWorld[0], state.cursorWorld[1]);
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(cur[0], cur[1]);
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Alças '+' nos pontos médios de cada segmento (para inserir novos vértices e curvar a via)
    for (let i = 0; i < sPts.length - 1; i++) {
      const a = sPts[i], b = sPts[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 26) continue;
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      const isHovMid = se.hoverMidIdx === i;

      ctx.beginPath();
      ctx.arc(mx, my, isHovMid ? 8.5 : 6.5, 0, Math.PI * 2);
      ctx.fillStyle = isHovMid ? '#2563eb' : 'rgba(255, 255, 255, 0.92)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = isHovMid ? '#ffffff' : '#2563eb';
      ctx.stroke();

      ctx.strokeStyle = isHovMid ? '#ffffff' : '#2563eb';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(mx - 3, my); ctx.lineTo(mx + 3, my);
      ctx.moveTo(mx, my - 3); ctx.lineTo(mx, my + 3);
      ctx.stroke();
    }

    // Alças dos vértices (arrastáveis; clique direito ou duplo clique para remover)
    for (let i = 0; i < sPts.length; i++) {
      const [sx, sy] = sPts[i];
      const isDrag = se.draggingIdx === i;
      const isHov = se.hoverVertexIdx === i;
      const isEnd = (i === 0 || i === sPts.length - 1);
      const r = isDrag ? 9.5 : (isHov ? 8.5 : (isEnd ? 7.5 : 6.5));

      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = isDrag ? '#ea580c' : (isEnd ? '#f59e0b' : '#ffffff');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = isDrag ? '#ffffff' : '#0f172a';
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawMeasureScreenSpace(ctx, camera, state, dpr) {
    const pts = state.measure.points;
    if (pts.length < 2) return;
    const mpu = state.world.metersPerUnit || 1.5;
    const totalMeters = EmelleGeo.polylineLength(pts) * mpu;
    const last = pts[pts.length - 1];
    const [sx, sy] = camera.worldToScreen(last[0], last[1]);

    const distStr = totalMeters >= 1000
      ? `${(totalMeters / 1000).toFixed(2)} km`
      : `${Math.round(totalMeters)} m`;
    const walkMin = Math.max(1, Math.round(totalMeters / 75)); // ~4.5 km/h
    const horseMin = Math.max(1, Math.round(totalMeters / 200)); // ~12 km/h
    const text = `📏 ${distStr}  ·  🚶 ${walkMin} min  ·  🐎 ${horseMin} min`;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = "600 12px 'Inter', system-ui, sans-serif";
    const tw = ctx.measureText(text).width;
    const bx = sx + 12;
    const by = sy - 16;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    this._roundRect(ctx, bx, by - 14, tw + 18, 28, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + 9, by);
    ctx.restore();
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
};
