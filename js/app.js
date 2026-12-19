/**
 * app.js — Controlador principal do Atlas Interativo de Emelle.
 * Suporta Modo Visualização (Jogadores, somente leitura) e Modo Gestor (Mestre, ferramentas completas).
 */
(function () {
  const STORAGE_KEY = 'emelle_realista_world_v1';
  const THEME_KEY = 'emelle_realista_theme_v1';
  const FACADE_MODEL_KEY = 'emelle_realista_facade_model_v1';

  const THEMES_META = {
    parchment: { label: 'Pergaminho', icon: '📜', next: 'maps' },
    maps: { label: 'Urbano', icon: '🗺️', next: 'night' },
    night: { label: 'Noturno', icon: '🌙', next: 'parchment' }
  };

  const TRANSIT_MODES = {
    tram: { label: 'Bonde', icon: '🚋' },
    carriage: { label: 'Carruagem', icon: '🐴' },
    ferry: { label: 'Balsa / Barco', icon: '⛵' },
    metro: { label: 'Subterrâneo / Túnel', icon: '🚇' },
    airship: { label: 'Dirigível', icon: '🎈' }
  };

  const STREET_TYPES = {
    avenue: 'Avenida Principal',
    street: 'Rua',
    alley: 'Travessa / Beco',
    bridge: 'Ponte / Cais'
  };

  const PALETTE_PRESETS = [
    { name: 'Vermelho → Amarelo → Verde', stops: [[185, 28, 28], [234, 179, 8], [16, 185, 129]] },
    { name: 'Verde → Laranja → Vermelho (Perigo)', stops: [[34, 197, 94], [249, 115, 22], [153, 27, 27]] },
    { name: 'Cinza → Azul Claro → Índigo', stops: [[148, 163, 184], [56, 189, 248], [67, 56, 202]] },
    { name: 'Claro → Roxo → Violeta (Arcano)', stops: [[226, 232, 240], [168, 85, 247], [88, 28, 135]] },
    { name: 'Areia → Âmbar → Marrom', stops: [[254, 243, 199], [245, 158, 11], [120, 53, 15]] }
  ];

  // Estado global
  const state = {
    world: null,
    isAdmin: false,
    isLockedView: false, // true quando aberto por link de jogador travado (?lock=1)
    isPreviewingPlayer: false,
    activeTool: 'select', // 'select' | 'add-poi' | 'edit-district' | 'draw-street' | 'draw-transit' | 'measure'
    view: {
      is3D: true,
      roofMode: 'realistic', // 'realistic' (telhados nórdicos — padrão em 2D, 2.5D e 3D Livre) | 'type' (cores por tipo)
      heightScale3D: 1.15,
      showPois: true,
      showBuildings: true,
      showDistricts: true,
      showStreets: true,
      showTransit: true,
      poiCategoryFilter: 'all',
      buildingFilter: 'all',
      activeOverlayId: '',
      overlayOpacity: 0.45
    },
    selected: null, // { type: 'poi'|'district'|'street'|'transit', id }
    hover: null,
    cursorWorld: null,
    draft: null, // rascunho de rua ou linha de transporte
    draftStreetType: 'street', // hierarquia rápida selecionada ao traçar ruas em branco
    streetEdit: null, // edição interativa de vértices de uma via existente
    measure: { points: [] },
    draggingPoiId: null
  };

  let renderer = null;
  let camera = null;
  let viewer3d = null;
  let needsRender = true;
  let _last3dStatusAt = 0;

  function isWebGL3DActive() {
    return Boolean(viewer3d && viewer3d.active);
  }

  function focusPoint(wx, wy, zoom2d = 2.6, dist3d = 230, pitch3d = 0.44) {
    if (isWebGL3DActive()) {
      viewer3d.flyTo(wx, wy, dist3d, pitch3d);
    } else {
      camera.flyTo(wx, wy, zoom2d, 540);
    }
  }

  function focusBounds(bounds, pad = 90) {
    if (isWebGL3DActive()) {
      const cx = (bounds.minX + bounds.maxX) / 2;
      const cy = (bounds.minY + bounds.maxY) / 2;
      const span = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
      const dist = Math.max(260, Math.min(2600, span * 0.92));
      viewer3d.flyTo(cx, cy, dist, 0.66);
    } else {
      camera.fitBounds(bounds, pad, true);
    }
  }

  function toggleWebGL3D(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !isWebGL3DActive();

    if (next) {
      if (!window.THREE || !window.EmelleViewer3D) {
        showToast('Motor 3D (Three.js) ainda não carregado.', 'error');
        return;
      }
      if (!viewer3d) {
        try {
          viewer3d = new EmelleViewer3D($('viewer3d-container'), window.EMELLE_MAP_DATA, renderer, {
            labelsContainer: $('viewer3d-labels'),
            getIsAdmin: () => state.isAdmin,
            onSelectBuilding: (bId) => {
              if (bId && bId.startsWith('__poi:')) {
                selectItem('poi', bId.slice(6));
                return;
              }
              const bData = state.world.buildings && state.world.buildings[bId];
              if (bData && bData.secret && !state.isAdmin) return;
              if (!bData && !state.isAdmin) {
                state.selected = { type: 'building', id: bId, allowUnregistered: true };
                renderInfoCard();
                viewer3d.highlightBuilding(bId, state.world);
                return;
              }
              selectItem('building', bId);
            },
            onCameraMove: (wx, wz, yaw, pitch) => {
              const now = performance.now();
              if (now - _last3dStatusAt < 120) return;
              _last3dStatusAt = now;
              const dist = EmelleGeo.findDistrictAt([wx, wz], renderer.districts);
              const distName = getAreaLabelForPoint([wx, wz], dist);
              const degPitch = Math.round((pitch * 180) / Math.PI);
              const degYaw = (((Math.round((-yaw * 180) / Math.PI)) % 360) + 360) % 360;
              const imm = viewer3d ? viewer3d.getImmersiveMode() : 'free';
              const tag = imm === 'ride' ? '🚋 A Bordo' : (imm === 'street' ? '🚶 Rua 3D' : '🌍 3D');
              $('cursor-status').textContent = `${tag} · ${distName} · Inclinação ${degPitch}° · Azimute ${degYaw}°`;
            },
            onImmersiveChange: (st) => {
              syncImmersiveUI(st);
            },
            onImmersiveHud: (info) => {
              updateImmersiveHud(info);
            }
          });
        } catch (err) {
          console.error('Erro ao inicializar WebGL 3D:', err);
          showToast('Não foi possível iniciar o WebGL 3D neste navegador.', 'error');
          return;
        }
      }

      if (state.activeTool !== 'select') setTool('select');
      $('layers-panel').classList.add('hidden');
      document.body.classList.add('mode-3d-webgl');
      $('hud-3d-bar').classList.remove('hidden');
      $('btn-toggle-webgl3d').classList.add('active');

      try {
        viewer3d.open(state.world, camera.x, camera.y, camera.zoom, renderer.theme, state.view.roofMode);
        if (state.selected && state.selected.type === 'building') {
          viewer3d.highlightBuilding(state.selected.id, state.world);
        }
      } catch (err) {
        console.error('Erro ao abrir cena 3D:', err);
        document.body.classList.remove('mode-3d-webgl');
        $('hud-3d-bar').classList.add('hidden');
        $('btn-toggle-webgl3d').classList.remove('active');
        showToast('Falha ao renderizar WebGL 3D: ' + (err.message || err), 'error');
      }
    } else if (viewer3d && viewer3d.active) {
      const pos = viewer3d.close();
      document.body.classList.remove('mode-3d-webgl');
      document.body.classList.remove('mode-immersive-3d');
      $('hud-3d-bar').classList.add('hidden');
      $('hud-immersive').classList.add('hidden');
      $('btn-3d-street').classList.remove('active');
      $('btn-3d-ride').classList.remove('active');
      $('btn-toggle-webgl3d').classList.remove('active');
      if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
        camera.x = pos.x;
        camera.y = pos.y;
        const dist = EmelleGeo.findDistrictAt([pos.x, pos.y], renderer.districts);
        const distName = getAreaLabelForPoint([pos.x, pos.y], dist);
        $('cursor-status').textContent = `${distName} · (${Math.round(pos.x)}, ${Math.round(pos.y)})`;
      } else {
        $('cursor-status').textContent = 'Emelle';
      }
      updateScaleBar();
      requestRender();
    }
  }

  // Referências DOM
  const $ = (id) => document.getElementById(id);

  // Sincronização do HUD da Navegação Imersiva (Modo A Bordo + Explorar a Rua)
  function syncImmersiveUI(st) {
    const hud = $('hud-immersive');
    const ridePane = $('imm-ride-pane');
    const streetPane = $('imm-street-pane');
    const btnStreet = $('btn-3d-street');
    const btnRide = $('btn-3d-ride');
    if (!hud) return;

    const mode = st && st.mode ? st.mode : 'free';
    document.body.classList.toggle('mode-immersive-3d', mode !== 'free');
    hud.classList.toggle('hidden', mode === 'free');
    ridePane.classList.toggle('hidden', mode !== 'ride');
    streetPane.classList.toggle('hidden', mode !== 'street');
    btnStreet.classList.toggle('active', mode === 'street');
    btnRide.classList.toggle('active', mode === 'ride');

    if (mode === 'ride' && st.ride) {
      document.querySelectorAll('[data-ride-vehicle]').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-ride-vehicle') === st.ride.vehicle);
      });
      document.querySelectorAll('[data-ride-view]').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-ride-view') === st.ride.view);
      });
      document.querySelectorAll('[data-ride-speed]').forEach(b => {
        b.classList.toggle('active', Number(b.getAttribute('data-ride-speed')) === Number(st.ride.speedMul));
      });
      const pBtn = $('btn-ride-pause');
      if (pBtn) {
        pBtn.textContent = st.ride.paused ? '▶' : '⏸';
        pBtn.classList.toggle('active', Boolean(st.ride.paused));
      }
    } else if (mode === 'street' && st.street) {
      document.querySelectorAll('[data-street-sub]').forEach(b => {
        b.classList.toggle('active', b.getAttribute('data-street-sub') === st.street.subMode);
      });
      const pdBtn = $('btn-street-pickdrop');
      if (pdBtn) {
        pdBtn.classList.toggle('active', Boolean(st.street.pickDrop));
        pdBtn.textContent = st.street.pickDrop ? '📍 Clique na Rua...' : '📍 Escolher Rua';
      }
      const hint = $('imm-street-hint');
      if (hint) {
        hint.textContent = st.street.pickDrop
          ? 'Clique em qualquer rua, praça ou cais no mapa para descer até lá!'
          : 'WASD/Setas ou clique no chão · Arraste para olhar 360° · Clique em prédios para ver ficha';
      }
    }
  }

  function updateImmersiveHud(info) {
    if (!info) return;
    if (info.mode === 'ride') {
      const elLine = $('imm-ride-line');
      const elSt = $('imm-ride-status');
      const elMet = $('imm-ride-metric');
      if (elLine) elLine.textContent = info.lineName || 'Emelle Transit';
      if (elSt) {
        const distStr = info.distMeters > 0 ? ` (${info.distMeters} m)` : '';
        elSt.textContent = (info.statusText || '') + distStr;
      }
      if (elMet) {
        elMet.textContent = info.paused ? '⏸ Pausado' : `${info.speedKmh || 0} km/h · ${info.speedMul}×`;
      }
    } else if (info.mode === 'street') {
      const elLoc = $('imm-street-loc');
      const elName = $('imm-street-name');
      const elComp = $('imm-street-compass');
      if (elLoc) elLoc.textContent = `📍 ${info.district || 'Emelle'}`;
      if (elName) {
        elName.textContent = info.pickDrop
          ? 'Escolha uma rua ou praça abaixo para descer'
          : (info.street ? `Via: ${info.street}` : (info.subMode === 'bike' ? 'Pedalando por Emelle' : 'Caminhando por Emelle'));
      }
      if (elComp) elComp.textContent = `🧭 ${info.compass || 'N'} · ${info.speedKmh || 0} km/h`;
    }
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, type = 'info') {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = msg;
    container.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 3200);
  }

  function requestRender() {
    needsRender = true;
  }

  // ==================== INICIALIZAÇÃO ====================

  async function init() {
    const mapData = window.EMELLE_MAP_DATA;
    if (!mapData) {
      showToast('Erro: dados do mapa de Emelle não encontrados.', 'error');
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const hash = window.location.hash || '';
    const modeParam = params.get('mode');
    const lockParam = params.get('lock');

    // Carrega o mundo na ordem de prioridade:
    // 1. Link compartilhado (#data=...)
    // 2. Publicação estática (data/emelle-world.js) quando em modo view/lock
    // 3. Arquivo mestre salvo na pasta (emelle-master.json via /api/load-master) vs LocalStorage (escolhe o mais recente!)
    // 4. Dados publicados (data/emelle-world.js) ou padrão (default-world.js)
    let loadedFromUrl = false;
    let shouldInitialSyncToDisk = false;
    if (hash.startsWith('#data=')) {
      try {
        const decoded = await EmelleGeo.decodeShareState(hash.slice(6));
        if (decoded && decoded.districts) {
          state.world = normalizeWorld(decoded);
          loadedFromUrl = true;
        }
      } catch (e) {
        console.warn('Falha ao decodificar estado da URL:', e);
      }
    }

    const isPlayerUrl = modeParam === 'view' || lockParam === '1';
    const isLocalHost = ['localhost', '127.0.0.1', ''].includes(window.location.hostname);

    if (!state.world) {
      if (isPlayerUrl && window.EMELLE_PUBLISHED_WORLD) {
        state.world = normalizeWorld(window.EMELLE_PUBLISHED_WORLD);
      } else if (!isPlayerUrl) {
        let localWorld = null;
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          try { localWorld = normalizeWorld(JSON.parse(saved)); } catch (_) {}
        }

        let diskWorld = null;
        let serverHasSaveApi = false;
        if (isLocalHost) {
          try {
            const r = await fetch('/api/load-master', { cache: 'no-store' });
            if (r.ok) {
              serverHasSaveApi = true;
              const res = await r.json();
              if (res && res.exists && res.world) {
                diskWorld = normalizeWorld(res.world);
              }
            }
          } catch (_) {}
        }

        if (diskWorld && localWorld) {
          const diskTs = diskWorld.updatedAt || 0;
          const localTs = localWorld.updatedAt || 0;
          if (localTs > diskTs) {
            state.world = localWorld;
            shouldInitialSyncToDisk = serverHasSaveApi;
          } else {
            state.world = diskWorld;
          }
        } else if (diskWorld) {
          state.world = diskWorld;
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.world)); } catch (_) {}
        } else if (localWorld) {
          // Migra automaticamente as edições já feitas no navegador para os arquivos da pasta!
          state.world = localWorld;
          shouldInitialSyncToDisk = serverHasSaveApi;
        }
      }
    }

    if (!state.world) {
      state.world = normalizeWorld(window.EMELLE_PUBLISHED_WORLD || window.EMELLE_DEFAULT_WORLD);
      if (isLocalHost && !isPlayerUrl && !loadedFromUrl) shouldInitialSyncToDisk = true;
    }

    // Define modo inicial
    if (lockParam === '1' || loadedFromUrl) {
      state.isLockedView = true;
      state.isAdmin = false;
    } else if (modeParam === 'admin') {
      state.isAdmin = !state.world.adminPin; // se tiver PIN, pede confirmação ao clicar
    } else {
      state.isAdmin = false;
    }

    // Inicializa Renderer & Camera
    const canvas = $('map-canvas');
    renderer = new EmelleRenderer(canvas, mapData);

    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme && THEMES_META[savedTheme]) {
      setTheme(savedTheme, false);
    } else {
      setTheme('parchment', false);
    }

    camera = new EmelleCamera(canvas, {
      minZoom: 0.05,
      maxZoom: 20,
      onChange: () => {
        updateScaleBar();
        requestRender();
      },
      onHover: handleHover,
      onTap: handleTap,
      onDragStart: handleDragStart,
      onDragMove: handleDragMove,
      onDragEnd: handleDragEnd,
      onContextMenu: handleContextMenu
    });

    // Enquadra a cidade de Emelle inicialmente
    camera.fitBounds(renderer.cityBounds, 55, false);

    // Deep link para POI ou Prédio/Imóvel específico (?poi=... ou ?building=...)
    const focusPoiId = params.get('poi');
    const focusBuildingId = params.get('building');
    if (focusPoiId) {
      const poi = state.world.pois.find(p => p.id === focusPoiId && (!p.secret || state.isAdmin));
      if (poi) {
        setTimeout(() => {
          camera.flyTo(poi.x, poi.y, 2.2, 650);
          selectItem('poi', poi.id);
        }, 120);
      }
    } else if (focusBuildingId) {
      const bData = state.world.buildings && state.world.buildings[focusBuildingId];
      const bGeo = renderer.buildingsById[focusBuildingId];
      if (bGeo && bData && (!bData.secret || state.isAdmin)) {
        setTimeout(() => {
          camera.flyTo(bGeo.centroid[0], bGeo.centroid[1], 3.2, 650);
          selectItem('building', focusBuildingId);
        }, 120);
      }
    }

    bindUI();
    applyModeUI();
    refreshAllPanels();
    updateScaleBar();

    if (shouldInitialSyncToDisk && !state.isLockedView) {
      syncWorldToDisk(true);
    }

    // Loop de renderização sob demanda (economiza bateria no celular!)
    function loop() {
      if (needsRender && !isWebGL3DActive()) {
        needsRender = false;
        renderer.render(camera, state);
      }
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);

    window.addEventListener('resize', () => {
      updateScaleBar();
      requestRender();
    });
  }

  function normalizeWorld(raw) {
    const base = clone(window.EMELLE_DEFAULT_WORLD);
    const w = clone(raw || {});
    const buildings = (w.buildings && typeof w.buildings === 'object') ? w.buildings : base.buildings;
    // Migra tipos removidos (guild/tavern/hideout) e garante cor do telhado sincronizada ao tipo
    const kindMigration = { guild: 'services', tavern: 'shop', hideout: 'warehouse' };
    const validKindMap = {};
    for (const k of base.buildingKinds) validKindMap[k.id] = k;
    for (const bId of Object.keys(buildings)) {
      const b = buildings[bId];
      if (!b) continue;
      if (kindMigration[b.kind]) b.kind = kindMigration[b.kind];
      if (!validKindMap[b.kind]) b.kind = 'residence';
      b.color = validKindMap[b.kind].color;
    }
    return {
      version: w.version || 1,
      updatedAt: typeof w.updatedAt === 'number' ? w.updatedAt : 0,
      cityName: w.cityName || base.cityName,
      subtitle: w.subtitle || base.subtitle,
      metersPerUnit: typeof w.metersPerUnit === 'number' ? w.metersPerUnit : base.metersPerUnit,
      adminPin: typeof w.adminPin === 'string' ? w.adminPin : '',
      poiCategories: Array.isArray(w.poiCategories) && w.poiCategories.length ? w.poiCategories : base.poiCategories,
      buildingKinds: base.buildingKinds,
      buildings,
      overlays: Array.isArray(w.overlays) && w.overlays.length ? w.overlays : base.overlays,
      districts: w.districts || base.districts,
      pois: Array.isArray(w.pois) ? w.pois : base.pois,
      streets: Array.isArray(w.streets) ? w.streets : base.streets,
      transitLines: Array.isArray(w.transitLines) ? w.transitLines : base.transitLines
    };
  }

  let _diskSaveTimer = null;

  async function syncWorldToDisk(silent = false) {
    if (state.isLockedView) return;
    if (!['localhost', '127.0.0.1', ''].includes(window.location.hostname)) return;
    try {
      const resp = await fetch('/api/save-world', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          masterWorld: state.world,
          playerWorld: buildPlayerSafeWorld()
        })
      });
      if (resp.ok && !silent) {
        const d = await resp.json();
        if (d.ok) {
          const badge = $('city-badge');
          if (badge) {
            badge.title = `Salvo automaticamente na pasta às ${d.savedAt}`;
          }
        }
      }
    } catch (_) {
      // Rodando sem serve.ps1 (file:// ou estático): mantém salvo no localStorage
    }
  }

  function saveWorldLocal() {
    if (state.isLockedView) return;
    state.world.updatedAt = Date.now();
    try {
      const str = JSON.stringify(state.world);
      // Em mapas populosos (24k+ imóveis > 5MB), o servidor local grava direto na pasta (emelle-master.json + data/emelle-world.js)
      if (str.length < 3800000) {
        localStorage.setItem(STORAGE_KEY, str);
      }
    } catch (_) {
      // QuotaExceededError ignorado com segurança: persistência principal é via /api/save-world
    }
    clearTimeout(_diskSaveTimer);
    _diskSaveTimer = setTimeout(() => syncWorldToDisk(false), 300);
    if (viewer3d && viewer3d.initialized) {
      if (viewer3d.active) {
        viewer3d._rebuildDynamicWorld(state.world);
        if (state.selected && state.selected.type === 'building') {
          viewer3d.highlightBuilding(state.selected.id, state.world);
        }
      } else {
        viewer3d.markDirty();
      }
    }
  }

  /**
   * Cria uma cópia segura para jogadores: remove pins secretos, notas do mestre e o PIN de admin!
   */
  function buildPlayerSafeWorld() {
    const safe = clone(state.world);
    safe.adminPin = '';
    safe.pois = safe.pois
      .filter(p => !p.secret)
      .map(p => {
        const copy = { ...p };
        delete copy.gmNotes;
        delete copy.secret;
        return copy;
      });
    for (const key of Object.keys(safe.districts)) {
      if (safe.districts[key]) {
        delete safe.districts[key].gmNotes;
      }
    }
    const safeBuildings = {};
    for (const [bId, bData] of Object.entries(safe.buildings || {})) {
      if (!bData || bData.secret) continue;
      const copy = { ...bData };
      delete copy.gmNotes;
      delete copy.secret;
      safeBuildings[bId] = copy;
    }
    safe.buildings = safeBuildings;
    return safe;
  }

  // ==================== HIT TESTING ====================

  function getStreetPoints(st) {
    if (st.points && st.points.length >= 2) return st.points;
    if (st.baseRoadIndex !== null && st.baseRoadIndex !== undefined && renderer.baseRoads[st.baseRoadIndex]) {
      return renderer.baseRoads[st.baseRoadIndex].points;
    }
    return null;
  }

  function isBuildingVisible(bData) {
    if (!bData) return false;
    if (bData.secret && !state.isAdmin) return false;
    const f = state.view.buildingFilter || 'all';
    if (f !== 'all') {
      if (f === 'for_sale') {
        if (bData.kind !== 'for_sale' && !/venda|alug/i.test(bData.status || '')) return false;
      } else if (bData.kind !== f) {
        return false;
      }
    }
    return true;
  }

  function buildingAreaSqm(geo) {
    const mpu = state.world.metersPerUnit || 1.5;
    return Math.max(12, Math.round(geo.area * mpu * mpu));
  }

  function getBuildingNumber(bId) {
    const geo = renderer && renderer.buildingsById[bId];
    if (geo && geo.number) return geo.number;
    const m = String(bId || '').match(/(\d+)/);
    return m ? (parseInt(m[1], 10) + 1) : 0;
  }

  function formatBuildingLabel(bId, bData) {
    const num = getBuildingNumber(bId);
    const nm = bData && bData.name ? bData.name.trim() : '';
    return nm ? `#${num} · ${nm}` : `#${num}`;
  }

  function hitTest(worldPt, screenPt) {
    // 0. Quando a ferramenta "Imóveis" está ativa no Modo Gestor, prioriza qualquer um dos 4.767 prédios!
    if (state.isAdmin && state.activeTool === 'edit-building') {
      const bGeo = renderer.findBuildingAt(worldPt);
      if (bGeo) {
        return { type: 'building', id: bGeo.id, item: bGeo, registered: Boolean(state.world.buildings && state.world.buildings[bGeo.id]) };
      }
    }

    // 1. POIs (testados em pixels de tela para facilidade no celular!)
    if (state.view.showPois) {
      const visiblePois = state.world.pois.filter(p => {
        if (p.secret && !state.isAdmin) return false;
        if (state.view.poiCategoryFilter !== 'all' && p.category !== state.view.poiCategoryFilter) return false;
        return true;
      });
      for (let i = visiblePois.length - 1; i >= 0; i--) {
        const poi = visiblePois[i];
        const [sx, sy] = camera.worldToScreen(poi.x, poi.y);
        // Centro visual do pin fica ~18px acima da ponta
        const d = Math.hypot(screenPt.x - sx, screenPt.y - (sy - 16));
        if (d <= 22) {
          return { type: 'poi', id: poi.id, item: poi };
        }
      }
    }

    // 1.5. Prédios individuais cadastrados (O(1) via grid espacial — instantâneo com 24.487 imóveis!)
    if (state.view.showBuildings && state.world.buildings) {
      const bGeo = renderer.findBuildingAt(worldPt);
      if (bGeo && isBuildingVisible(state.world.buildings[bGeo.id])) {
        return { type: 'building', id: bGeo.id, item: bGeo, registered: true };
      }
    }

    // 2. Linhas de transporte público (estações e traçado)
    if (state.view.showTransit) {
      const hitWorldTol = 14 / camera.zoom;
      for (const line of state.world.transitLines) {
        if (line.visible === false || !line.points || line.points.length < 2) continue;
        if (line.stops) {
          for (const stop of line.stops) {
            if (EmelleGeo.dist(worldPt, [stop.x, stop.y]) <= hitWorldTol) {
              return { type: 'transit', id: line.id, item: line, stop };
            }
          }
        }
        if (EmelleGeo.pointToPolylineDistance(worldPt, line.points) <= hitWorldTol * 0.85) {
          return { type: 'transit', id: line.id, item: line };
        }
      }
    }

    // 3. Ruas e avenidas nomeadas
    if (state.view.showStreets) {
      const hitRoadTol = Math.max(8, 12 / camera.zoom);
      for (const st of state.world.streets) {
        const pts = getStreetPoints(st);
        if (!pts || pts.length < 2) continue;
        if (EmelleGeo.pointToPolylineDistance(worldPt, pts) <= hitRoadTol) {
          return { type: 'street', id: st.id, item: st };
        }
      }
    }

    // 4. Estradas base ainda sem nome (apenas quando ferramenta de ruas está ativa)
    if (state.isAdmin && state.activeTool === 'draw-street') {
      const hitRoadTol = Math.max(10, 14 / camera.zoom);
      for (const br of renderer.baseRoads) {
        if (EmelleGeo.pointToPolylineDistance(worldPt, br.points) <= hitRoadTol) {
          return { type: 'base-road', id: br.index, item: br };
        }
      }
    }

    // 5. Distritos
    const d = EmelleGeo.findDistrictAt(worldPt, renderer.districts);
    if (d) {
      return { type: 'district', id: d.id, item: d };
    }

    return null;
  }

  // ==================== EDITOR DE TRAÇADO DE VIAS ====================

  function hitStreetEditHandle(screenPt) {
    if (!state.streetEdit || !state.streetEdit.points) return null;
    const pts = state.streetEdit.points;
    for (let i = 0; i < pts.length; i++) {
      const [sx, sy] = camera.worldToScreen(pts[i][0], pts[i][1]);
      if (Math.hypot(screenPt.x - sx, screenPt.y - sy) <= 13) {
        return { kind: 'vertex', index: i };
      }
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = camera.worldToScreen(pts[i][0], pts[i][1]);
      const b = camera.worldToScreen(pts[i + 1][0], pts[i + 1][1]);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 26) continue;
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      if (Math.hypot(screenPt.x - mx, screenPt.y - my) <= 11) {
        return { kind: 'midpoint', index: i };
      }
    }
    return null;
  }

  function pushStreetEditUndo() {
    if (!state.streetEdit) return;
    state.streetEdit.undoStack.push(clone(state.streetEdit.points));
    if (state.streetEdit.undoStack.length > 40) state.streetEdit.undoStack.shift();
  }

  function startStreetPathEdit(street) {
    if (!street) return;
    const pts = getStreetPoints(street);
    const editablePts = pts && pts.length >= 2
      ? pts.map(p => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10])
      : [];

    state.activeTool = 'edit-street-path';
    state.draft = null;
    state.streetEdit = {
      streetId: street.id,
      streetName: street.name,
      points: editablePts,
      originalPoints: street.points ? clone(street.points) : null,
      originalBaseRoadIndex: street.baseRoadIndex ?? null,
      undoStack: [],
      draggingIdx: null,
      hoverVertexIdx: null,
      hoverMidIdx: null,
      appendMode: false
    };

    // Enquadra a via na tela para edição confortável
    if (editablePts.length >= 2) {
      const b = EmelleGeo.polygonBounds(editablePts);
      camera.fitBounds(b, 130, true);
    }

    document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tool') === 'draw-street');
    });
    updateDraftBar();
    requestRender();
  }

  function finishStreetPathEdit(save) {
    const se = state.streetEdit;
    if (!se) return;
    const st = state.world.streets.find(s => s.id === se.streetId);
    if (save && st) {
      if (se.points.length < 2) {
        showToast('O traçado precisa ter pelo menos 2 pontos.', 'error');
        return;
      }
      st.points = clone(se.points);
      st.baseRoadIndex = null; // agora usa o traçado customizado editado!
      saveWorldLocal();
      showToast(`Traçado de "${st.name}" salvo!`, 'success');
    } else if (st) {
      st.points = se.originalPoints;
      st.baseRoadIndex = se.originalBaseRoadIndex;
    }

    const editedId = se.streetId;
    state.streetEdit = null;
    state.activeTool = 'select';
    document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tool') === 'select');
    });
    updateDraftBar();
    if (st) selectItem('street', editedId);
    requestRender();
  }

  // ==================== INTERAÇÕES NO CANVAS ====================

  function getAreaLabelForPoint(pt, dist) {
    if (dist) {
      return (state.world.districts[dist.id] && state.world.districts[dist.id].displayName) || dist.rawName;
    }
    if (pt && pt[0] > 1050 && pt[1] < 450 && pt[1] > -2900) {
      return 'Östra Landsbygden (Zona Agrícola)';
    }
    return 'Arredores de Emelle';
  }

  function handleHover(worldPt, screenPt) {
    state.cursorWorld = worldPt;

    // Atualiza barra de status com distrito e coordenadas
    const dist = EmelleGeo.findDistrictAt(worldPt, renderer.districts);
    const distName = getAreaLabelForPoint(worldPt, dist);
    $('cursor-status').textContent = `${distName} · (${Math.round(worldPt[0])}, ${Math.round(worldPt[1])})`;

    if (state.draft || state.streetEdit || state.activeTool === 'measure') {
      requestRender();
    }

    if (state.activeTool === 'edit-street-path' && state.streetEdit) {
      const h = hitStreetEditHandle(screenPt);
      const prevV = state.streetEdit.hoverVertexIdx;
      const prevM = state.streetEdit.hoverMidIdx;
      state.streetEdit.hoverVertexIdx = (h && h.kind === 'vertex') ? h.index : null;
      state.streetEdit.hoverMidIdx = (h && h.kind === 'midpoint') ? h.index : null;
      $('map-canvas').style.cursor = h
        ? (h.kind === 'vertex' ? 'move' : 'copy')
        : ((state.streetEdit.appendMode || state.streetEdit.points.length < 2) ? 'crosshair' : 'grab');
      if (prevV !== state.streetEdit.hoverVertexIdx || prevM !== state.streetEdit.hoverMidIdx) {
        requestRender();
      }
      return;
    }

    if (state.activeTool === 'select' || state.activeTool === 'edit-district' || state.activeTool === 'edit-building') {
      const hit = hitTest(worldPt, screenPt);
      const prevKey = state.hover ? `${state.hover.type}:${state.hover.id}` : '';
      const nextKey = hit ? `${hit.type}:${hit.id}` : '';
      if (hit && hit.type === 'building') {
        const bGeo = renderer.buildingsById[hit.id];
        const bData = state.world.buildings && state.world.buildings[hit.id];
        if (bGeo) {
          const areaStr = `~${buildingAreaSqm(bGeo)} m²`;
          $('cursor-status').textContent = bData
            ? `🏠 ${formatBuildingLabel(hit.id, bData)} (${areaStr}) · ${distName}`
            : `🏠 Edifício #${bGeo.number} (${areaStr}) · clique para cadastrar`;
        }
      }
      if (prevKey !== nextKey) {
        state.hover = hit ? { type: hit.type, id: hit.id } : null;
        $('map-canvas').style.cursor = hit && (hit.type !== 'district' || state.view.showDistricts || state.view.activeOverlayId || state.activeTool === 'edit-district')
          ? 'pointer'
          : (state.activeTool === 'edit-building' ? 'crosshair' : 'grab');
        requestRender();
      }
    } else {
      $('map-canvas').style.cursor = 'crosshair';
    }
  }

  function handleDragStart(worldPt, screenPt) {
    // Edição interativa de vértices de uma via (arrastar vértice ou puxar ponto médio '+')
    if (state.isAdmin && state.activeTool === 'edit-street-path' && state.streetEdit) {
      const h = hitStreetEditHandle(screenPt);
      if (h && h.kind === 'vertex') {
        pushStreetEditUndo();
        state.streetEdit.draggingIdx = h.index;
        $('map-canvas').style.cursor = 'grabbing';
        requestRender();
        return true;
      }
      if (h && h.kind === 'midpoint') {
        pushStreetEditUndo();
        const pts = state.streetEdit.points;
        const a = pts[h.index], b = pts[h.index + 1];
        const midPt = [Math.round(((a[0] + b[0]) / 2) * 10) / 10, Math.round(((a[1] + b[1]) / 2) * 10) / 10];
        pts.splice(h.index + 1, 0, midPt);
        state.streetEdit.draggingIdx = h.index + 1;
        state.streetEdit.hoverMidIdx = null;
        state.streetEdit.hoverVertexIdx = h.index + 1;
        $('map-canvas').style.cursor = 'grabbing';
        updateDraftBar();
        requestRender();
        return true;
      }
      return false;
    }

    // No Modo Gestor + ferramenta Selecionar, permite arrastar POIs diretamente no mapa!
    if (state.isAdmin && state.activeTool === 'select') {
      const hit = hitTest(worldPt, screenPt);
      if (hit && hit.type === 'poi') {
        state.draggingPoiId = hit.id;
        $('map-canvas').style.cursor = 'move';
        return true;
      }
    }
    return false;
  }

  function handleDragMove(worldPt) {
    if (state.streetEdit && state.streetEdit.draggingIdx !== null) {
      const idx = state.streetEdit.draggingIdx;
      state.streetEdit.points[idx] = [Math.round(worldPt[0] * 10) / 10, Math.round(worldPt[1] * 10) / 10];
      requestRender();
      return true;
    }
    if (!state.draggingPoiId) return false;
    const poi = state.world.pois.find(p => p.id === state.draggingPoiId);
    if (poi) {
      poi.x = Math.round(worldPt[0] * 10) / 10;
      poi.y = Math.round(worldPt[1] * 10) / 10;
      requestRender();
    }
    return true;
  }

  function handleDragEnd() {
    if (state.streetEdit && state.streetEdit.draggingIdx !== null) {
      state.streetEdit.draggingIdx = null;
      $('map-canvas').style.cursor = 'grab';
      updateDraftBar();
      requestRender();
      return;
    }
    if (state.draggingPoiId) {
      const id = state.draggingPoiId;
      state.draggingPoiId = null;
      $('map-canvas').style.cursor = 'grab';
      saveWorldLocal();
      if (state.selected && state.selected.type === 'poi' && state.selected.id === id) {
        renderInfoCard();
      }
      showToast('Posição do pin atualizada.', 'success');
    }
  }

  function handleContextMenu(worldPt, screenPt) {
    if (state.activeTool === 'edit-street-path' && state.streetEdit) {
      const h = hitStreetEditHandle(screenPt);
      if (h && h.kind === 'vertex') {
        if (state.streetEdit.points.length <= 2) {
          showToast('Uma via precisa manter pelo menos 2 pontos.', 'info');
          return;
        }
        pushStreetEditUndo();
        state.streetEdit.points.splice(h.index, 1);
        state.streetEdit.hoverVertexIdx = null;
        updateDraftBar();
        requestRender();
      }
      return;
    }
    if (state.draft && state.draft.points.length > 0) {
      state.draft.points.pop();
      updateDraftBar();
      requestRender();
    } else if (state.activeTool === 'measure' && state.measure.points.length > 0) {
      state.measure.points.pop();
      updateDraftBar();
      requestRender();
    }
  }

  function handleTap(worldPt, screenPt, evt, isDouble) {
    // 0. Modo de Edição de Traçado de Via (duplo clique no vértice remove; clique no '+' insere; clique no mapa estende quando ativo)
    if (state.isAdmin && state.activeTool === 'edit-street-path' && state.streetEdit) {
      const h = hitStreetEditHandle(screenPt);
      if (h && h.kind === 'vertex') {
        if (isDouble && state.streetEdit.points.length > 2) {
          pushStreetEditUndo();
          state.streetEdit.points.splice(h.index, 1);
          updateDraftBar();
          requestRender();
        }
        return true;
      }
      if (h && h.kind === 'midpoint') {
        pushStreetEditUndo();
        const pts = state.streetEdit.points;
        const a = pts[h.index], b = pts[h.index + 1];
        pts.splice(h.index + 1, 0, [Math.round(((a[0] + b[0]) / 2) * 10) / 10, Math.round(((a[1] + b[1]) / 2) * 10) / 10]);
        updateDraftBar();
        requestRender();
        return true;
      }
      if (state.streetEdit.appendMode || state.streetEdit.points.length < 2 || evt.shiftKey) {
        pushStreetEditUndo();
        state.streetEdit.points.push([Math.round(worldPt[0] * 10) / 10, Math.round(worldPt[1] * 10) / 10]);
        updateDraftBar();
        requestRender();
        return true;
      }
      return true;
    }

    // 1. Ferramenta Régua de Distância
    if (state.activeTool === 'measure') {
      state.measure.points.push([Math.round(worldPt[0] * 10) / 10, Math.round(worldPt[1] * 10) / 10]);
      updateDraftBar();
      requestRender();
      return true;
    }

    // 2. Ferramenta Novo Pin (POI)
    if (state.isAdmin && state.activeTool === 'add-poi') {
      openPoiModal(null, worldPt[0], worldPt[1]);
      return true;
    }

    // 2.5. Ferramenta Imóveis / Estabelecimentos (prédios individuais)
    if (state.isAdmin && state.activeTool === 'edit-building') {
      const bGeo = renderer.findBuildingAt(worldPt);
      if (bGeo) {
        selectItem('building', bGeo.id);
        openBuildingModal(bGeo.id);
      } else {
        showToast('Clique sobre qualquer um dos prédios da cidade para cadastrar ou editar.', 'info');
      }
      return true;
    }

    // 3. Ferramenta Editar Distrito
    if (state.isAdmin && state.activeTool === 'edit-district') {
      const d = EmelleGeo.findDistrictAt(worldPt, renderer.districts);
      if (d) {
        selectItem('district', d.id);
        openDistrictModal(d.id);
      } else {
        showToast('Clique dentro de um dos 13 distritos da cidade.', 'info');
      }
      return true;
    }

    // 4. Ferramenta Traçar / Nomear Rua (permite iniciar traçados livremente em qualquer cruzamento!)
    if (state.isAdmin && state.activeTool === 'draw-street') {
      if (!state.draft) {
        state.draft = { kind: 'street', points: [], color: '#f59e0b' };
      }
      state.draft.points.push([Math.round(worldPt[0] * 10) / 10, Math.round(worldPt[1] * 10) / 10]);
      updateDraftBar();
      requestRender();
      return true;
    }

    // 5. Ferramenta Traçar Linha de Transporte Público
    if (state.isAdmin && state.activeTool === 'draw-transit') {
      if (!state.draft) {
        state.draft = {
          kind: 'transit',
          points: [],
          stops: [],
          markStopNext: true,
          color: '#e11d48'
        };
      }
      const pt = [Math.round(worldPt[0] * 10) / 10, Math.round(worldPt[1] * 10) / 10];
      state.draft.points.push(pt);
      if (state.draft.markStopNext) {
        const stopIdx = state.draft.stops.length + 1;
        state.draft.stops.push({ name: `Parada ${stopIdx}`, x: pt[0], y: pt[1] });
      }
      updateDraftBar();
      requestRender();
      return true;
    }

    // 6. Modo normal de seleção / exploração
    const hit = hitTest(worldPt, screenPt);
    if (hit && hit.type !== 'base-road') {
      // Para clique em distrito, abre o cartão se distritos ou overlay estiverem ativos (ou clique único consciente)
      if (hit.type === 'district' && isDouble) {
        return false; // deixa o duplo clique dar zoom!
      }
      if (hit.type === 'district' && !state.view.showDistricts && !state.view.activeOverlayId) {
        closeInfoCard();
        return false;
      }
      selectItem(hit.type, hit.id);
      return true;
    } else {
      closeInfoCard();
      return false;
    }
  }

  // ==================== SELEÇÃO E CARTÃO DE INFORMAÇÕES (POP-UP) ====================

  function selectItem(type, id) {
    state.selected = { type, id };
    renderInfoCard();
    if (viewer3d && viewer3d.initialized) {
      viewer3d.highlightBuilding(type === 'building' ? id : null, state.world);
    }
    requestRender();
  }

  function closeInfoCard() {
    state.selected = null;
    $('info-card').classList.add('hidden');
    if (viewer3d && viewer3d.initialized) {
      viewer3d.highlightBuilding(null, state.world);
    }
    requestRender();
  }

  function renderInfoCard() {
    const card = $('info-card');
    const content = $('info-card-content');
    if (!state.selected) {
      card.classList.add('hidden');
      return;
    }

    const { type, id } = state.selected;

    if (type === 'poi') {
      const poi = state.world.pois.find(p => p.id === id);
      if (!poi || (poi.secret && !state.isAdmin)) {
        closeInfoCard();
        return;
      }
      const cat = state.world.poiCategories.find(c => c.id === poi.category) || { label: 'Local', color: '#b45309', icon: '★' };
      const dist = EmelleGeo.findDistrictAt([poi.x, poi.y], renderer.districts);
      const distName = getAreaLabelForPoint([poi.x, poi.y], dist);

      content.innerHTML = `
        ${poi.imageUrl ? `<div class="info-hero"><img src="${escapeHtml(poi.imageUrl)}" alt="${escapeHtml(poi.name)}" onerror="this.parentElement.style.display='none'" /></div>` : ''}
        <div class="info-pad">
          <div class="info-kicker">
            <span class="cat-dot" style="background:${escapeHtml(cat.color)}">${cat.icon}</span>
            <span>${escapeHtml(cat.label)}</span>
            ${poi.secret ? `<span class="badge-secret">🔒 Secreto (só Mestre)</span>` : ''}
          </div>
          <h2 class="info-title">${escapeHtml(poi.name)}</h2>
          <div class="info-meta">
            <button class="meta-link" data-action="focus-district" data-id="${dist ? escapeHtml(dist.id) : ''}">📍 ${escapeHtml(distName)}</button>
          </div>
          <p class="info-desc">${escapeHtml(poi.description || 'Sem descrição registrada.')}</p>
          ${poi.tags && poi.tags.length ? `<div class="tag-row">${poi.tags.map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
          ${state.isAdmin && poi.gmNotes ? `
            <div class="gm-notes-box">
              <div class="gm-notes-head">🔒 Notas do Mestre (oculto para jogadores)</div>
              <p>${escapeHtml(poi.gmNotes)}</p>
            </div>
          ` : ''}
          <div class="info-actions">
            <button class="btn btn-sm btn-ghost" id="btn-copy-poi-link">🔗 Copiar link</button>
            ${state.isAdmin ? `
              <button class="btn btn-sm btn-primary" id="btn-edit-selected">✏️ Editar</button>
              <button class="btn btn-sm btn-danger" id="btn-delete-selected">🗑️ Excluir</button>
            ` : ''}
          </div>
        </div>
      `;

      const copyBtn = content.querySelector('#btn-copy-poi-link');
      if (copyBtn) {
        copyBtn.onclick = () => {
          const url = new URL(window.location.href);
          url.searchParams.set('poi', poi.id);
          if (!state.isAdmin) url.searchParams.set('mode', 'view');
          copyToClipboard(url.toString(), 'Link do local copiado!');
        };
      }
      const distBtn = content.querySelector('[data-action="focus-district"]');
      if (distBtn && dist) {
        distBtn.onclick = () => {
          camera.fitBounds(dist.bounds, 100, true);
          selectItem('district', dist.id);
        };
      }
      if (state.isAdmin) {
        content.querySelector('#btn-edit-selected').onclick = () => openPoiModal(poi);
        content.querySelector('#btn-delete-selected').onclick = () => {
          if (confirm(`Excluir o ponto "${poi.name}"?`)) {
            state.world.pois = state.world.pois.filter(p => p.id !== poi.id);
            saveWorldLocal();
            closeInfoCard();
            showToast('Ponto de interesse excluído.', 'info');
          }
        };
      }
    } else if (type === 'building') {
      const bGeo = renderer.buildingsById[id];
      const bData = state.world.buildings && state.world.buildings[id];
      if (!bGeo || (!bData && !state.isAdmin && state.selected?.allowUnregistered !== true) || (bData && bData.secret && !state.isAdmin)) {
        closeInfoCard();
        return;
      }
      const dist = EmelleGeo.findDistrictAt(bGeo.centroid, renderer.districts);
      const distName = getAreaLabelForPoint(bGeo.centroid, dist);
      const areaSqm = buildingAreaSqm(bGeo);
      const kindMeta = (state.world.buildingKinds || []).find(k => k.id === (bData?.kind || 'residence'))
        || { label: 'Construção', color: '#64748b' };
      const roofColor = kindMeta.color;

      if (!bData) {
        content.innerHTML = `
          <div class="info-pad">
            <div class="info-kicker">
              <span class="roof-swatch-lg" style="background:#64748b"></span>
              <span>Edifício Oficial (Sem cadastro)</span>
            </div>
            <h2 class="info-title">#${bGeo.number}</h2>
            <div class="info-meta-pills">
              <span class="meta-pill">📍 ${escapeHtml(distName)}</span>
              <span class="meta-pill">📐 ~${areaSqm} m²</span>
            </div>
            <p class="info-desc">Este edifício ainda não possui dados cadastrados.</p>
            ${state.isAdmin ? `
              <div class="info-actions">
                <button class="btn btn-sm btn-primary" id="btn-edit-building">🏠 Cadastrar Edifício #${bGeo.number}</button>
              </div>
            ` : ''}
          </div>
        `;
        const editEmptyBtn = content.querySelector('#btn-edit-building');
        if (editEmptyBtn) editEmptyBtn.onclick = () => openBuildingModal(id);
      } else {
        const displayTitle = formatBuildingLabel(id, bData);
        const frontFaceIdx = (state.selected && state.selected.type === 'building' && state.selected.id === id)
          ? (state.selected.frontFaceIdx || 0)
          : 0;
        let heroHtml = '';
        let svgDataUrl = null;
        let canRotateFace = false;

        if (bData.imageUrl) {
          heroHtml = `<div class="info-hero info-hero-zoom" data-lightbox-src="${escapeHtml(bData.imageUrl)}" data-lightbox-cap="${escapeHtml(displayTitle)}" title="Clique para ampliar a fachada"><img src="${escapeHtml(bData.imageUrl)}" alt="${escapeHtml(displayTitle)}" onerror="this.parentElement.style.display='none'" /></div>`;
        } else if (window.EmelleSvgFacade && window.EmelleFacadeStudio) {
          const bAnalysis = EmelleFacadeStudio.analyzeBuildingGeometry(renderer, state.world, id, frontFaceIdx);
          if (bAnalysis) {
            canRotateFace = bAnalysis.candidateCount > 1;
            const svgMarkup = EmelleSvgFacade.generateFacadeSvg(bAnalysis, bData, { theme: renderer.theme });
            svgDataUrl = EmelleSvgFacade.svgToDataUrl(svgMarkup);
            heroHtml = `
              <div class="info-hero info-hero-svg info-hero-zoom" id="svg-facade-hero" data-lightbox-cap="${escapeHtml(displayTitle)}" title="Fachada vetorial procedural — clique para ampliar">
                ${svgMarkup}
                <span class="svg-hero-badge">🎨 3D Vetorial · Face ${bAnalysis.frontChoiceIdx + 1}/${bAnalysis.candidateCount} · ~${bAnalysis.facadeWidthMeters}m</span>
                ${canRotateFace ? `<button type="button" class="svg-rotate-btn" id="btn-card-rotate-face" title="Ver outro lado da fachada">🔄 Face</button>` : ''}
              </div>
            `;
          }
        }

        content.innerHTML = `
          ${heroHtml}
          <div class="info-pad">
            <div class="info-kicker">
              <span class="roof-swatch-lg" style="background:${escapeHtml(roofColor)}" title="Cor do telhado no mapa"></span>
              <span>${escapeHtml(kindMeta.label)}</span>
              ${bData.status ? `<span class="status-badge">${escapeHtml(bData.status)}</span>` : ''}
              ${bData.secret ? `<span class="badge-secret">🔒 Secreto</span>` : ''}
            </div>
            <h2 class="info-title">${escapeHtml(displayTitle)}</h2>
            <div class="info-meta">
              <button class="meta-link" data-action="focus-district">📍 ${escapeHtml(distName)}</button>
            </div>
            <div class="info-meta-pills">
              <span class="meta-pill">📐 ~${areaSqm} m²</span>
              ${bData.floors ? `<span class="meta-pill">🧱 ${escapeHtml(bData.floors)}</span>` : ''}
              ${bData.owner ? `<span class="meta-pill">👤 ${escapeHtml(bData.owner)}</span>` : ''}
            </div>
            ${bData.price ? `<div class="price-box">🪙 <strong>Valor / Tarifa:</strong> ${escapeHtml(bData.price)}</div>` : ''}
            <p class="info-desc">${escapeHtml(bData.description || 'Sem descrição cadastrada.')}</p>
            ${state.isAdmin && bData.gmNotes ? `
              <div class="gm-notes-box">
                <div class="gm-notes-head">🔒 Notas do Mestre (oculto para jogadores)</div>
                <p>${escapeHtml(bData.gmNotes)}</p>
              </div>
            ` : ''}
            <div class="info-actions">
              <button class="btn btn-sm btn-ghost" id="btn-copy-building-link">🔗 Copiar link</button>
              ${state.isAdmin ? `
                <button class="btn btn-sm btn-primary" id="btn-edit-building">✏️ Editar</button>
                <button class="btn btn-sm btn-danger" id="btn-delete-building">🗑️ Limpar</button>
              ` : ''}
            </div>
          </div>
        `;

        const heroZoom = content.querySelector('[data-lightbox-src]');
        if (heroZoom) {
          heroZoom.onclick = () => openLightbox(heroZoom.getAttribute('data-lightbox-src'), heroZoom.getAttribute('data-lightbox-cap'));
        }
        const svgHero = content.querySelector('#svg-facade-hero');
        if (svgHero && svgDataUrl) {
          svgHero.onclick = (ev) => {
            if (ev.target.closest('#btn-card-rotate-face')) return;
            openLightbox(svgDataUrl, displayTitle);
          };
        }
        const rotCardBtn = content.querySelector('#btn-card-rotate-face');
        if (rotCardBtn) {
          rotCardBtn.onclick = (ev) => {
            ev.stopPropagation();
            if (state.selected && state.selected.type === 'building') {
              state.selected.frontFaceIdx = (state.selected.frontFaceIdx || 0) + 1;
              renderInfoCard();
            }
          };
        }

        const distBtn = content.querySelector('[data-action="focus-district"]');
        if (distBtn && dist) {
          distBtn.onclick = () => {
            camera.fitBounds(dist.bounds, 100, true);
            selectItem('district', dist.id);
          };
        }
        content.querySelector('#btn-copy-building-link').onclick = () => {
          const url = new URL(window.location.href);
          url.searchParams.delete('poi');
          url.searchParams.set('building', id);
          if (!state.isAdmin) url.searchParams.set('mode', 'view');
          copyToClipboard(url.toString(), 'Link do imóvel copiado!');
        };
        if (state.isAdmin) {
          content.querySelector('#btn-edit-building').onclick = () => openBuildingModal(id);
          content.querySelector('#btn-delete-building').onclick = () => {
            if (confirm(`Remover o cadastro de "${formatBuildingLabel(id, bData)}"? O edifício voltará a ser uma construção comum.`)) {
              delete state.world.buildings[id];
              renderer.invalidateBuildingCache();
              saveWorldLocal();
              closeInfoCard();
              showToast('Cadastro do edifício removido.', 'info');
            }
          };
        }
      }
    } else if (type === 'district') {
      const geoDist = renderer.districts.find(d => d.id === id);
      if (!geoDist) { closeInfoCard(); return; }
      const data = state.world.districts[id] || { displayName: geoDist.rawName, metrics: {} };
      const districtPois = state.world.pois.filter(p =>
        (!p.secret || state.isAdmin) && EmelleGeo.pointInPolygon([p.x, p.y], geoDist.ring)
      );
      // Agrupa estatísticas de imóveis por tipo + destaca até 14 marcos/estabelecimentos notáveis (evita travar DOM com 2.000 botões!)
      const kindCounts = Object.create(null);
      const notableBlds = [];
      const namedSample = [];
      let totalDistBuildings = 0;
      const allBlds = state.world.buildings || {};
      for (const bId of Object.keys(allBlds)) {
        const bData = allBlds[bId];
        if (!bData || (bData.secret && !state.isAdmin)) continue;
        const bGeo = renderer.buildingsById[bId];
        if (!bGeo) continue;
        if (bGeo.centroid[0] < geoDist.bounds.minX || bGeo.centroid[0] > geoDist.bounds.maxX ||
            bGeo.centroid[1] < geoDist.bounds.minY || bGeo.centroid[1] > geoDist.bounds.maxY) continue;
        if (!EmelleGeo.pointInPolygon(bGeo.centroid, geoDist.ring)) continue;
        totalDistBuildings++;
        kindCounts[bData.kind] = (kindCounts[bData.kind] || 0) + 1;
        if (bData.notable) {
          notableBlds.push([bId, bData]);
        } else if (bData.name && namedSample.length < 10) {
          namedSample.push([bId, bData]);
        }
      }
      const featuredBuildings = notableBlds.concat(namedSample).slice(0, 14);
      const kindSummaryHtml = (state.world.buildingKinds || [])
        .filter(k => kindCounts[k.id])
        .map(k => `<span class="meta-pill"><span class="roof-swatch" style="background:${escapeHtml(k.color)}"></span> ${escapeHtml(k.label)}: <strong>${kindCounts[k.id]}</strong></span>`)
        .join('');

      const metricsHtml = state.world.overlays.map(ov => {
        const val = (data.metrics && typeof data.metrics[ov.id] === 'number') ? data.metrics[ov.id] : 50;
        const barColor = EmelleGeo.interpolateColor(val / 100, ov.palette);
        return `
          <div class="metric-row" data-overlay-jump="${escapeHtml(ov.id)}" title="Clique para visualizar camada '${escapeHtml(ov.name)}' no mapa">
            <div class="metric-head">
              <span>${ov.icon || '📊'} ${escapeHtml(ov.name)}</span>
              <strong>${val}${escapeHtml(ov.unit || '')}</strong>
            </div>
            <div class="metric-track">
              <div class="metric-fill" style="width:${val}%; background:${barColor};"></div>
            </div>
          </div>
        `;
      }).join('');

      content.innerHTML = `
        <div class="info-pad">
          <div class="info-kicker">
            <span class="cat-dot" style="background:#475569">🏘️</span>
            <span>Distrito de Emelle</span>
          </div>
          <h2 class="info-title">${escapeHtml(data.displayName || geoDist.rawName)}</h2>
          <div class="info-meta-pills">
            ${data.faction ? `<span class="meta-pill">⚑ ${escapeHtml(data.faction)}</span>` : ''}
            ${data.population ? `<span class="meta-pill">👥 ${escapeHtml(data.population)}</span>` : ''}
          </div>
          <p class="info-desc">${escapeHtml(data.description || 'Sem descrição cadastrada para este distrito.')}</p>

          <div class="info-section-title">Indicadores do Distrito</div>
          <div class="metrics-list">${metricsHtml}</div>

          ${districtPois.length ? `
            <div class="info-section-title">Locais neste Distrito (${districtPois.length})</div>
            <div class="mini-poi-list">
              ${districtPois.map(p => {
                const c = state.world.poiCategories.find(x => x.id === p.category) || { icon: '★' };
                return `<button class="mini-poi-btn" data-poi-id="${escapeHtml(p.id)}"><span>${c.icon}</span> ${escapeHtml(p.name)}</button>`;
              }).join('')}
            </div>
          ` : ''}

          ${totalDistBuildings ? `
            <div class="info-section-title">Imóveis no Distrito (${totalDistBuildings.toLocaleString('pt-BR')})</div>
            <div class="info-meta-pills">${kindSummaryHtml}</div>
          ` : ''}

          ${featuredBuildings.length ? `
            <div class="info-section-title">Marcos e Destaques no Distrito</div>
            <div class="mini-poi-list">
              ${featuredBuildings.map(([bId, bData]) => {
                const km = (state.world.buildingKinds || []).find(k => k.id === bData.kind) || { color: '#64748b' };
                return `<button class="mini-poi-btn" data-building-id="${escapeHtml(bId)}"><span class="roof-swatch" style="background:${escapeHtml(km.color)}"></span> ${escapeHtml(formatBuildingLabel(bId, bData))}</button>`;
              }).join('')}
            </div>
          ` : ''}

          ${state.isAdmin && data.gmNotes ? `
            <div class="gm-notes-box">
              <div class="gm-notes-head">🔒 Notas do Mestre</div>
              <p>${escapeHtml(data.gmNotes)}</p>
            </div>
          ` : ''}

          ${state.isAdmin ? `
            <div class="info-actions">
              <button class="btn btn-sm btn-primary" id="btn-edit-district">✏️ Editar Distrito e Índices</button>
            </div>
          ` : ''}
        </div>
      `;

      content.querySelectorAll('[data-overlay-jump]').forEach(el => {
        el.onclick = () => setActiveOverlay(el.getAttribute('data-overlay-jump'));
      });
      content.querySelectorAll('[data-poi-id]').forEach(el => {
        el.onclick = () => {
          const p = state.world.pois.find(x => x.id === el.getAttribute('data-poi-id'));
          if (p) {
            camera.flyTo(p.x, p.y, Math.max(camera.zoom, 1.8), 450);
            selectItem('poi', p.id);
          }
        };
      });
      content.querySelectorAll('[data-building-id]').forEach(el => {
        el.onclick = () => {
          const bId = el.getAttribute('data-building-id');
          const bGeo = renderer.buildingsById[bId];
          if (bGeo) {
            camera.flyTo(bGeo.centroid[0], bGeo.centroid[1], Math.max(camera.zoom, 2.8), 480);
            selectItem('building', bId);
          }
        };
      });
      if (state.isAdmin) {
        content.querySelector('#btn-edit-district').onclick = () => openDistrictModal(id);
      }
    } else if (type === 'street') {
      const st = state.world.streets.find(s => s.id === id);
      if (!st) { closeInfoCard(); return; }
      const pts = getStreetPoints(st);
      const lenMeters = pts ? Math.round(EmelleGeo.polylineLength(pts) * (state.world.metersPerUnit || 1.5)) : 0;
      const lenStr = lenMeters >= 1000 ? `${(lenMeters / 1000).toFixed(2)} km` : `${lenMeters} m`;

      const streetTitle = st.name && st.name.trim() ? st.name : `Via sem nome (${st.id})`;
      content.innerHTML = `
        <div class="info-pad">
          <div class="info-kicker">
            <span class="cat-dot" style="background:#d97706">🛣️</span>
            <span>${escapeHtml(STREET_TYPES[st.type] || 'Via')}</span>
          </div>
          <h2 class="info-title">${escapeHtml(streetTitle)}</h2>
          <div class="info-meta-pills">
            <span class="meta-pill">📏 Extensão: ${lenStr}</span>
          </div>
          <p class="info-desc">${escapeHtml(st.description || 'Via urbana de Emelle.')}</p>
          ${state.isAdmin ? `
            <div class="info-actions">
              <button class="btn btn-sm btn-primary" id="btn-edit-selected">✏️ Editar Dados</button>
              <button class="btn btn-sm btn-secondary" id="btn-edit-street-path">📐 Editar Traçado</button>
              <button class="btn btn-sm btn-danger" id="btn-delete-selected">🗑️ Excluir</button>
            </div>
          ` : ''}
        </div>
      `;

      if (state.isAdmin) {
        content.querySelector('#btn-edit-selected').onclick = () => openStreetModal(st);
        content.querySelector('#btn-edit-street-path').onclick = () => startStreetPathEdit(st);
        content.querySelector('#btn-delete-selected').onclick = () => {
          if (confirm(`Remover a via "${st.name}"?`)) {
            state.world.streets = state.world.streets.filter(s => s.id !== st.id);
            saveWorldLocal();
            closeInfoCard();
            showToast('Rua removida.', 'info');
          }
        };
      }
    } else if (type === 'transit') {
      const line = state.world.transitLines.find(l => l.id === id);
      if (!line) { closeInfoCard(); return; }
      const modeMeta = TRANSIT_MODES[line.mode] || TRANSIT_MODES.tram;
      const lenMeters = Math.round(EmelleGeo.polylineLength(line.points || []) * (state.world.metersPerUnit || 1.5));
      const lenStr = lenMeters >= 1000 ? `${(lenMeters / 1000).toFixed(2)} km` : `${lenMeters} m`;

      content.innerHTML = `
        <div class="info-pad">
          <div class="info-kicker">
            <span class="transit-pill" style="background:${escapeHtml(line.color)}">${escapeHtml(line.code || modeMeta.icon)}</span>
            <span>${modeMeta.icon} ${escapeHtml(modeMeta.label)}</span>
          </div>
          <h2 class="info-title">${escapeHtml(line.name)}</h2>
          <div class="info-meta-pills">
            ${line.fare ? `<span class="meta-pill">🪙 ${escapeHtml(line.fare)}</span>` : ''}
            ${line.frequency ? `<span class="meta-pill">⏱️ ${escapeHtml(line.frequency)}</span>` : ''}
            <span class="meta-pill">📏 ${lenStr}</span>
          </div>
          <p class="info-desc">${escapeHtml(line.description || 'Linha de transporte público de Emelle.')}</p>

          ${line.stops && line.stops.length ? `
            <div class="info-section-title">Paradas / Estações (${line.stops.length})</div>
            <div class="stops-timeline" style="--line-color:${escapeHtml(line.color)}">
              ${line.stops.map((s, idx) => `
                <button class="stop-row" data-stop-idx="${idx}">
                  <span class="stop-dot"></span>
                  <span class="stop-name">${escapeHtml(s.name)}</span>
                </button>
              `).join('')}
            </div>
          ` : ''}

          ${state.isAdmin ? `
            <div class="info-actions">
              <button class="btn btn-sm btn-primary" id="btn-edit-selected">✏️ Editar Linha</button>
              <button class="btn btn-sm btn-danger" id="btn-delete-selected">🗑️ Excluir</button>
            </div>
          ` : ''}
        </div>
      `;

      content.querySelectorAll('[data-stop-idx]').forEach(btn => {
        btn.onclick = () => {
          const stop = line.stops[Number(btn.getAttribute('data-stop-idx'))];
          if (stop) camera.flyTo(stop.x, stop.y, Math.max(camera.zoom, 1.9), 420);
        };
      });

      if (state.isAdmin) {
        content.querySelector('#btn-edit-selected').onclick = () => openTransitModal(line);
        content.querySelector('#btn-delete-selected').onclick = () => {
          if (confirm(`Excluir a linha "${line.name}"?`)) {
            state.world.transitLines = state.world.transitLines.filter(l => l.id !== line.id);
            saveWorldLocal();
            refreshTransitList();
            closeInfoCard();
            showToast('Linha de transporte excluída.', 'info');
          }
        };
      }
    }

    card.classList.remove('hidden');
  }

  // ==================== FERRAMENTAS E MODAIS DE GESTÃO ====================

  function openModal(title, bodyHtml, footerButtons) {
    $('modal-title').textContent = title;
    $('modal-body').innerHTML = bodyHtml;
    const footer = $('modal-footer');
    footer.innerHTML = '';
    for (const btnCfg of footerButtons) {
      const btn = document.createElement('button');
      btn.className = `btn ${btnCfg.className || 'btn-ghost'}`;
      btn.textContent = btnCfg.label;
      btn.onclick = btnCfg.onClick;
      footer.appendChild(btn);
    }
    $('modal-backdrop').classList.remove('hidden');
  }

  function closeModal() {
    $('modal-backdrop').classList.add('hidden');
  }

  function openPoiModal(existingPoi, x, y) {
    const isEdit = Boolean(existingPoi);
    const px = isEdit ? existingPoi.x : Math.round(x * 10) / 10;
    const py = isEdit ? existingPoi.y : Math.round(y * 10) / 10;
    const dist = EmelleGeo.findDistrictAt([px, py], renderer.districts);
    const distLabel = dist
      ? ((state.world.districts[dist.id] && state.world.districts[dist.id].displayName) || dist.rawName)
      : 'Arredores de Emelle';

    const catOptions = state.world.poiCategories.map(c =>
      `<option value="${escapeHtml(c.id)}" ${(isEdit ? existingPoi.category : 'landmark') === c.id ? 'selected' : ''}>${c.icon} ${escapeHtml(c.label)}</option>`
    ).join('');

    openModal(
      isEdit ? 'Editar Ponto de Interesse' : 'Novo Ponto de Interesse',
      `
        <div class="form-hint">📍 Distrito detectado automaticamente: <strong>${escapeHtml(distLabel)}</strong> (${Math.round(px)}, ${Math.round(py)})</div>
        <div class="form-group">
          <label>Nome do Local *</label>
          <input type="text" id="f-poi-name" value="${escapeHtml(isEdit ? existingPoi.name : '')}" placeholder="Ex: Taverna do Dragão Dourado" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Categoria</label>
            <select id="f-poi-cat">${catOptions}</select>
          </div>
          <div class="form-group">
            <label>Tags (separadas por vírgula)</label>
            <input type="text" id="f-poi-tags" value="${escapeHtml(isEdit && existingPoi.tags ? existingPoi.tags.join(', ') : '')}" placeholder="Mercado, Rumores, NPC" />
          </div>
        </div>
        <div class="form-group">
          <label>Descrição (visível para jogadores)</label>
          <textarea id="f-poi-desc" rows="3" placeholder="Conte a história, ambiente e informações públicas do local...">${escapeHtml(isEdit ? existingPoi.description : '')}</textarea>
        </div>
        <div class="form-group">
          <label>URL de Imagem (opcional)</label>
          <input type="url" id="f-poi-img" value="${escapeHtml(isEdit ? existingPoi.imageUrl : '')}" placeholder="https://..." />
        </div>
        <div class="gm-form-section">
          <div class="form-group">
            <label>🔒 Notas do Mestre (nunca visível para jogadores)</label>
            <textarea id="f-poi-gm" rows="2" placeholder="Segredos, armadilhas, senhas, ganchos de aventura...">${escapeHtml(isEdit ? existingPoi.gmNotes : '')}</textarea>
          </div>
          <label class="toggle-row">
            <input type="checkbox" id="f-poi-secret" ${isEdit && existingPoi.secret ? 'checked' : ''} />
            <span>👁️ Pin Secreto (ocultar completamente para jogadores)</span>
          </label>
        </div>
      `,
      [
        { label: 'Cancelar', className: 'btn-ghost', onClick: closeModal },
        {
          label: isEdit ? 'Salvar Alterações' : 'Criar Pin',
          className: 'btn-primary',
          onClick: () => {
            const name = $('f-poi-name').value.trim();
            if (!name) { showToast('Informe o nome do local.', 'error'); return; }
            const tags = $('f-poi-tags').value.split(',').map(t => t.trim()).filter(Boolean);
            const payload = {
              id: isEdit ? existingPoi.id : EmelleGeo.uid('poi'),
              name,
              category: $('f-poi-cat').value,
              x: px,
              y: py,
              description: $('f-poi-desc').value.trim(),
              tags,
              imageUrl: $('f-poi-img').value.trim(),
              gmNotes: $('f-poi-gm').value.trim(),
              secret: $('f-poi-secret').checked
            };
            if (isEdit) {
              const idx = state.world.pois.findIndex(p => p.id === existingPoi.id);
              if (idx >= 0) state.world.pois[idx] = payload;
            } else {
              state.world.pois.push(payload);
            }
            saveWorldLocal();
            closeModal();
            setTool('select');
            selectItem('poi', payload.id);
            showToast(isEdit ? 'Ponto atualizado!' : 'Novo pin adicionado ao mapa!', 'success');
          }
        }
      ]
    );
    setTimeout(() => $('f-poi-name')?.focus(), 50);
  }

  function openLightbox(src, caption) {
    if (!src) return;
    $('lightbox-img').src = src;
    $('lightbox-caption').textContent = caption || '';
    $('lightbox-backdrop').classList.remove('hidden');
  }

  function closeLightbox() {
    $('lightbox-backdrop').classList.add('hidden');
    $('lightbox-img').src = '';
  }

  async function fetchFacadeApiStatus() {
    try {
      const r = await fetch('/api/facade-status', { cache: 'no-store' });
      if (!r.ok) return { serverOnline: false, hasKey: false };
      return await r.json();
    } catch (_) {
      return { serverOnline: false, hasKey: false };
    }
  }

  function openBuildingModal(buildingId) {
    const bGeo = renderer.buildingsById[buildingId];
    if (!bGeo) return;
    if (!state.world.buildings) state.world.buildings = {};
    const existing = state.world.buildings[buildingId];
    const isEdit = Boolean(existing);
    const dist = EmelleGeo.findDistrictAt(bGeo.centroid, renderer.districts);
    const distLabel = getAreaLabelForPoint(bGeo.centroid, dist);
    const areaSqm = buildingAreaSqm(bGeo);

    const kinds = state.world.buildingKinds || window.EMELLE_DEFAULT_WORLD.buildingKinds;
    const initKind = isEdit && kinds.some(k => k.id === existing.kind) ? existing.kind : 'shop';
    const initKindObj = kinds.find(k => k.id === initKind) || kinds[0];
    const initColor = initKindObj.color;
    const initImg = isEdit ? (existing.imageUrl || '') : '';

    const kindOpts = kinds.map(k =>
      `<option value="${escapeHtml(k.id)}" ${initKind === k.id ? 'selected' : ''}>${escapeHtml(k.label)}</option>`
    ).join('');

    const statuses = ['Ativo', 'À Venda', 'Alugável', 'Abandonado', 'Em Ruínas', 'Acesso Restrito'];
    const curStatus = isEdit ? (existing.status || 'Ativo') : 'Ativo';
    const statusOpts = statuses.map(s =>
      `<option value="${escapeHtml(s)}" ${curStatus === s ? 'selected' : ''}>${escapeHtml(s)}</option>`
    ).join('');

    const archOpts = EmelleFacadeStudio.ARCH_STYLES.map(a =>
      `<option value="${escapeHtml(a.id)}">${escapeHtml(a.label)}</option>`
    ).join('');

    const savedModel = localStorage.getItem(FACADE_MODEL_KEY) || EmelleFacadeStudio.MODEL_PRESETS[0].id;
    const isPresetModel = EmelleFacadeStudio.MODEL_PRESETS.some(m => m.id === savedModel);
    const modelOpts = EmelleFacadeStudio.MODEL_PRESETS.map(m =>
      `<option value="${escapeHtml(m.id)}" ${savedModel === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
    ).join('') + `<option value="__custom__" ${!isPresetModel ? 'selected' : ''}>Outro modelo (ex: Nano Banana 3 ID)...</option>`;

    openModal(
      isEdit ? `Editar ${formatBuildingLabel(buildingId, existing)}` : `Cadastrar Edifício #${bGeo.number}`,
      `
        <div class="form-hint">🏠 <strong>Edifício #${bGeo.number}</strong> · 📍 <strong>${escapeHtml(distLabel)}</strong> · 📐 Área estimada: <strong>~${areaSqm} m²</strong></div>
        <div class="form-group">
          <label>Nome do Imóvel / Estabelecimento (opcional — residências podem ficar só com #${bGeo.number})</label>
          <input type="text" id="f-bld-name" value="${escapeHtml(isEdit ? existing.name : '')}" placeholder="Deixe vazio para exibir apenas #${bGeo.number} (ex: residências)" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Tipo de Imóvel</label>
            <select id="f-bld-kind">${kindOpts}</select>
          </div>
          <div class="form-group">
            <label>Status</label>
            <select id="f-bld-status">${statusOpts}</select>
          </div>
        </div>
        <div class="roof-color-auto" id="roof-color-auto">
          <span class="roof-swatch-lg" id="f-bld-color-swatch" style="background:${escapeHtml(initColor)}"></span>
          <span>Cor do telhado no mapa definida automaticamente pelo tipo: <strong id="f-bld-color-label">${escapeHtml(initKindObj.label)}</strong></span>
          <input type="hidden" id="f-bld-color" value="${escapeHtml(initColor)}" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Proprietário / Facção / NPC</label>
            <input type="text" id="f-bld-owner" value="${escapeHtml(isEdit ? existing.owner || '' : '')}" placeholder="Ex: Grupo dos Jogadores, Família Lind..." />
          </div>
          <div class="form-group">
            <label>Andares / Porte</label>
            <input type="text" id="f-bld-floors" value="${escapeHtml(isEdit ? existing.floors || '' : '')}" placeholder="Ex: 3 andares + térreo comercial" />
          </div>
        </div>
        <div class="form-group">
          <label>Preço / Aluguel em Tols (1 tol = US$ 1,15)</label>
          <input type="text" id="f-bld-price" value="${escapeHtml(isEdit ? existing.price || '' : '')}" placeholder="Ex: 1.850 tols/mês ou 2.400.000 tols" />
        </div>
        <div class="form-group">
          <label>Descrição (visível para jogadores)</label>
          <textarea id="f-bld-desc" rows="2" placeholder="Fachada, interior, o que funciona aqui em 2026...">${escapeHtml(isEdit ? existing.description || '' : '')}</textarea>
        </div>

        <!-- Estúdio de Fachada Procedural (Nano Banana / Emelle 2026) -->
        <div class="facade-studio-box">
          <div class="facade-studio-head">
            <div>
              <strong>🏛️ Gerar Fachada Procedural (Emelle · 2026)</strong>
              <div class="facade-sub">Usa a planta baixa real e os vizinhos do mapa como guia 3D para o Nano Banana</div>
            </div>
            <button type="button" class="btn btn-sm btn-ghost" id="btn-rotate-facade" title="Alternar qual face aberta do prédio será fotografada">🔄 Girar Frente</button>
          </div>

          <div class="geo-chips" id="facade-geo-chips"></div>

          <div class="facade-guides-grid">
            <div class="facade-guide-card">
              <div class="guide-cap">Planta de Topo (Câmera em vermelho)</div>
              <canvas id="canvas-mini-plan" width="240" height="230"></canvas>
            </div>
            <div class="facade-guide-card">
              <div class="guide-cap">Guia 3D enviado à IA (Prédio + Vizinhos)</div>
              <canvas id="canvas-massing-3d" width="384" height="256"></canvas>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label>Estilo da Imagem</label>
              <select id="f-fac-render">
                <option value="photorealistic">📸 Fotografia Realista (2026)</option>
                <option value="illustrated">🎨 Ilustração Arquitetônica Simplificada</option>
              </select>
            </div>
            <div class="form-group">
              <label>Referência Arquitetônica</label>
              <select id="f-fac-arch">${archOpts}</select>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group" style="flex:1.4">
              <label>Modelo Nano Banana / Gemini</label>
              <select id="f-fac-model">${modelOpts}</select>
            </div>
            <div class="form-group ${isPresetModel ? 'hidden' : ''}" id="wrap-custom-model" style="flex:1">
              <label>ID do Modelo</label>
              <input type="text" id="f-fac-custom-model" value="${escapeHtml(isPresetModel ? '' : savedModel)}" placeholder="ex: gemini-3-pro-image-preview" />
            </div>
          </div>

          <div class="form-group">
            <label>Detalhes extras para a fachada (opcional)</label>
            <input type="text" id="f-fac-extra" placeholder="Ex: tarde nublada, bicicletas na calçada, toldo verde-escuro, café no térreo..." />
          </div>

          <div class="facade-actions">
            <button type="button" class="btn btn-sm btn-primary" id="btn-gen-facade">✨ Gerar via API</button>
            <button type="button" class="btn btn-sm btn-secondary" id="btn-copy-facade-prompt" title="Copiar prompt pronto + baixar guia 3D para colar no Gemini Web / AI Studio gratuitamente">📋 Prompt + Guia 3D</button>
            <label class="btn btn-sm btn-ghost file-btn" title="Enviar imagem salva do PC (ou pressione Ctrl+V para colar da área de transferência)">
              ⬆️ Enviar Foto
              <input type="file" id="inp-upload-facade" accept="image/*" hidden />
            </label>
            <button type="button" class="btn btn-sm btn-ghost" id="btn-toggle-api-key">🔑 API Key</button>
          </div>
          <div class="facade-sub">💡 <strong>Fluxo gratuito:</strong> clique em <em>Prompt + Guia 3D</em>, gere no Gemini Web/AI Studio e depois clique em <em>Enviar Foto</em> ou dê <strong>Ctrl+V</strong> aqui dentro!</div>

          <div class="api-key-inline hidden" id="api-key-inline">
            <div class="api-key-status" id="api-key-status">Verificando servidor local...</div>
            <div class="form-row" style="align-items:center;">
              <input type="password" id="f-inline-api-key" placeholder="Cole sua GEMINI_API_KEY (salva só no seu servidor local)" style="flex:1;" />
              <button type="button" class="btn btn-sm btn-secondary" id="btn-save-inline-key">Salvar</button>
            </div>
          </div>

          <div class="facade-gen-status hidden" id="facade-gen-status"></div>

          <div class="facade-preview-wrap ${initImg ? '' : 'hidden'}" id="facade-preview-wrap">
            <img id="facade-preview-img" src="${escapeHtml(initImg)}" alt="Fachada do imóvel" />
            <div class="facade-preview-bar">
              <span>Imagem vinculada ao imóvel</span>
              <div>
                <button type="button" class="link-btn" id="btn-zoom-preview">🔍 Ampliar</button>
                <button type="button" class="link-btn" id="btn-remove-facade" style="color:var(--danger)">Remover</button>
              </div>
            </div>
          </div>

          <div class="form-group" style="margin-top:4px;">
            <label>Caminho ou URL da Imagem da Fachada (preenchido automaticamente ou manual)</label>
            <input type="text" id="f-bld-img" value="${escapeHtml(initImg)}" placeholder="data/facades/... ou https://..." />
          </div>
        </div>

        <div class="gm-form-section">
          <div class="form-group">
            <label>🔒 Notas do Mestre (oculto para jogadores)</label>
            <textarea id="f-bld-gm" rows="2" placeholder="Entradas secretas, cofres, segredos do dono...">${escapeHtml(isEdit ? existing.gmNotes || '' : '')}</textarea>
          </div>
          <label class="toggle-row">
            <input type="checkbox" id="f-bld-secret" ${isEdit && existing.secret ? 'checked' : ''} />
            <span>👁️ Imóvel Secreto (no Modo Jogador parece uma casa comum)</span>
          </label>
        </div>
      `,
      [
        ...(isEdit ? [{
          label: '🗑️ Remover',
          className: 'btn-danger',
          onClick: () => {
            if (confirm(`Remover cadastro de "${formatBuildingLabel(buildingId, existing)}"?`)) {
              delete state.world.buildings[buildingId];
              renderer.invalidateBuildingCache();
              saveWorldLocal();
              closeModal();
              closeInfoCard();
              requestRender();
              showToast('Edifício voltou a ser construção comum.', 'info');
            }
          }
        }] : []),
        { label: 'Cancelar', className: 'btn-ghost', onClick: closeModal },
        {
          label: isEdit ? 'Salvar Imóvel' : 'Cadastrar Imóvel',
          className: 'btn-primary',
          onClick: () => {
            const name = $('f-bld-name').value.trim();
            const chosenKind = $('f-bld-kind').value;
            const km = kinds.find(k => k.id === chosenKind) || kinds[0];
            state.world.buildings[buildingId] = {
              name,
              kind: chosenKind,
              color: km.color,
              status: $('f-bld-status').value,
              owner: $('f-bld-owner').value.trim(),
              floors: $('f-bld-floors').value.trim(),
              price: $('f-bld-price').value.trim(),
              description: $('f-bld-desc').value.trim(),
              imageUrl: $('f-bld-img').value.trim(),
              gmNotes: $('f-bld-gm').value.trim(),
              secret: $('f-bld-secret').checked,
              ...(isEdit && existing.notable ? { notable: true } : {}),
              ...(isEdit && existing.industrialStyle ? { industrialStyle: existing.industrialStyle } : {}),
              ...(isEdit && existing.industrialPark ? { industrialPark: existing.industrialPark } : {})
            };
            renderer.invalidateBuildingCache();
            saveWorldLocal();
            closeModal();
            selectItem('building', buildingId);
            requestRender();
            const lbl = formatBuildingLabel(buildingId, state.world.buildings[buildingId]);
            showToast(isEdit ? `${lbl} atualizado!` : `${lbl} cadastrado no mapa!`, 'success');
          }
        }
      ]
    );

    // ---- Lógica do Estúdio de Fachada Procedural ----
    let frontIdx = 0;
    let currentAnalysis = null;

    function getSelectedModelId() {
      const v = $('f-fac-model').value;
      if (v === '__custom__') return $('f-fac-custom-model').value.trim() || 'gemini-3.1-flash-image-preview';
      return v;
    }

    function updateFacadeGuides() {
      currentAnalysis = EmelleFacadeStudio.analyzeBuildingGeometry(renderer, state.world, buildingId, frontIdx);
      if (!currentAnalysis) return;
      const floorsCount = $('f-bld-floors').value.trim()
        ? EmelleFacadeStudio.parseFloorsCount($('f-bld-floors').value, currentAnalysis.areaSqm, currentAnalysis.metrics.wealth)
        : (currentAnalysis.targetFloors || EmelleFacadeStudio.parseFloorsCount('', currentAnalysis.areaSqm, currentAnalysis.metrics.wealth));
      const roofCol = $('f-bld-color').value;

      EmelleFacadeStudio.renderTopDownMiniPlan($('canvas-mini-plan'), currentAnalysis, roofCol);
      EmelleFacadeStudio.renderMassingGuide($('canvas-massing-3d'), currentAnalysis, {
        floorsCount,
        roofColor: roofCol
      });

      const chips = [
        `🧭 ${currentAnalysis.typologyLabel}`,
        `↔️ Frente ~${currentAnalysis.facadeWidthMeters}m × ${currentAnalysis.depthMeters}m`,
        `🏢 ~${floorsCount} pav.`,
        currentAnalysis.leftAttached ? '⬅️ Vizinho colado' : '⬅️ Aberto',
        currentAnalysis.rightAttached ? '➡️ Vizinho colado' : '➡️ Aberto',
        '📅 2026'
      ];
      $('facade-geo-chips').innerHTML = chips.map(c => `<span class="geo-chip">${escapeHtml(c)}</span>`).join('');
    }

    function collectFormForPrompt() {
      return {
        name: $('f-bld-name').value.trim(),
        kind: $('f-bld-kind').value,
        color: $('f-bld-color').value,
        status: $('f-bld-status').value,
        floors: $('f-bld-floors').value.trim(),
        description: $('f-bld-desc').value.trim(),
        renderStyle: $('f-fac-render').value,
        archStyle: $('f-fac-arch').value,
        extraPrompt: $('f-fac-extra').value.trim()
      };
    }

    function setFacadePreview(url) {
      $('f-bld-img').value = url || '';
      if (url) {
        $('facade-preview-img').src = url;
        $('facade-preview-wrap').classList.remove('hidden');
      } else {
        $('facade-preview-img').src = '';
        $('facade-preview-wrap').classList.add('hidden');
      }
    }

    updateFacadeGuides();

    $('btn-rotate-facade').onclick = () => {
      frontIdx++;
      updateFacadeGuides();
    };
    $('f-bld-floors').addEventListener('input', updateFacadeGuides);
    $('f-bld-img').addEventListener('change', () => setFacadePreview($('f-bld-img').value.trim()));
    $('btn-remove-facade').onclick = () => setFacadePreview('');
    $('btn-zoom-preview').onclick = () => openLightbox($('facade-preview-img').src, $('f-bld-name').value.trim() || 'Fachada do Imóvel');

    $('f-fac-model').onchange = () => {
      const isCustom = $('f-fac-model').value === '__custom__';
      $('wrap-custom-model').classList.toggle('hidden', !isCustom);
      if (!isCustom) localStorage.setItem(FACADE_MODEL_KEY, $('f-fac-model').value);
    };
    $('f-fac-custom-model').addEventListener('change', () => {
      const v = $('f-fac-custom-model').value.trim();
      if (v) localStorage.setItem(FACADE_MODEL_KEY, v);
    });

    // Painel inline de API Key
    $('btn-toggle-api-key').onclick = async () => {
      const panel = $('api-key-inline');
      panel.classList.toggle('hidden');
      if (!panel.classList.contains('hidden')) {
        const st = await fetchFacadeApiStatus();
        $('api-key-status').innerHTML = !st.serverOnline
          ? '⚠️ Abra o mapa via servidor local (<code>serve.ps1</code> em <code>http://localhost:8765</code>) para gerar imagens diretamente.'
          : (st.hasKey
            ? `✅ Chave Gemini configurada com segurança no servidor local (${st.keySource === 'env' ? 'variável de ambiente' : 'arquivo local protegido'}).`
            : '🔑 Nenhuma chave configurada ainda. Cole sua chave do Google AI Studio abaixo (ela nunca vai para os jogadores).');
      }
    };

    $('btn-save-inline-key').onclick = async () => {
      const k = $('f-inline-api-key').value.trim();
      try {
        const r = await fetch('/api/save-key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: k })
        });
        const data = await r.json();
        if (data.ok) {
          $('f-inline-api-key').value = '';
          $('api-key-status').textContent = data.hasKey
            ? '✅ Chave salva com segurança no servidor local (gemini.key.local)!'
            : 'Chave removida do servidor local.';
          showToast(data.hasKey ? 'Chave Gemini salva com segurança!' : 'Chave removida.', 'success');
        }
      } catch (_) {
        showToast('Servidor local não encontrado. Execute serve.ps1.', 'error');
      }
    };

    // Copiar prompt + baixar guia 3D (útil offline ou para colar no Google AI Studio)
    $('btn-copy-facade-prompt').onclick = () => {
      const promptText = EmelleFacadeStudio.buildFacadePrompt(currentAnalysis, collectFormForPrompt());
      copyToClipboard(promptText, 'Prompt arquitetônico (2026) copiado! Baixando guia 3D...');
      // Gera guia 3D em alta resolução (768x512) para download
      const hiCanvas = document.createElement('canvas');
      hiCanvas.width = 768;
      hiCanvas.height = 512;
      const floorsCount = EmelleFacadeStudio.parseFloorsCount($('f-bld-floors').value, currentAnalysis.areaSqm, currentAnalysis.metrics.wealth);
      EmelleFacadeStudio.renderMassingGuide(hiCanvas, currentAnalysis, { floorsCount, roofColor: $('f-bld-color').value });
      const a = document.createElement('a');
      a.href = hiCanvas.toDataURL('image/png');
      a.download = `guia3d_${buildingId}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    };

    // Upload / Colar (Ctrl+V) de imagem de fachada para salvar direto em data/facades/
    async function uploadFacadeDataUrl(dataUrl) {
      const statusBox = $('facade-gen-status');
      statusBox.className = 'facade-gen-status loading';
      statusBox.textContent = '⏳ Salvando imagem em data/facades/...';
      try {
        const resp = await fetch('/api/upload-facade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ buildingId, imageBase64: dataUrl })
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) throw new Error(data.error || 'Erro ao salvar imagem.');
        setFacadePreview(data.imageUrl);
        statusBox.className = 'facade-gen-status success';
        statusBox.textContent = `✅ Foto salva em ${data.imageUrl}! Clique em "Salvar Imóvel" para confirmar.`;
        showToast('Fachada salva e vinculada ao imóvel!', 'success');
      } catch (err) {
        // Fallback offline (file:// sem servidor): usa dataUrl diretamente se não for gigante
        setFacadePreview(dataUrl);
        statusBox.className = 'facade-gen-status success';
        statusBox.textContent = '✅ Imagem carregada localmente (abra via serve.ps1 para salvar em data/facades/).';
      }
    }

    function handleImageFile(file) {
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => uploadFacadeDataUrl(reader.result);
      reader.readAsDataURL(file);
    }

    $('inp-upload-facade').onchange = (e) => {
      if (e.target.files && e.target.files[0]) handleImageFile(e.target.files[0]);
      e.target.value = '';
    };

    const modalDialogEl = $('modal-dialog');
    const onPasteFacade = (e) => {
      if ($('modal-backdrop').classList.contains('hidden')) {
        window.removeEventListener('paste', onPasteFacade);
        return;
      }
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.type && item.type.startsWith('image/')) {
          e.preventDefault();
          handleImageFile(item.getAsFile());
          break;
        }
      }
    };
    window.addEventListener('paste', onPasteFacade);

    // Gerar Fachada via Nano Banana / Gemini API através do proxy seguro do serve.ps1
    $('btn-gen-facade').onclick = async () => {
      const btn = $('btn-gen-facade');
      const statusBox = $('facade-gen-status');
      const modelId = getSelectedModelId();
      localStorage.setItem(FACADE_MODEL_KEY, modelId);

      const promptText = EmelleFacadeStudio.buildFacadePrompt(currentAnalysis, collectFormForPrompt());

      // Renderiza o guia 3D em 768x512 para enviar como imagem de referência ao Nano Banana
      const hiCanvas = document.createElement('canvas');
      hiCanvas.width = 768;
      hiCanvas.height = 512;
      const floorsCount = EmelleFacadeStudio.parseFloorsCount($('f-bld-floors').value, currentAnalysis.areaSqm, currentAnalysis.metrics.wealth);
      EmelleFacadeStudio.renderMassingGuide(hiCanvas, currentAnalysis, { floorsCount, roofColor: $('f-bld-color').value });
      const massingBase64 = hiCanvas.toDataURL('image/png');

      btn.disabled = true;
      btn.textContent = '⏳ Gerando fachada...';
      statusBox.className = 'facade-gen-status loading';
      statusBox.textContent = `Enviando planta 3D + contexto de Emelle (2026) para ${modelId}...`;

      try {
        const resp = await fetch('/api/generate-facade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            buildingId,
            model: modelId,
            prompt: promptText,
            massingBase64
          })
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          throw new Error(data.error || 'Falha ao gerar imagem.');
        }
        setFacadePreview(data.imageUrl);
        statusBox.className = 'facade-gen-status success';
        statusBox.textContent = `✅ Fachada gerada e salva em ${data.imageUrl}! Clique em "Salvar Imóvel" para confirmar.`;
        showToast('Fachada procedural gerada com sucesso!', 'success');
      } catch (err) {
        statusBox.className = 'facade-gen-status error';
        statusBox.textContent = `❌ ${err.message}`;
        if (/chave|key/i.test(err.message)) {
          $('api-key-inline').classList.remove('hidden');
        }
      } finally {
        btn.disabled = false;
        btn.textContent = '✨ Gerar via API';
      }
    };

    // Sincroniza cor do telhado automaticamente ao trocar o tipo de imóvel
    $('f-bld-kind').onchange = () => {
      const km = kinds.find(k => k.id === $('f-bld-kind').value) || kinds[0];
      $('f-bld-color').value = km.color;
      $('f-bld-color-swatch').style.background = km.color;
      $('f-bld-color-label').textContent = km.label;
      if (km.id === 'for_sale') {
        $('f-bld-status').value = 'À Venda';
      }
      updateFacadeGuides();
    };

    setTimeout(() => $('f-bld-name')?.focus(), 50);
  }

  function openDistrictModal(districtId) {
    const geoDist = renderer.districts.find(d => d.id === districtId);
    if (!geoDist) return;
    if (!state.world.districts[districtId]) {
      state.world.districts[districtId] = { displayName: geoDist.rawName, metrics: {} };
    }
    const data = state.world.districts[districtId];
    if (!data.metrics) data.metrics = {};

    const slidersHtml = state.world.overlays.map(ov => {
      const val = typeof data.metrics[ov.id] === 'number' ? data.metrics[ov.id] : 50;
      return `
        <div class="form-group">
          <div class="range-head">
            <label>${ov.icon || '📊'} ${escapeHtml(ov.name)}</label>
            <strong id="val-metric-${escapeHtml(ov.id)}">${val}${escapeHtml(ov.unit || '')}</strong>
          </div>
          <input type="range" class="district-metric-slider" data-metric="${escapeHtml(ov.id)}" min="0" max="100" value="${val}" />
        </div>
      `;
    }).join('');

    openModal(
      `Editar Distrito: ${data.displayName || geoDist.rawName}`,
      `
        <div class="form-group">
          <label>Nome Exibido do Distrito</label>
          <input type="text" id="f-dist-name" value="${escapeHtml(data.displayName || geoDist.rawName)}" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Facção / Controle</label>
            <input type="text" id="f-dist-faction" value="${escapeHtml(data.faction || '')}" placeholder="Ex: Conselho das Guildas" />
          </div>
          <div class="form-group">
            <label>População Estimada</label>
            <input type="text" id="f-dist-pop" value="${escapeHtml(data.population || '')}" placeholder="Ex: ~4.500" />
          </div>
        </div>
        <div class="form-group">
          <label>Descrição do Distrito</label>
          <textarea id="f-dist-desc" rows="3">${escapeHtml(data.description || '')}</textarea>
        </div>
        <div class="info-section-title">Índices das Camadas Sobrepostas (0–100)</div>
        ${slidersHtml}
        <div class="gm-form-section">
          <div class="form-group">
            <label>🔒 Notas do Mestre</label>
            <textarea id="f-dist-gm" rows="2">${escapeHtml(data.gmNotes || '')}</textarea>
          </div>
        </div>
      `,
      [
        { label: 'Cancelar', className: 'btn-ghost', onClick: closeModal },
        {
          label: 'Salvar Distrito',
          className: 'btn-primary',
          onClick: () => {
            data.displayName = $('f-dist-name').value.trim() || geoDist.rawName;
            data.faction = $('f-dist-faction').value.trim();
            data.population = $('f-dist-pop').value.trim();
            data.description = $('f-dist-desc').value.trim();
            data.gmNotes = $('f-dist-gm').value.trim();
            document.querySelectorAll('.district-metric-slider').forEach(inp => {
              data.metrics[inp.getAttribute('data-metric')] = Number(inp.value);
            });
            saveWorldLocal();
            closeModal();
            selectItem('district', districtId);
            showToast(`Distrito "${data.displayName}" atualizado!`, 'success');
          }
        }
      ]
    );

    // Preview ao vivo ao mover sliders!
    document.querySelectorAll('.district-metric-slider').forEach(inp => {
      inp.oninput = () => {
        const key = inp.getAttribute('data-metric');
        const ov = state.world.overlays.find(o => o.id === key);
        const lbl = $('val-metric-' + key);
        if (lbl) lbl.textContent = `${inp.value}${ov?.unit || ''}`;
        data.metrics[key] = Number(inp.value);
        requestRender();
      };
    });
  }

  function openNewOverlayModal() {
    const presetOpts = PALETTE_PRESETS.map((p, idx) =>
      `<option value="${idx}">${escapeHtml(p.name)}</option>`
    ).join('');

    openModal(
      'Nova Camada Sobreposta',
      `
        <div class="form-hint">Crie qualquer métrica temática (ex: Presença Arcana, Saneamento, Aluguel, Religiosidade) e pinte os 13 distritos com ela!</div>
        <div class="form-row">
          <div class="form-group" style="flex:2">
            <label>Nome da Camada *</label>
            <input type="text" id="f-ov-name" placeholder="Ex: Presença Arcana" />
          </div>
          <div class="form-group" style="flex:0.7">
            <label>Ícone</label>
            <input type="text" id="f-ov-icon" value="✨" maxlength="4" />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Rótulo Mínimo (0)</label>
            <input type="text" id="f-ov-low" value="Baixo" />
          </div>
          <div class="form-group">
            <label>Rótulo Máximo (100)</label>
            <input type="text" id="f-ov-high" value="Muito Alto" />
          </div>
        </div>
        <div class="form-group">
          <label>Paleta de Cores</label>
          <select id="f-ov-palette">${presetOpts}</select>
        </div>
        <div class="form-group">
          <label>Descrição</label>
          <input type="text" id="f-ov-desc" placeholder="O que esta camada representa na cidade?" />
        </div>
      `,
      [
        { label: 'Cancelar', className: 'btn-ghost', onClick: closeModal },
        {
          label: 'Criar Camada',
          className: 'btn-primary',
          onClick: () => {
            const name = $('f-ov-name').value.trim();
            if (!name) { showToast('Informe um nome para a camada.', 'error'); return; }
            const ovId = EmelleGeo.uid('ov');
            const preset = PALETTE_PRESETS[Number($('f-ov-palette').value)] || PALETTE_PRESETS[0];
            state.world.overlays.push({
              id: ovId,
              name,
              icon: $('f-ov-icon').value.trim() || '📊',
              lowLabel: $('f-ov-low').value.trim() || 'Baixo',
              highLabel: $('f-ov-high').value.trim() || 'Alto',
              unit: '%',
              palette: clone(preset.stops),
              description: $('f-ov-desc').value.trim()
            });
            // Inicializa valor 50 para cada distrito
            for (const d of renderer.districts) {
              if (!state.world.districts[d.id]) state.world.districts[d.id] = { displayName: d.rawName, metrics: {} };
              if (!state.world.districts[d.id].metrics) state.world.districts[d.id].metrics = {};
              state.world.districts[d.id].metrics[ovId] = 50;
            }
            saveWorldLocal();
            closeModal();
            refreshOverlayPanel();
            setActiveOverlay(ovId);
            showToast(`Camada "${name}" criada! Clique nos distritos para ajustar os valores.`, 'success');
          }
        }
      ]
    );
    setTimeout(() => $('f-ov-name')?.focus(), 50);
  }

  function openStreetModal(streetObj) {
    const isEdit = Boolean(streetObj && streetObj.id);
    const typeOpts = Object.entries(STREET_TYPES).map(([k, lbl]) =>
      `<option value="${k}" ${(streetObj?.type || 'street') === k ? 'selected' : ''}>${escapeHtml(lbl)}</option>`
    ).join('');

    openModal(
      isEdit ? 'Editar Rua / Avenida' : 'Salvar Nova Via',
      `
        <div class="form-group">
          <label>Nome da Via (opcional — pode deixar em branco para nomear depois)</label>
          <input type="text" id="f-st-name" value="${escapeHtml(streetObj?.name || '')}" placeholder="Deixe vazio para preencher o nome e lore depois" />
        </div>
        <div class="form-group">
          <label>Hierarquia da Via (define quando o nome aparece no zoom)</label>
          <select id="f-st-type">${typeOpts}</select>
        </div>
        <div class="form-group">
          <label>Descrição / Notas Históricas (opcional)</label>
          <textarea id="f-st-desc" rows="3" placeholder="Pode deixar em branco por enquanto...">${escapeHtml(streetObj?.description || '')}</textarea>
        </div>
      `,
      [
        ...(isEdit ? [{
          label: '📐 Editar Traçado',
          className: 'btn-secondary',
          onClick: () => {
            closeModal();
            startStreetPathEdit(streetObj);
          }
        }] : []),
        {
          label: 'Cancelar',
          className: 'btn-ghost',
          onClick: () => {
            state.draft = null;
            updateDraftBar();
            closeModal();
            requestRender();
          }
        },
        {
          label: isEdit ? 'Salvar Via' : 'Criar Via',
          className: 'btn-primary',
          onClick: () => {
            const name = $('f-st-name').value.trim();
            const payload = {
              id: isEdit ? streetObj.id : EmelleGeo.uid('st'),
              name,
              type: $('f-st-type').value,
              baseRoadIndex: streetObj?.baseRoadIndex ?? null,
              points: streetObj?.points || null,
              description: $('f-st-desc').value.trim()
            };
            if (isEdit) {
              const idx = state.world.streets.findIndex(s => s.id === streetObj.id);
              if (idx >= 0) state.world.streets[idx] = payload;
            } else {
              state.world.streets.push(payload);
            }
            state.draft = null;
            updateDraftBar();
            saveWorldLocal();
            closeModal();
            setTool('select');
            selectItem('street', payload.id);
            showToast(name ? `Via "${name}" salva!` : 'Traçado de via salvo (em branco)!', 'success');
          }
        }
      ]
    );
    setTimeout(() => $('f-st-name')?.focus(), 50);
  }

  function openTransitModal(lineObj) {
    const isEdit = Boolean(lineObj && lineObj.id);
    const modeOpts = Object.entries(TRANSIT_MODES).map(([k, m]) =>
      `<option value="${k}" ${(lineObj?.mode || 'tram') === k ? 'selected' : ''}>${m.icon} ${escapeHtml(m.label)}</option>`
    ).join('');

    const stops = clone(lineObj?.stops || []);

    const stopsHtml = stops.length
      ? stops.map((s, idx) => `
          <div class="stop-edit-row">
            <span class="stop-num">${idx + 1}</span>
            <input type="text" class="f-stop-name" data-idx="${idx}" value="${escapeHtml(s.name)}" placeholder="Nome da estação" />
          </div>
        `).join('')
      : '<div class="form-hint">Nenhuma parada marcada nesta linha.</div>';

    openModal(
      isEdit ? 'Editar Linha de Transporte' : 'Nova Linha de Transporte Público',
      `
        <div class="form-row">
          <div class="form-group" style="flex:0.6">
            <label>Código</label>
            <input type="text" id="f-tr-code" value="${escapeHtml(lineObj?.code || 'L' + (state.world.transitLines.length + 1))}" maxlength="5" placeholder="L2" />
          </div>
          <div class="form-group" style="flex:2">
            <label>Nome da Linha *</label>
            <input type="text" id="f-tr-name" value="${escapeHtml(lineObj?.name || '')}" placeholder="Ex: Expresso do Porto" />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Modal / Transporte</label>
            <select id="f-tr-mode">${modeOpts}</select>
          </div>
          <div class="form-group">
            <label>Cor da Linha</label>
            <input type="color" id="f-tr-color" value="${escapeHtml(lineObj?.color || '#e11d48')}" />
          </div>
          <div class="form-group">
            <label>Traço</label>
            <select id="f-tr-style">
              <option value="solid" ${(lineObj?.style || 'solid') === 'solid' ? 'selected' : ''}>Contínua</option>
              <option value="dashed" ${lineObj?.style === 'dashed' ? 'selected' : ''}>Tracejada</option>
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Tarifa</label>
            <input type="text" id="f-tr-fare" value="${escapeHtml(lineObj?.fare || '2 cobres')}" placeholder="Ex: 2 cobres" />
          </div>
          <div class="form-group">
            <label>Frequência</label>
            <input type="text" id="f-tr-freq" value="${escapeHtml(lineObj?.frequency || 'A cada 20 min')}" placeholder="Ex: A cada 15 min" />
          </div>
        </div>
        <div class="form-group">
          <label>Descrição</label>
          <textarea id="f-tr-desc" rows="2">${escapeHtml(lineObj?.description || '')}</textarea>
        </div>
        <div class="info-section-title">Nomes das Paradas (${stops.length})</div>
        <div class="stops-edit-list">${stopsHtml}</div>
      `,
      [
        ...(isEdit ? [{
          label: '📐 Editar Traçado',
          className: 'btn-secondary',
          onClick: () => {
            closeModal();
            startStreetPathEdit(streetObj);
          }
        }] : []),
        {
          label: 'Cancelar',
          className: 'btn-ghost',
          onClick: () => {
            state.draft = null;
            updateDraftBar();
            closeModal();
            requestRender();
          }
        },
        {
          label: isEdit ? 'Salvar Linha' : 'Criar Linha',
          className: 'btn-primary',
          onClick: () => {
            const name = $('f-tr-name').value.trim();
            if (!name) { showToast('Informe o nome da linha de transporte.', 'error'); return; }
            document.querySelectorAll('.f-stop-name').forEach(inp => {
              const i = Number(inp.getAttribute('data-idx'));
              if (stops[i]) stops[i].name = inp.value.trim() || `Parada ${i + 1}`;
            });
            const payload = {
              id: isEdit ? lineObj.id : EmelleGeo.uid('tr'),
              code: $('f-tr-code').value.trim(),
              name,
              mode: $('f-tr-mode').value,
              color: $('f-tr-color').value,
              style: $('f-tr-style').value,
              fare: $('f-tr-fare').value.trim(),
              frequency: $('f-tr-freq').value.trim(),
              description: $('f-tr-desc').value.trim(),
              visible: true,
              points: lineObj.points,
              stops
            };
            if (isEdit) {
              const idx = state.world.transitLines.findIndex(l => l.id === lineObj.id);
              if (idx >= 0) state.world.transitLines[idx] = payload;
            } else {
              state.world.transitLines.push(payload);
            }
            state.draft = null;
            updateDraftBar();
            saveWorldLocal();
            refreshTransitList();
            closeModal();
            setTool('select');
            selectItem('transit', payload.id);
            showToast(`Linha "${name}" salva!`, 'success');
          }
        }
      ]
    );
    setTimeout(() => $('f-tr-name')?.focus(), 50);
  }

  // ==================== PUBLICAÇÃO, LINK PARA JOGADORES E BACKUP ====================

  function openPublishModal() {
    openModal(
      'Publicar e Compartilhar com Jogadores',
      `
        <div class="publish-card">
          <h3>🔗 1. Link Somente Leitura (Rápido)</h3>
          <p>Gera um link travado no <strong>Modo Jogador</strong> com todas as suas alterações embutidas. Pins secretos e Notas do Mestre são <strong>removidos automaticamente</strong> para segurança.</p>
          <div class="publish-actions">
            <button class="btn btn-primary" id="btn-gen-player-link">Gerar e Copiar Link de Jogador</button>
          </div>
          <input type="text" id="out-player-link" class="hidden" readonly style="margin-top:8px; font-size:12px;" />
        </div>

        <div class="publish-card">
          <h3>🌐 2. Publicação Permanente (GitHub Pages / Netlify / Site)</h3>
          <p>Baixe o arquivo <code>emelle-world.js</code> (já filtrado sem segredos do Mestre) e substitua-o na pasta <code>data/</code> do site. Todos os jogadores que abrirem o mapa verão a versão atualizada em modo somente leitura.</p>
          <div class="publish-actions">
            <button class="btn btn-secondary" id="btn-export-world-js">⬇️ Baixar data/emelle-world.js (Jogadores)</button>
          </div>
        </div>

        <div class="publish-card">
          <h3>💾 3. Backup Completo do Mestre (JSON) & Configurações</h3>
          <p>Exporta ou importa todos os dados, incluindo Pins Secretos e Notas do Mestre.</p>
          <div class="publish-actions">
            <button class="btn btn-ghost" id="btn-export-json">⬇️ Exportar Backup JSON</button>
            <label class="btn btn-ghost file-btn">
              ⬆️ Importar JSON
              <input type="file" id="inp-import-json" accept=".json,application/json" hidden />
            </label>
          </div>
          <div class="form-row" style="margin-top:12px;">
            <div class="form-group">
              <label>🔐 PIN / Senha do Modo Gestor (opcional)</label>
              <input type="password" id="f-admin-pin" value="${escapeHtml(state.world.adminPin || '')}" placeholder="Deixe vazio para sem senha" />
            </div>
            <div class="form-group">
              <label>📏 Escala (metros por unidade)</label>
              <input type="number" id="f-scale-mpu" step="0.1" min="0.1" max="100" value="${state.world.metersPerUnit || 1.5}" />
            </div>
          </div>
          <div class="publish-actions" style="justify-content:space-between; margin-top:6px;">
            <button class="btn btn-sm btn-primary" id="btn-save-settings">Salvar Configurações</button>
            <button class="btn btn-sm btn-danger" id="btn-reset-world">↺ Restaurar Padrão de Emelle</button>
          </div>
        </div>
      `,
      [{ label: 'Fechar', className: 'btn-ghost', onClick: closeModal }]
    );

    $('btn-gen-player-link').onclick = async () => {
      const safeWorld = buildPlayerSafeWorld();
      const encoded = await EmelleGeo.encodeShareState(safeWorld);
      const base = window.location.href.split('#')[0].split('?')[0];
      const url = `${base}?mode=view&lock=1#data=${encoded}`;
      const out = $('out-player-link');
      out.value = url;
      out.classList.remove('hidden');
      out.select();
      copyToClipboard(url, 'Link somente leitura (sem segredos) copiado!');
    };

    $('btn-export-world-js').onclick = () => {
      const safeWorld = buildPlayerSafeWorld();
      const jsContent = `/**\n * Publicado em ${new Date().toLocaleString('pt-BR')} (Versão Jogadores — sem notas/pins secretos)\n */\nwindow.EMELLE_PUBLISHED_WORLD = ${JSON.stringify(safeWorld, null, 2)};\n`;
      downloadFile('emelle-world.js', jsContent, 'application/javascript');
      showToast('Arquivo emelle-world.js baixado! Substitua em data/emelle-world.js.', 'success');
    };

    $('btn-export-json').onclick = () => {
      downloadFile('emelle-backup-mestre.json', JSON.stringify(state.world, null, 2), 'application/json');
      showToast('Backup completo do Mestre baixado!', 'success');
    };

    $('inp-import-json').onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || !parsed.districts) throw new Error('Formato inválido');
          state.world = normalizeWorld(parsed);
          renderer.invalidateBuildingCache();
          saveWorldLocal();
          refreshAllPanels();
          closeInfoCard();
          closeModal();
          requestRender();
          showToast('Mundo importado com sucesso!', 'success');
        } catch (err) {
          showToast('Arquivo JSON inválido.', 'error');
        }
      };
      reader.readAsText(file);
    };

    $('btn-save-settings').onclick = () => {
      state.world.adminPin = $('f-admin-pin').value.trim();
      const mpu = parseFloat($('f-scale-mpu').value);
      if (mpu > 0) state.world.metersPerUnit = mpu;
      saveWorldLocal();
      updateScaleBar();
      showToast('Configurações salvas!', 'success');
    };

    $('btn-reset-world').onclick = () => {
      if (confirm('Restaurar Emelle para os dados iniciais padrão? Suas edições locais não exportadas serão perdidas.')) {
        state.world = normalizeWorld(window.EMELLE_DEFAULT_WORLD);
        renderer.invalidateBuildingCache();
        saveWorldLocal();
        refreshAllPanels();
        closeInfoCard();
        closeModal();
        requestRender();
        showToast('Mapa restaurado para o padrão inicial.', 'info');
      }
    };
  }

  function promptAdminUnlock() {
    if (!state.world.adminPin) {
      enterAdminMode();
      return;
    }
    openModal(
      'Acesso ao Modo Gestor',
      `
        <div class="form-group">
          <label>Digite o PIN / Senha do Mestre para habilitar a edição:</label>
          <input type="password" id="f-unlock-pin" placeholder="Senha do gestor" />
        </div>
      `,
      [
        { label: 'Cancelar', className: 'btn-ghost', onClick: closeModal },
        {
          label: 'Desbloquear',
          className: 'btn-primary',
          onClick: () => {
            if ($('f-unlock-pin').value === state.world.adminPin) {
              closeModal();
              enterAdminMode();
            } else {
              showToast('Senha incorreta.', 'error');
            }
          }
        }
      ]
    );
    setTimeout(() => $('f-unlock-pin')?.focus(), 50);
  }

  function enterAdminMode() {
    state.isAdmin = true;
    state.isPreviewingPlayer = false;
    applyModeUI();
    refreshAllPanels();
    if (state.selected) renderInfoCard();
    requestRender();
    showToast('Modo Gestor ativado! Pressione Ctrl+Shift+G para sair.', 'success');
  }

  function exitAdminMode(asPreview = false) {
    state.isAdmin = false;
    state.isPreviewingPlayer = asPreview;
    setTool('select');
    applyModeUI();
    refreshAllPanels();
    if (state.selected) renderInfoCard();
    requestRender();
  }

  function applyModeUI() {
    document.body.classList.toggle('mode-admin', state.isAdmin);
    document.body.classList.toggle('mode-view', !state.isAdmin);

    if (state.isLockedView) {
      $('mode-controls').classList.add('hidden');
      $('readonly-badge').classList.remove('hidden');
      $('admin-toolbar').classList.add('hidden');
      $('preview-banner').classList.add('hidden');
    } else {
      // Botão de Modo Gestor fica oculto no menu superior enquanto em modo Jogador (acessível via Ctrl+Shift+G)
      $('mode-controls').classList.toggle('hidden', !state.isAdmin);
      $('readonly-badge').classList.add('hidden');
      $('admin-toolbar').classList.toggle('hidden', !state.isAdmin);
      $('btn-open-publish').classList.toggle('hidden', !state.isAdmin);
      $('preview-banner').classList.toggle('hidden', !state.isPreviewingPlayer);

      $('mode-icon').textContent = state.isAdmin ? '🔒' : '🔓';
      $('mode-label').textContent = state.isAdmin ? 'Sair da Gestão' : 'Modo Gestor';
      $('btn-toggle-admin').classList.toggle('active', state.isAdmin);
    }

    document.querySelectorAll('.admin-only').forEach(el => {
      el.classList.toggle('hidden', !state.isAdmin);
    });
  }

  // ==================== FERRAMENTAS & BARRA DE RASCUNHO ====================

  function setTool(tool) {
    if (state.streetEdit && tool !== 'edit-street-path') {
      const se = state.streetEdit;
      const st = state.world.streets.find(s => s.id === se.streetId);
      if (st) {
        st.points = se.originalPoints;
        st.baseRoadIndex = se.originalBaseRoadIndex;
      }
      state.streetEdit = null;
    }
    state.activeTool = tool;
    state.draft = null;
    if (tool !== 'measure') {
      state.measure.points = [];
    }

    document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tool') === tool);
    });
    $('btn-measure').classList.toggle('active', tool === 'measure');

    updateDraftBar();
    requestRender();
  }

  function updateDraftBar() {
    const bar = $('draft-bar');
    const info = $('draft-info');
    const actions = $('draft-actions');
    actions.innerHTML = '';

    if (state.activeTool === 'add-poi') {
      info.innerHTML = '📍 <strong>Novo Pin:</strong> Clique em qualquer ponto do mapa para posicionar.';
      actions.appendChild(makeBtn('Cancelar', 'btn-sm btn-ghost', () => setTool('select')));
      bar.classList.remove('hidden');
      return;
    }

    if (state.activeTool === 'edit-building') {
      const totalReg = Object.keys(state.world.buildings || {}).length;
      const totalAll = renderer ? renderer.buildings.length.toLocaleString('pt-BR') : '24.487';
      info.innerHTML = `🏠 <strong>Imóveis (${totalReg} cadastrados):</strong> Aproxime o zoom e clique em qualquer um dos ${totalAll} edifícios para pintar o telhado e cadastrar.`;
      actions.appendChild(makeBtn('Concluir', 'btn-sm btn-ghost', () => setTool('select')));
      bar.classList.remove('hidden');
      return;
    }

    if (state.activeTool === 'edit-district') {
      info.innerHTML = `🏘️ <strong>Distritos:</strong> Clique em qualquer um dos ${renderer.districts.length} distritos para editar índices e informações.`;
      actions.appendChild(makeBtn('Concluir', 'btn-sm btn-ghost', () => setTool('select')));
      bar.classList.remove('hidden');
      return;
    }

    if (state.activeTool === 'edit-street-path' && state.streetEdit) {
      const se = state.streetEdit;
      const count = se.points.length;
      const meters = count >= 2 ? Math.round(EmelleGeo.polylineLength(se.points) * (state.world.metersPerUnit || 1.6)) : 0;
      const lenStr = meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters} m`;
      info.innerHTML = count < 2
        ? `📐 <strong>${escapeHtml(se.streetName)}:</strong> Clique no mapa para marcar o novo traçado (${count} ponto).`
        : `📐 <strong>${escapeHtml(se.streetName)}</strong> (${count} pts · ${lenStr}) — arraste vértices, clique nos <strong>+</strong> para curvar ou botão direito/duplo clique no vértice para remover.`;

      actions.appendChild(makeBtn(
        se.appendMode ? '➕ Estender: SIM' : '➕ Estender: NÃO',
        `btn-sm ${se.appendMode ? 'btn-secondary' : 'btn-ghost'}`,
        () => {
          se.appendMode = !se.appendMode;
          updateDraftBar();
          requestRender();
        }
      ));
      actions.appendChild(makeBtn('🔄 Redesenhar', 'btn-sm btn-ghost', () => {
        pushStreetEditUndo();
        se.points = [];
        se.appendMode = true;
        updateDraftBar();
        requestRender();
      }));
      if (se.undoStack.length > 0) {
        actions.appendChild(makeBtn('↩ Desfazer', 'btn-sm btn-ghost', () => {
          se.points = se.undoStack.pop();
          updateDraftBar();
          requestRender();
        }));
      }
      actions.appendChild(makeBtn('✓ Salvar Traçado', 'btn-sm btn-primary', () => finishStreetPathEdit(true)));
      actions.appendChild(makeBtn('Cancelar', 'btn-sm btn-ghost', () => finishStreetPathEdit(false)));
      bar.classList.remove('hidden');
      return;
    }

    if (state.activeTool === 'draw-street') {
      const count = state.draft ? state.draft.points.length : 0;
      const totalSaved = state.world.streets.length;
      info.innerHTML = count === 0
        ? `🛣️ <strong>Ruas (${totalSaved} traçadas):</strong> Clique ponto a ponto para traçar uma nova via (ou clique em uma via já traçada para editar).`
        : `🛣️ Traçando via (${count} ponto${count > 1 ? 's' : ''}) — continue clicando ou salve em branco.`;

      // Seletor rápido de hierarquia direto na barra para agilizar múltiplos traçados em sequência!
      const typeSel = document.createElement('select');
      typeSel.className = 'draft-select';
      typeSel.title = 'Hierarquia da via';
      typeSel.innerHTML = Object.entries(STREET_TYPES)
        .map(([k, lbl]) => `<option value="${k}" ${state.draftStreetType === k ? 'selected' : ''}>${escapeHtml(lbl)}</option>`)
        .join('');
      typeSel.onchange = () => { state.draftStreetType = typeSel.value; };
      actions.appendChild(typeSel);

      if (count > 0) {
        actions.appendChild(makeBtn('↩ Desfazer', 'btn-sm btn-ghost', () => {
          state.draft.points.pop();
          updateDraftBar();
          requestRender();
        }));
      }
      if (count >= 2) {
        actions.appendChild(makeBtn('⚡ Salvar em Branco', 'btn-sm btn-primary', () => {
          state.world.streets.push({
            id: EmelleGeo.uid('st'),
            name: '',
            type: state.draftStreetType || 'street',
            baseRoadIndex: null,
            points: clone(state.draft.points),
            description: ''
          });
          state.draft = null;
          saveWorldLocal();
          updateDraftBar();
          requestRender();
          showToast(`Via #${state.world.streets.length} salva (${STREET_TYPES[state.draftStreetType]})! Pode traçar a próxima.`, 'success');
        }));
        actions.appendChild(makeBtn('✏️ Nomear...', 'btn-sm btn-secondary', () => {
          openStreetModal({
            id: null,
            name: '',
            type: state.draftStreetType || 'street',
            baseRoadIndex: null,
            points: clone(state.draft.points),
            description: ''
          });
        }));
      }
      actions.appendChild(makeBtn(count > 0 ? 'Limpar' : 'Sair', 'btn-sm btn-ghost', () => {
        if (count > 0) {
          state.draft = null;
          updateDraftBar();
          requestRender();
        } else {
          setTool('select');
        }
      }));
      bar.classList.remove('hidden');
      return;
    }

    if (state.activeTool === 'draw-transit') {
      const count = state.draft ? state.draft.points.length : 0;
      const stopCount = state.draft ? state.draft.stops.length : 0;
      const markStop = state.draft ? state.draft.markStopNext : true;

      info.innerHTML = count === 0
        ? '🚋 <strong>Linha de Transporte:</strong> Clique no mapa para marcar o trajeto e as paradas.'
        : `🚋 Traçando linha (${count} pontos · ${stopCount} paradas)`;

      const stopToggle = makeBtn(
        markStop ? '● Marcar paradas: SIM' : '○ Apenas curva (sem parada)',
        `btn-sm ${markStop ? 'btn-secondary' : 'btn-ghost'}`,
        () => {
          if (!state.draft) state.draft = { kind: 'transit', points: [], stops: [], markStopNext: true, color: '#e11d48' };
          state.draft.markStopNext = !state.draft.markStopNext;
          updateDraftBar();
        }
      );
      actions.appendChild(stopToggle);

      if (count > 0) {
        actions.appendChild(makeBtn('↩ Desfazer', 'btn-sm btn-ghost', () => {
          const removed = state.draft.points.pop();
          if (removed && state.draft.stops.length) {
            const lastStop = state.draft.stops[state.draft.stops.length - 1];
            if (lastStop.x === removed[0] && lastStop.y === removed[1]) {
              state.draft.stops.pop();
            }
          }
          updateDraftBar();
          requestRender();
        }));
      }
      if (count >= 2) {
        actions.appendChild(makeBtn('✓ Salvar Linha', 'btn-sm btn-primary', () => {
          openTransitModal({
            id: null,
            code: 'L' + (state.world.transitLines.length + 1),
            name: '',
            mode: 'tram',
            color: '#e11d48',
            style: 'solid',
            fare: '2 cobres',
            frequency: 'A cada 20 min',
            description: '',
            points: clone(state.draft.points),
            stops: clone(state.draft.stops)
          });
        }));
      }
      actions.appendChild(makeBtn('Cancelar', 'btn-sm btn-ghost', () => setTool('select')));
      bar.classList.remove('hidden');
      return;
    }

    if (state.activeTool === 'measure') {
      const pts = state.measure.points;
      const meters = Math.round(EmelleGeo.polylineLength(pts) * (state.world.metersPerUnit || 1.5));
      const dStr = meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters} m`;
      info.innerHTML = pts.length < 2
        ? '📏 <strong>Régua:</strong> Clique em dois ou mais pontos no mapa para medir distância e tempo de viagem.'
        : `📏 Distância total: <strong>${dStr}</strong> (🚶 ~${Math.max(1, Math.round(meters / 75))} min a pé · 🐎 ~${Math.max(1, Math.round(meters / 200))} min a cavalo)`;
      if (pts.length > 0) {
        actions.appendChild(makeBtn('Limpar', 'btn-sm btn-ghost', () => {
          state.measure.points = [];
          updateDraftBar();
          requestRender();
        }));
      }
      actions.appendChild(makeBtn('Fechar Régua', 'btn-sm btn-primary', () => setTool('select')));
      bar.classList.remove('hidden');
      return;
    }

    bar.classList.add('hidden');
  }

  function makeBtn(label, cls, onClick) {
    const b = document.createElement('button');
    b.className = `btn ${cls}`;
    b.textContent = label;
    b.onclick = onClick;
    return b;
  }

  // ==================== PAINÉIS, OVERLAYS, BUSCA E ESCALA ====================

  function setTheme(themeKey, persist = true) {
    if (!THEMES_META[themeKey]) return;
    renderer.theme = themeKey;
    document.body.classList.remove('theme-parchment', 'theme-maps', 'theme-night');
    document.body.classList.add('theme-' + themeKey);
    $('theme-icon').textContent = THEMES_META[themeKey].icon;
    $('theme-label').textContent = THEMES_META[themeKey].label;
    document.querySelectorAll('.theme-opt').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-theme') === themeKey);
    });
    if (persist) localStorage.setItem(THEME_KEY, themeKey);
    if (viewer3d && viewer3d.initialized) {
      viewer3d.setTheme(themeKey);
    }
    if (state.selected && state.selected.type === 'building') {
      renderInfoCard();
    }
    requestRender();
  }

  function setActiveOverlay(overlayId) {
    state.view.activeOverlayId = overlayId || '';
    refreshOverlayPanel();
    updateOverlayLegend();
    updateQuickChips();
    requestRender();
  }

  function updateQuickChips() {
    document.querySelectorAll('.quick-chips .chip[data-overlay]').forEach(ch => {
      ch.classList.toggle('active', ch.getAttribute('data-overlay') === state.view.activeOverlayId);
    });
    const trChip = $('chip-transit');
    if (trChip) trChip.classList.toggle('active', state.view.showTransit);
  }

  function refreshAllPanels() {
    refreshPoiFilter();
    refreshBuildingFilter();
    refreshOverlayPanel();
    refreshTransitList();
    updateOverlayLegend();
    updateQuickChips();
  }

  function refreshBuildingFilter() {
    const sel = $('sel-building-filter');
    if (!sel) return;
    const cur = sel.value || 'all';
    const kinds = state.world.buildingKinds || [];
    sel.innerHTML = `<option value="all">Todos os imóveis</option>` +
      kinds.map(k => `<option value="${escapeHtml(k.id)}">${escapeHtml(k.label)}</option>`).join('');
    sel.value = cur;

    const leg = $('building-legend');
    if (leg) {
      leg.innerHTML = kinds.map(k => `
        <button type="button" class="bld-leg-item ${state.view.buildingFilter === k.id ? 'active' : ''}" data-bld-kind="${escapeHtml(k.id)}" title="Filtrar: ${escapeHtml(k.label)}">
          <span class="roof-swatch" style="background:${escapeHtml(k.color)}"></span>
          <span>${escapeHtml(k.label)}</span>
        </button>
      `).join('');
      leg.querySelectorAll('[data-bld-kind]').forEach(btn => {
        btn.onclick = () => {
          const kId = btn.getAttribute('data-bld-kind');
          state.view.buildingFilter = (state.view.buildingFilter === kId) ? 'all' : kId;
          sel.value = state.view.buildingFilter;
          refreshBuildingFilter();
          requestRender();
        };
      });
    }
  }

  function refreshPoiFilter() {
    const sel = $('sel-poi-filter');
    const cur = sel.value || 'all';
    sel.innerHTML = `<option value="all">Todas as categorias</option>` +
      state.world.poiCategories.map(c =>
        `<option value="${escapeHtml(c.id)}">${c.icon} ${escapeHtml(c.label)}</option>`
      ).join('');
    sel.value = cur;
  }

  function refreshOverlayPanel() {
    const list = $('overlay-list');
    const active = state.view.activeOverlayId;

    let html = `
      <button class="overlay-item ${active === '' ? 'active' : ''}" data-ov="">
        <span>🗺️ Nenhuma (Mapa limpo)</span>
      </button>
    `;
    for (const ov of state.world.overlays) {
      html += `
        <button class="overlay-item ${active === ov.id ? 'active' : ''}" data-ov="${escapeHtml(ov.id)}">
          <span>${ov.icon || '📊'} ${escapeHtml(ov.name)}</span>
        </button>
      `;
    }
    list.innerHTML = html;
    list.querySelectorAll('[data-ov]').forEach(btn => {
      btn.onclick = () => setActiveOverlay(btn.getAttribute('data-ov'));
    });

    $('overlay-opacity-wrap').classList.toggle('hidden', !active);
  }

  function updateOverlayLegend() {
    const leg = $('overlay-legend');
    const ov = state.world.overlays.find(o => o.id === state.view.activeOverlayId);
    if (!ov) {
      leg.classList.add('hidden');
      return;
    }
    $('legend-title').textContent = `${ov.icon || ''} ${ov.name}`.trim();
    $('legend-low').textContent = ov.lowLabel || 'Baixo';
    $('legend-high').textContent = ov.highLabel || 'Alto';
    const stopsCss = ov.palette.map(c => `rgb(${c[0]},${c[1]},${c[2]})`).join(', ');
    $('legend-bar').style.background = `linear-gradient(90deg, ${stopsCss})`;
    leg.classList.remove('hidden');
  }

  function refreshTransitList() {
    const wrap = $('transit-list');
    if (!state.world.transitLines.length) {
      wrap.innerHTML = '<div class="empty-note">Nenhuma linha cadastrada.</div>';
      return;
    }
    wrap.innerHTML = state.world.transitLines.map(line => `
      <div class="transit-row">
        <label class="transit-toggle">
          <input type="checkbox" data-transit-vis="${escapeHtml(line.id)}" ${line.visible !== false ? 'checked' : ''} />
          <span class="transit-swatch" style="background:${escapeHtml(line.color)}"></span>
          <span class="transit-name">${line.code ? `<strong>${escapeHtml(line.code)}</strong> ` : ''}${escapeHtml(line.name)}</span>
        </label>
        <button class="icon-btn-xs" data-transit-focus="${escapeHtml(line.id)}" title="Ver detalhes">ⓘ</button>
      </div>
    `).join('');

    wrap.querySelectorAll('[data-transit-vis]').forEach(chk => {
      chk.onchange = () => {
        const line = state.world.transitLines.find(l => l.id === chk.getAttribute('data-transit-vis'));
        if (line) {
          line.visible = chk.checked;
          requestRender();
        }
      };
    });
    wrap.querySelectorAll('[data-transit-focus]').forEach(btn => {
      btn.onclick = () => {
        const line = state.world.transitLines.find(l => l.id === btn.getAttribute('data-transit-focus'));
        if (line && line.points && line.points.length) {
          const b = EmelleGeo.polygonBounds(line.points);
          camera.fitBounds(b, 100, true);
          selectItem('transit', line.id);
        }
      };
    });
  }

  function performSearch(query) {
    const box = $('search-results');
    const q = query.trim().toLowerCase();
    $('btn-clear-search').classList.toggle('hidden', q.length === 0);
    if (!q) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    const results = [];

    // POIs
    for (const poi of state.world.pois) {
      if (poi.secret && !state.isAdmin) continue;
      const hay = `${poi.name} ${poi.description || ''} ${(poi.tags || []).join(' ')}`.toLowerCase();
      if (hay.includes(q)) {
        const cat = state.world.poiCategories.find(c => c.id === poi.category) || { icon: '📍', label: 'Local' };
        results.push({
          icon: cat.icon,
          title: poi.name,
          sub: cat.label,
          onSelect: () => {
            focusPoint(poi.x, poi.y, 2.2, 240, 0.44);
            selectItem('poi', poi.id);
          }
        });
      }
    }

    // Imóveis e Estabelecimentos (O(1) para #número + prioridade para marcos/ministérios/universidades + busca rápida em 24.487 edifícios!)
    const matchedBuildingIds = new Set();
    const kindById = Object.create(null);
    for (const k of (state.world.buildingKinds || [])) kindById[k.id] = k;

    const numMatch = q.match(/^#?(\d{1,5})$/);
    if (numMatch) {
      const targetNum = parseInt(numMatch[1], 10);
      const targetId = 'b_' + (targetNum - 1);
      const targetGeo = renderer.buildingsById[targetId];
      if (targetGeo) {
        const bData = state.world.buildings && state.world.buildings[targetId];
        if (bData && (!bData.secret || state.isAdmin)) {
          const km = kindById[bData.kind] || { color: '#64748b', label: 'Imóvel' };
          matchedBuildingIds.add(targetId);
          results.unshift({
            iconHtml: `<span class="roof-swatch-lg" style="background:${escapeHtml(km.color)}"></span>`,
            title: formatBuildingLabel(targetId, bData),
            sub: `${km.label}${bData.status ? ' · ' + bData.status : ''}`,
            onSelect: () => {
              focusPoint(targetGeo.centroid[0], targetGeo.centroid[1], 3.2, 190, 0.38);
              selectItem('building', targetId);
            }
          });
        } else {
          const d = EmelleGeo.findDistrictAt(targetGeo.centroid, renderer.districts);
          const dName = d ? ((state.world.districts[d.id] && state.world.districts[d.id].displayName) || d.rawName) : 'Emelle';
          matchedBuildingIds.add(targetId);
          results.unshift({
            iconHtml: `<span class="roof-swatch-lg" style="background:#94a3b8"></span>`,
            title: `#${targetNum}`,
            sub: `Edifício oficial · ${dName}`,
            onSelect: () => {
              focusPoint(targetGeo.centroid[0], targetGeo.centroid[1], 3.4, 190, 0.38);
              state.selected = { type: 'building', id: targetId, allowUnregistered: true };
              renderInfoCard();
              if (viewer3d && viewer3d.initialized) viewer3d.highlightBuilding(targetId, state.world);
              requestRender();
            }
          });
        }
      }
    }

    // Busca textual em imóveis: 1º marcos institucionais (notable), 2º demais estabelecimentos (corta após limite para manter <5ms)
    if (!numMatch) {
      const bMap = state.world.buildings || {};
      const notableHits = [];
      const regularHits = [];
      for (const bId of Object.keys(bMap)) {
        const bData = bMap[bId];
        if (!bData || (bData.secret && !state.isAdmin)) continue;
        if (!bData.notable && regularHits.length >= 10) continue;
        const nm = bData.name || '';
        const own = bData.owner || '';
        const desc = bData.description || '';
        const st = bData.status || '';
        if (nm.toLowerCase().includes(q) || own.toLowerCase().includes(q) || st.toLowerCase().includes(q) || desc.toLowerCase().includes(q)) {
          const bGeo = renderer.buildingsById[bId];
          if (!bGeo) continue;
          const km = kindById[bData.kind] || { color: '#64748b', label: 'Imóvel' };
          const entry = {
            iconHtml: `<span class="roof-swatch-lg" style="background:${escapeHtml(km.color)}"></span>`,
            title: formatBuildingLabel(bId, bData),
            sub: `${km.label}${bData.owner ? ' · ' + bData.owner : ''}`,
            onSelect: () => {
              focusPoint(bGeo.centroid[0], bGeo.centroid[1], bData.notable ? 2.2 : 3.2, bData.notable ? 240 : 190, 0.40);
              selectItem('building', bId);
            }
          };
          if (bData.notable) notableHits.push(entry);
          else regularHits.push(entry);
        }
      }
      for (const h of notableHits.slice(0, 8)) results.push(h);
      for (const h of regularHits.slice(0, 8)) results.push(h);
    }

    // Distritos
    for (const d of renderer.districts) {
      const data = state.world.districts[d.id] || {};
      const disp = data.displayName || d.rawName;
      if (disp.toLowerCase().includes(q) || d.rawName.toLowerCase().includes(q) || (data.faction || '').toLowerCase().includes(q)) {
        results.push({
          icon: '🏘️',
          title: disp,
          sub: `Distrito${data.faction ? ' · ' + data.faction : ''}`,
          onSelect: () => {
            focusBounds(d.bounds, 90);
            selectItem('district', d.id);
          }
        });
      }
    }

    // Ruas
    for (const st of state.world.streets) {
      if (st.name.toLowerCase().includes(q)) {
        const pts = getStreetPoints(st);
        results.push({
          icon: '🛣️',
          title: st.name,
          sub: STREET_TYPES[st.type] || 'Via',
          onSelect: () => {
            if (pts && pts.length) {
              const s = EmelleGeo.samplePolyline(pts, Math.min(EmelleGeo.polylineLength(pts) * 0.5, 290));
              if (s) focusPoint(s.x, s.y, 1.8, 280, 0.46);
            }
            selectItem('street', st.id);
          }
        });
      }
    }

    // Linhas de transporte e estações
    for (const line of state.world.transitLines) {
      if (line.name.toLowerCase().includes(q) || (line.code || '').toLowerCase().includes(q)) {
        results.push({
          icon: (TRANSIT_MODES[line.mode] || TRANSIT_MODES.tram).icon,
          title: `${line.code ? line.code + ' · ' : ''}${line.name}`,
          sub: 'Linha de Transporte',
          onSelect: () => {
            if (line.points && line.points.length) {
              focusBounds(EmelleGeo.polygonBounds(line.points), 90);
            }
            selectItem('transit', line.id);
          }
        });
      }
      if (line.stops) {
        for (const stop of line.stops) {
          if ((stop.name || '').toLowerCase().includes(q)) {
            results.push({
              icon: '🚏',
              title: stop.name,
              sub: `Parada · ${line.name}`,
              onSelect: () => {
                focusPoint(stop.x, stop.y, 2.3, 220, 0.42);
                selectItem('transit', line.id);
              }
            });
          }
        }
      }
    }

    if (!results.length) {
      box.innerHTML = `<div class="search-empty">Nenhum resultado para "${escapeHtml(query)}".</div>`;
    } else {
      box.innerHTML = results.slice(0, 10).map((r, i) => `
        <button class="search-item" data-res-idx="${i}">
          <span class="search-ico">${r.iconHtml || r.icon}</span>
          <span class="search-txt">
            <strong>${escapeHtml(r.title)}</strong>
            <small>${escapeHtml(r.sub)}</small>
          </span>
        </button>
      `).join('');
      box.querySelectorAll('[data-res-idx]').forEach(btn => {
        btn.onclick = () => {
          results[Number(btn.getAttribute('data-res-idx'))].onSelect();
          box.classList.add('hidden');
        };
      });
    }
    box.classList.remove('hidden');
  }

  function updateScaleBar() {
    if (!camera || !state.world) return;
    const mpu = state.world.metersPerUnit || 1.5;
    const maxPx = 110;
    const maxMeters = (maxPx / camera.zoom) * mpu;
    const steps = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000];
    let nice = steps[0];
    for (const s of steps) {
      if (s <= maxMeters) nice = s;
    }
    const px = Math.max(28, Math.round((nice / mpu) * camera.zoom));
    $('scale-bar-line').style.width = px + 'px';
    $('scale-bar-label').textContent = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
  }

  // ==================== UTILITÁRIOS ====================

  function copyToClipboard(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => showToast(successMsg, 'success'))
        .catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(successMsg, 'success');
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ==================== EVENTOS DE UI ====================

  function bindUI() {
    // Camadas drawer
    $('btn-toggle-layers').onclick = () => $('layers-panel').classList.toggle('hidden');
    $('btn-close-layers').onclick = () => $('layers-panel').classList.add('hidden');

    // Busca
    $('search-input').addEventListener('input', (e) => performSearch(e.target.value));
    $('search-input').addEventListener('focus', (e) => {
      if (e.target.value.trim()) performSearch(e.target.value);
    });
    $('btn-clear-search').onclick = () => {
      $('search-input').value = '';
      performSearch('');
      $('search-input').focus();
    };
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.hud-top-left')) {
        $('search-results').classList.add('hidden');
      }
    });

    // Quick chips
    document.querySelectorAll('.quick-chips .chip[data-overlay]').forEach(ch => {
      ch.onclick = () => setActiveOverlay(ch.getAttribute('data-overlay'));
    });
    $('chip-transit').onclick = () => {
      state.view.showTransit = !state.view.showTransit;
      $('chk-transit').checked = state.view.showTransit;
      updateQuickChips();
      requestRender();
    };

    // Checkboxes de camadas
    $('chk-pois').onchange = (e) => { state.view.showPois = e.target.checked; requestRender(); };
    $('sel-poi-filter').onchange = (e) => { state.view.poiCategoryFilter = e.target.value; requestRender(); };
    $('chk-buildings').onchange = (e) => { state.view.showBuildings = e.target.checked; requestRender(); };
    $('sel-building-filter').onchange = (e) => {
      state.view.buildingFilter = e.target.value;
      refreshBuildingFilter();
      requestRender();
    };
    $('chk-districts').onchange = (e) => { state.view.showDistricts = e.target.checked; requestRender(); };
    $('chk-streets').onchange = (e) => { state.view.showStreets = e.target.checked; requestRender(); };
    $('chk-transit').onchange = (e) => {
      state.view.showTransit = e.target.checked;
      updateQuickChips();
      requestRender();
    };

    // Opacidade de overlay
    $('rng-overlay-opacity').oninput = (e) => {
      const v = Number(e.target.value);
      state.view.overlayOpacity = v / 100;
      $('overlay-opacity-val').textContent = v + '%';
      requestRender();
    };

    // Volumetria 2.5D
    const sync3DUI = () => {
      $('btn-toggle-3d').classList.toggle('active', state.view.is3D);
      $('chk-3d').checked = state.view.is3D;
      $('height-3d-wrap').classList.toggle('hidden', !state.view.is3D);
    };
    $('btn-toggle-3d').onclick = () => {
      state.view.is3D = !state.view.is3D;
      sync3DUI();
      if (state.view.is3D && camera.zoom < 0.72) {
        // Aproxima suavemente o zoom para exibir imediatamente a volumetria 2.5D!
        camera.flyTo(camera.x, camera.y, 1.15, 420);
      }
      requestRender();
    };
    $('chk-3d').onchange = (e) => {
      state.view.is3D = e.target.checked;
      sync3DUI();
      requestRender();
    };
    $('rng-3d-height').oninput = (e) => {
      const factor = Number(e.target.value) / 100;
      state.view.heightScale3D = factor;
      $('height-3d-val').textContent = factor.toFixed(2) + '×';
      requestRender();
    };
    sync3DUI();

    // Visualizador 3D Interativo Completo (WebGL / Three.js)
    $('btn-toggle-webgl3d').onclick = () => toggleWebGL3D();
    $('btn-3d-exit').onclick = () => toggleWebGL3D(false);
    $('btn-3d-rot-l').onclick = () => { if (isWebGL3DActive()) viewer3d.rotateStep(Math.PI / 4); };
    $('btn-3d-rot-r').onclick = () => { if (isWebGL3DActive()) viewer3d.rotateStep(-Math.PI / 4); };
    $('btn-3d-street').onclick = () => {
      if (!isWebGL3DActive()) return;
      if (viewer3d.getImmersiveMode() === 'street') {
        viewer3d.exitImmersiveMode();
      } else {
        viewer3d.startStreetMode('walk');
      }
    };
    $('btn-3d-ride').onclick = () => {
      if (!isWebGL3DActive()) return;
      if (viewer3d.getImmersiveMode() === 'ride') {
        viewer3d.exitImmersiveMode();
      } else {
        viewer3d.startRide('tram', 'cab');
      }
    };
    $('btn-imm-exit-ride').onclick = () => { if (isWebGL3DActive()) viewer3d.exitImmersiveMode(); };
    $('btn-imm-exit-street').onclick = () => { if (isWebGL3DActive()) viewer3d.exitImmersiveMode(); };
    document.querySelectorAll('[data-ride-vehicle]').forEach(btn => {
      btn.onclick = () => { if (isWebGL3DActive()) viewer3d.startRide(btn.getAttribute('data-ride-vehicle')); };
    });
    document.querySelectorAll('[data-ride-view]').forEach(btn => {
      btn.onclick = () => { if (isWebGL3DActive()) viewer3d.setRideView(btn.getAttribute('data-ride-view')); };
    });
    document.querySelectorAll('[data-ride-speed]').forEach(btn => {
      btn.onclick = () => { if (isWebGL3DActive()) viewer3d.setRideSpeed(Number(btn.getAttribute('data-ride-speed'))); };
    });
    $('btn-ride-pause').onclick = () => { if (isWebGL3DActive()) viewer3d.toggleRidePause(); };
    document.querySelectorAll('[data-street-sub]').forEach(btn => {
      btn.onclick = () => { if (isWebGL3DActive()) viewer3d.setStreetSubMode(btn.getAttribute('data-street-sub')); };
    });
    $('btn-street-pickdrop').onclick = () => {
      if (!isWebGL3DActive()) return;
      viewer3d.setStreetPickDrop(!(viewer3d._street && viewer3d._street.pickDrop));
    };
    $('btn-3d-aerial').onclick = () => { if (isWebGL3DActive()) viewer3d.setAerialView(); };
    $('btn-3d-north').onclick = () => { if (isWebGL3DActive()) viewer3d.resetNorth(); };
    // Estilo de telhados sincronizado em TODOS os modos (2D, 2.5D e 3D Livre): Nórdicos (padrão) vs Tipos
    const syncRoofModeUI = () => {
      const isNordic = state.view.roofMode !== 'type';
      const topBtn = $('btn-toggle-roofs');
      if (topBtn) {
        topBtn.classList.toggle('active', isNordic);
        const ico = $('roofs-icon');
        const lbl = $('roofs-label');
        if (ico) ico.textContent = isNordic ? '🏛️' : '🎨';
        if (lbl) lbl.textContent = isNordic ? 'Nórdicos' : 'Tipos';
      }
      const btn3d = $('btn-3d-roofs');
      if (btn3d) {
        btn3d.textContent = isNordic ? '🏛️ Nórdicos' : '🎨 Tipos';
        btn3d.classList.toggle('active', isNordic);
      }
    };
    const toggleRoofMode = () => {
      state.view.roofMode = state.view.roofMode === 'type' ? 'realistic' : 'type';
      syncRoofModeUI();
      if (viewer3d) viewer3d.setRoofMode(state.view.roofMode);
      requestRender();
    };
    if ($('btn-toggle-roofs')) $('btn-toggle-roofs').onclick = toggleRoofMode;
    syncRoofModeUI();

    $('btn-3d-roofs').onclick = () => {
      if (!isWebGL3DActive()) return;
      toggleRoofMode();
    };
    $('btn-3d-labels').onclick = () => {
      if (!isWebGL3DActive()) return;
      const next = !viewer3d.showLabels;
      viewer3d.setLabelsVisible(next);
      $('btn-3d-labels').classList.toggle('active', next);
    };
    document.querySelectorAll('[data-3d-spot]').forEach(btn => {
      btn.onclick = () => {
        if (!isWebGL3DActive()) return;
        const spot = btn.getAttribute('data-3d-spot');
        if (spot === 'palace') {
          const g = renderer.buildingsById['b_3211'];
          const pt = g ? g.centroid : [-664, 319];
          viewer3d.flyTo(pt[0], pt[1], 320, 0.36, 0.55);
          if (g) selectItem('building', 'b_3211');
        } else if (spot === 'station') {
          const rals = renderer.ralsGeo;
          const pt = rals && rals.emelleStation ? rals.emelleStation.center : [2722, -1709];
          viewer3d.flyTo(pt[0], pt[1], 295, 0.34, 2.55);
          const poiSt = (state.world.pois || []).find(p => p.id === 'poi_emelle_station');
          if (poiSt) selectItem('poi', poiSt.id);
        } else if (spot === 'stadium') {
          const sg = renderer.stadiumGeo;
          const pt = sg ? sg.center : [2195, -1265];
          viewer3d.flyTo(pt[0], pt[1], 360, 0.44, 0.42);
          const poiAr = (state.world.pois || []).find(p => p.id === 'poi_emelle_arena');
          if (poiAr) selectItem('poi', poiAr.id);
        } else if (spot === 'airport') {
          const ag = renderer.airportGeo;
          const pt = ag ? ag.poiPos : [-3305, 52];
          viewer3d.flyTo(pt[0], pt[1], 560, 0.42, 0.35);
          const poiAp = (state.world.pois || []).find(p => p.id === 'poi_emelle_airport');
          if (poiAp) selectItem('poi', poiAp.id);
        } else if (spot === 'library') {
          const g = renderer.buildingsById['b_6809'];
          const pt = g ? g.centroid : [875, -960];
          viewer3d.flyTo(pt[0], pt[1], 270, 0.35, 0.4);
          if (g) selectItem('building', 'b_6809');
        } else if (spot === 'deepport') {
          const dp = renderer.deepPortGeo;
          const pt = dp ? dp.cameraTarget : [2150, 2150];
          viewer3d.flyTo(pt[0], pt[1], 490, 0.44, -0.78);
          closeInfoCard();
        } else if (spot === 'harbor') {
          const d = renderer.districts.find(x => (state.world.districts[x.id]?.displayName || '').includes('Södra Hamnen'));
          const cx = d ? (d.bounds.minX + d.bounds.maxX) / 2 : 120;
          const cy = d ? (d.bounds.minY + d.bounds.maxY) / 2 : 680;
          viewer3d.flyTo(cx, cy, 460, 0.38, 0.2);
          closeInfoCard();
        }
      };
    });

    // Temas
    $('btn-theme').onclick = () => setTheme(THEMES_META[renderer.theme].next);
    document.querySelectorAll('.theme-opt').forEach(btn => {
      btn.onclick = () => setTheme(btn.getAttribute('data-theme'));
    });

    // Régua
    $('btn-measure').onclick = () => {
      setTool(state.activeTool === 'measure' ? 'select' : 'measure');
    };

    // Zoom & Reset
    $('btn-zoom-in').onclick = () => {
      if (isWebGL3DActive()) viewer3d.flyTo(viewer3d.target.x, viewer3d.target.z, viewer3d.distance / 1.45, viewer3d.pitch, viewer3d.yaw, 260);
      else camera.zoomBy(1.45);
    };
    $('btn-zoom-out').onclick = () => {
      if (isWebGL3DActive()) viewer3d.flyTo(viewer3d.target.x, viewer3d.target.z, viewer3d.distance * 1.45, viewer3d.pitch, viewer3d.yaw, 260);
      else camera.zoomBy(1 / 1.45);
    };
    $('btn-reset-view').onclick = () => {
      if (isWebGL3DActive()) viewer3d.flyTo(-100, 0, 1200, 0.62, 0.25, 650);
      else camera.fitBounds(renderer.cityBounds, 55, true);
    };

    // Fechar info card
    $('btn-close-info').onclick = closeInfoCard;

    // Modo Gestor / Preview Jogador / Publicação
    $('btn-toggle-admin').onclick = () => {
      if (state.isAdmin) {
        exitAdminMode(false);
        showToast('Modo Visualização (Jogador) ativado.', 'info');
      } else {
        promptAdminUnlock();
      }
    };
    $('btn-preview-player').onclick = () => exitAdminMode(true);
    $('btn-exit-preview').onclick = () => enterAdminMode();
    $('btn-open-publish').onclick = openPublishModal;

    // Ferramentas de gestão
    document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
      btn.onclick = () => setTool(btn.getAttribute('data-tool'));
    });
    $('btn-new-overlay').onclick = openNewOverlayModal;
    $('btn-add-overlay-inline').onclick = openNewOverlayModal;

    // Lightbox
    $('btn-close-lightbox').onclick = closeLightbox;
    $('lightbox-backdrop').addEventListener('click', (e) => {
      if (e.target === $('lightbox-backdrop')) closeLightbox();
    });

    // Modal
    $('btn-close-modal').onclick = closeModal;
    $('modal-backdrop').addEventListener('click', (e) => {
      if (e.target === $('modal-backdrop')) closeModal();
    });

    // Atalhos de teclado
    window.addEventListener('keydown', (e) => {
      // Atalho oculto do Modo Gestor: Ctrl+Shift+G (ou Cmd+Shift+G no macOS)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'KeyG' || e.key.toLowerCase() === 'g')) {
        if (state.isLockedView) return;
        e.preventDefault();
        if (state.isAdmin) {
          exitAdminMode(false);
          showToast('Modo Visualização (Jogador) ativado.', 'info');
        } else {
          promptAdminUnlock();
        }
        return;
      }
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      if (e.key === 'Escape') {
        if (!$('lightbox-backdrop').classList.contains('hidden')) closeLightbox();
        else if (!$('modal-backdrop').classList.contains('hidden')) closeModal();
        else if (state.activeTool !== 'select') setTool('select');
        else if (state.selected) closeInfoCard();
        else if (isWebGL3DActive()) toggleWebGL3D(false);
      } else if (e.key === '+' || e.key === '=') {
        if (isWebGL3DActive()) viewer3d.flyTo(viewer3d.target.x, viewer3d.target.z, viewer3d.distance / 1.35, viewer3d.pitch, viewer3d.yaw, 220);
        else camera.zoomBy(1.35);
      } else if (e.key === '-') {
        if (isWebGL3DActive()) viewer3d.flyTo(viewer3d.target.x, viewer3d.target.z, viewer3d.distance * 1.35, viewer3d.pitch, viewer3d.yaw, 220);
        else camera.zoomBy(1 / 1.35);
      } else if (e.key === '0') {
        if (isWebGL3DActive()) viewer3d.flyTo(-100, 0, 1200, 0.62, 0.25, 650);
        else camera.fitBounds(renderer.cityBounds, 55, true);
      }
    });
  }

  window.addEventListener('DOMContentLoaded', init);
})();
