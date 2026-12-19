/**
 * viewer3d.js — Visualizador 3D Interativo Completo em WebGL / Three.js para Emelle Realista.
 * Camada Arquitetônica 3D: 5 estilos de fachada nórdica (Dia + Noite emissiva separando térreo
 * com vitrines/toldos/portões/granito e andares superiores), cornijas/roda-tetos 3D, telhados
 * inclinados/mansardas 3D, marcos exclusivos (abóbada de vidro da Estação, bandeiras de Toliv/
 * diplomáticas, campanários de igrejas e silos rurais) + Camada de Rua LOD com rótulos clicáveis.
 */
window.EmelleViewer3D = class EmelleViewer3D {
  constructor(container, mapData, renderer2d, options = {}) {
    this.container = container;
    this.mapData = mapData;
    this.renderer2d = renderer2d;
    this.onSelectBuilding = options.onSelectBuilding || (() => {});
    this.onCameraMove = options.onCameraMove || (() => {});
    this.onImmersiveChange = options.onImmersiveChange || (() => {});
    this.onImmersiveHud = options.onImmersiveHud || (() => {});
    this.getIsAdmin = options.getIsAdmin || (() => false);
    this._labelsLayer = options.labelsContainer || null;

    this.active = false;
    this.initialized = false;
    this.theme = 'parchment';
    this.roofMode = 'realistic'; // 'realistic' (telhados nórdicos — padrão) | 'type' (cor por categoria)
    this.showLabels = true;

    // Estado da câmera orbital / sobrevoo livre
    this.target = { x: -200, z: 40 };
    this.yaw = 0.35;      // rad (0 = olhando para o Norte/-Z)
    this.pitch = 0.62;    // rad (0.09 = quase nível da rua ~5°, 1.49 = vista aérea ~85°)
    this.distance = 620;
    this.minDistance = 42;
    this.maxDistance = 6800;
    this.minPitch = 0.09;
    this.maxPitch = 1.49;

    this._flyAnim = null;
    this._rafId = null;
    this._lastTime = 0;
    this._keys = new Set();

    // Controles de ponteiro (mouse + multi-touch)
    this._pointers = new Map();
    this._dragMode = null;
    this._downPos = null;
    this._lastPos = null;
    this._dragMoved = false;
    this._lastPinchDist = 0;
    this._lastPinchAngle = 0;
    this._lastPinchMid = null;

    this._worldRef = null;
    this._dirtyWorld = false;
    this._highlightMesh = null;
    this._bridgesGroup = null;
    this._transitGroup = null;
    this._landmarksGroup = null;
    this._wallMeshes = [];
    this._wallMats = [];
    this._corniceMesh = null;
    this._corniceMat = null;
    this._sidewalkMesh = null;
    this._sidewalkMat = null;
    this._urbanLifeGroup = null;
    this._waterfrontGroup = null;
    this._mooredBoats = [];
    this._boatCabinGlowMat = null;
    this._ringGroup = null;
    this._ringWallPts = null;
    this._ringSamples = [];
    this._ringTotalLen = 0;
    this._ringStopS = [];
    this._ringTrams = [];
    this._tramWindowMat = null;
    this._stationGlowMat = null;
    this._lampGlobeMat = null;
    this._parkLawnMat = null;
    this._foliageMats = [];

    // Pool de rótulos LOD 3D (zero alocação de DOM por frame!)
    this._labelPool = [];
    this._notableCache = [];
    this._buildingHeights = Object.create(null);
    this._lastLodUpdateAt = 0;
    this._projVec = null;

    // Estado da Navegação Imersiva (Modo A Bordo + Modo Explorar a Rua / Bicicleta)
    this._immMode = 'free'; // 'free' | 'ride' | 'street'
    this._ringStopNames = [];
    this._ride = {
      vehicle: 'tram', // 'tram' | 'rals' | 'freight' | 'ferry'
      view: 'cab',     // 'cab' | 'left' | 'right' | 'chase'
      speedMul: 1,
      paused: false,
      lookYaw: 0,
      lookPitch: -0.02,
      chaseDist: 1.0
    };
    this._street = {
      x: -200,
      z: 40,
      yaw: 0,          // rad (0 = olhando para -Z/Norte; segue convenção câmera)
      pitch: 0.03,     // rad (-0.65..+1.05)
      subMode: 'walk', // 'walk' | 'bike'
      walkTarget: null,
      bobPhase: 0,
      curSpeed: 0,
      pickDrop: false
    };
    this._walkCursorMesh = null;
    this._walkGoalMesh = null;
    this._lastImmHudAt = 0;
    this._immRaycaster = null;
    this._sampleTerrain = null;
  }

  markDirty() {
    this._dirtyWorld = true;
  }

  setLabelsVisible(visible) {
    this.showLabels = Boolean(visible);
    if (!this.showLabels) {
      this._hideAllLodLabels();
    } else {
      this._lastLodUpdateAt = 0;
    }
  }

  _hideAllLodLabels() {
    for (let i = 0; i < this._labelPool.length; i++) {
      this._labelPool[i].style.display = 'none';
    }
  }

  _disposeDynamicWorld() {
    if (!this.scene) return;
    for (const m of this._wallMeshes) {
      this.scene.remove(m);
      if (m.geometry) m.geometry.dispose();
    }
    for (const mat of this._wallMats) mat.dispose();
    this._wallMeshes = [];
    this._wallMats = [];

    if (this._corniceMesh) {
      this.scene.remove(this._corniceMesh);
      this._corniceMesh.geometry.dispose();
      this._corniceMat.dispose();
      this._corniceMesh = null;
      this._corniceMat = null;
    }
    if (this._sidewalkMesh) {
      this.scene.remove(this._sidewalkMesh);
      this._sidewalkMesh.geometry.dispose();
      this._sidewalkMat.dispose();
      this._sidewalkMesh = null;
      this._sidewalkMat = null;
    }
    if (this._urbanLifeGroup) {
      this.scene.remove(this._urbanLifeGroup);
      this._urbanLifeGroup = null;
      this._lampGlobeMat = null;
      this._parkLawnMat = null;
      this._foliageMats = [];
    }
    if (this._ringGroup) {
      this.scene.remove(this._ringGroup);
      this._ringGroup = null;
      this._ringTrams = [];
      this._tramWindowMat = null;
      this._stationGlowMat = null;
    }
    if (this.buildingsRoofsMesh) {
      this.scene.remove(this.buildingsRoofsMesh);
      this.buildingsRoofsMesh.geometry.dispose();
      this.roofsMat.dispose();
      this.buildingsRoofsMesh = null;
    }
    if (this._landmarksGroup) {
      this.scene.remove(this._landmarksGroup);
      this._landmarksGroup = null;
    }
    if (this._bridgesGroup) {
      this.scene.remove(this._bridgesGroup);
      this._bridgesGroup = null;
    }
    if (this._transitGroup) {
      this.scene.remove(this._transitGroup);
      this._transitGroup = null;
    }
  }

  _rebuildDynamicWorld(world) {
    if (!this.scene) return;
    this._disposeDynamicWorld();
    this._worldRef = world;
    this._buildBuildingsMerged(world);
    this._buildBridgesAndTransit(world);
    this._buildRingTramway(world);
    this._buildUrbanLifeAndNature(world);
    this.setTheme(this.theme);
    this._dirtyWorld = false;
    this._lastLodUpdateAt = 0;
  }

  _hexToRgb01(hex) {
    const clean = (hex || '#94a3b8').replace('#', '');
    const n = parseInt(clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  _makeTex(canvas, repeatY) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = repeatY ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  /**
   * Cria 5 pares completos de texturas arquitetônicas nórdicas (Térreo + Andares Superiores, Dia + Noite emissiva):
   * - commercial: vitrines contemporâneas 2026, toldo, porta de loja, letreiro + janelas superiores
   * - classic: soco de granito, portal de entrada, janelas altas com caixilhos + friso/cornija
   * - brick_ind: tijolo báltico, portão industrial metálico + janelas fabris/loft
   * - wood_rural: térreo de alvenaria (Landshövdingehus) + tábuas verticais nórdicas com molduras brancas
   * - modern: lobby envidraçado do chão ao teto + janelas panorâmicas com sacadas de vidro
   */
  _createArchitecturalTextures() {
    this._styleTextures = {};
    const S = 256;

    const createCanvas = () => {
      const c = document.createElement('canvas');
      c.width = S;
      c.height = S;
      return [c, c.getContext('2d')];
    };

    // ---- 1. COMMERCIAL (Vitrines + Toldo + Porta + Letreiro no térreo; janelas nórdicas acima) ----
    {
      const [gDay, gd] = createCanvas();
      const [gNgt, gn] = createCanvas();
      gd.fillStyle = '#f8f6f2';
      gd.fillRect(0, 0, S, S);
      gn.fillStyle = '#000000';
      gn.fillRect(0, 0, S, S);

      // Base / rodapé de pedra escura junto à calçada
      gd.fillStyle = '#737982';
      gd.fillRect(0, S - 24, S, 24);
      // Moldura / friso superior separando térreo dos andares
      gd.fillStyle = '#e7e2d8';
      gd.fillRect(0, 0, S, 18);
      gd.fillStyle = 'rgba(0,0,0,0.16)';
      gd.fillRect(0, 18, S, 4);
      // Faixa de letreiro escuro minimalista
      gd.fillStyle = '#27313d';
      gd.fillRect(14, 26, S - 28, 22);
      gd.fillStyle = 'rgba(248,250,252,0.55)';
      gd.fillRect(58, 34, S - 116, 6);
      // Toldo comercial listrado discreto
      gd.fillStyle = '#334d63';
      gd.fillRect(10, 50, S - 20, 22);
      gd.fillStyle = 'rgba(255,255,255,0.16)';
      for (let x = 14; x < S - 14; x += 24) gd.fillRect(x, 50, 10, 22);
      gd.fillStyle = 'rgba(0,0,0,0.28)';
      gd.fillRect(10, 72, S - 20, 5);

      // Duas vitrines amplas + porta central envidraçada
      const drawShopGlass = (x, y, w, h) => {
        gd.fillStyle = '#24303c';
        gd.fillRect(x - 4, y - 4, w + 8, h + 8);
        gd.fillStyle = '#5f849c';
        gd.fillRect(x, y, w, h);
        // Reflexo diagonal no vidro da vitrine
        gd.fillStyle = 'rgba(255,255,255,0.28)';
        gd.beginPath();
        gd.moveTo(x + 8, y + h);
        gd.lineTo(x + 28, y);
        gd.lineTo(x + 44, y);
        gd.lineTo(x + 24, y + h);
        gd.closePath();
        gd.fill();
        // Brilho quente noturno na vitrine!
        gn.fillStyle = '#fde68a';
        gn.fillRect(x + 2, y + 2, w - 4, h - 4);
      };
      drawShopGlass(16, 86, 82, 138);
      drawShopGlass(158, 86, 82, 138);
      // Porta central
      gd.fillStyle = '#1e293b';
      gd.fillRect(108, 82, 40, 162);
      gd.fillStyle = '#6f93aa';
      gd.fillRect(115, 92, 26, 98);
      gn.fillStyle = '#fbbf24';
      gn.fillRect(116, 93, 24, 96);

      // Andares superiores (4x4 janelas nórdicas clássicas)
      const [uDay, ud] = createCanvas();
      const [uNgt, un] = createCanvas();
      ud.fillStyle = '#ffffff';
      ud.fillRect(0, 0, S, S);
      un.fillStyle = '#000000';
      un.fillRect(0, 0, S, S);

      ud.fillStyle = 'rgba(0,0,0,0.08)';
      for (let r = 0; r < 4; r++) ud.fillRect(0, r * 64, S, 4);

      const litMask = [1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0, 0, 0, 1, 1, 0];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const wx = c * 64 + 14, wy = r * 64 + 13, ww = 36, wh = 42;
          ud.fillStyle = '#f8fafc';
          ud.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
          ud.fillStyle = '#4e677a';
          ud.fillRect(wx, wy, ww, wh);
          ud.fillStyle = 'rgba(255,255,255,0.22)';
          ud.fillRect(wx + 2, wy + 2, 11, wh - 4);
          ud.fillStyle = '#eef2f6';
          ud.fillRect(wx + ww / 2 - 1, wy, 2, wh);
          ud.fillRect(wx, wy + 16, ww, 2);
          ud.fillStyle = '#d6d3cd';
          ud.fillRect(wx - 4, wy + wh + 2, ww + 8, 4);
          if (litMask[r * 4 + c]) {
            un.fillStyle = (r + c) % 2 === 0 ? '#fcd34d' : '#f59e0b';
            un.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
            un.fillStyle = '#0f172a';
            un.fillRect(wx + ww / 2 - 1, wy, 2, wh);
            un.fillRect(wx, wy + 16, ww, 2);
          }
        }
      }
      this._styleTextures.commercial = {
        gDay: this._makeTex(gDay, false),
        gNgt: this._makeTex(gNgt, false),
        uDay: this._makeTex(uDay, true),
        uNgt: this._makeTex(uNgt, true)
      };
    }

    // ---- 2. CLASSIC / MONUMENTAL (Soco de granito, portal clássico, janelas altas com peitoril) ----
    {
      const [gDay, gd] = createCanvas();
      const [gNgt, gn] = createCanvas();
      gd.fillStyle = '#fbfaf7';
      gd.fillRect(0, 0, S, S);
      gn.fillStyle = '#000000';
      gn.fillRect(0, 0, S, S);

      // Friso superior de pedra
      gd.fillStyle = '#ede8dc';
      gd.fillRect(0, 0, S, 20);
      gd.fillStyle = 'rgba(0,0,0,0.14)';
      gd.fillRect(0, 20, S, 4);
      // Embasamento / soco de granito com juntas sutis
      gd.fillStyle = '#a3a6aa';
      gd.fillRect(0, S - 64, S, 64);
      gd.fillStyle = 'rgba(0,0,0,0.10)';
      gd.fillRect(0, S - 64, S, 3);
      for (let x = 0; x < S; x += 42) gd.fillRect(x, S - 64, 2, 64);
      gd.fillRect(0, S - 32, S, 2);

      // Portal residencial / monumental central
      gd.fillStyle = '#ebe5d8';
      gd.fillRect(98, 56, 60, 200);
      gd.fillStyle = '#473629';
      gd.fillRect(108, 68, 40, 188);
      // Bandeira envidraçada iluminada acima da porta
      gd.fillStyle = '#6c8ba0';
      gd.fillRect(112, 74, 32, 26);
      gn.fillStyle = '#fde047';
      gn.fillRect(113, 75, 30, 24);

      // Janelas laterais altas no térreo
      for (const wx of [24, 184]) {
        gd.fillStyle = '#f8fafc';
        gd.fillRect(wx - 4, 62, 56, 118);
        gd.fillStyle = '#4d6577';
        gd.fillRect(wx, 66, 48, 110);
        gd.fillStyle = '#f1f5f9';
        gd.fillRect(wx + 23, 66, 2, 110);
        gd.fillRect(wx, 108, 48, 2);
        gd.fillStyle = '#cfd4da';
        gd.fillRect(wx - 5, 178, 58, 6);
        gn.fillStyle = '#f59e0b';
        gn.fillRect(wx + 2, 68, 44, 106);
        gn.fillStyle = '#0f172a';
        gn.fillRect(wx + 23, 66, 2, 110);
        gn.fillRect(wx, 108, 48, 2);
      }

      // Andares superiores (janelas altas clássicas com lintel e peitoril)
      const [uDay, ud] = createCanvas();
      const [uNgt, un] = createCanvas();
      ud.fillStyle = '#ffffff';
      ud.fillRect(0, 0, S, S);
      un.fillStyle = '#000000';
      un.fillRect(0, 0, S, S);

      ud.fillStyle = 'rgba(0,0,0,0.07)';
      for (let r = 0; r < 4; r++) ud.fillRect(0, r * 64, S, 3);
      const litMask = [0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const wx = c * 64 + 16, wy = r * 64 + 11, ww = 32, wh = 44;
          // Lintel clássico acima da janela
          ud.fillStyle = '#e7e2d6';
          ud.fillRect(wx - 5, wy - 6, ww + 10, 5);
          ud.fillStyle = '#f8fafc';
          ud.fillRect(wx - 3, wy - 2, ww + 6, wh + 4);
          ud.fillStyle = '#476073';
          ud.fillRect(wx, wy, ww, wh);
          ud.fillStyle = 'rgba(255,255,255,0.20)';
          ud.fillRect(wx + 2, wy + 2, 9, wh - 4);
          ud.fillStyle = '#f1f5f9';
          ud.fillRect(wx + ww / 2 - 1, wy, 2, wh);
          ud.fillRect(wx, wy + 17, ww, 2);
          ud.fillStyle = '#d6d1c6';
          ud.fillRect(wx - 5, wy + wh + 2, ww + 10, 4);
          if (litMask[r * 4 + c]) {
            un.fillStyle = (r + c) % 2 === 0 ? '#fde047' : '#fbbf24';
            un.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
            un.fillStyle = '#0f172a';
            un.fillRect(wx + ww / 2 - 1, wy, 2, wh);
            un.fillRect(wx, wy + 17, ww, 2);
          }
        }
      }
      this._styleTextures.classic = {
        gDay: this._makeTex(gDay, false),
        gNgt: this._makeTex(gNgt, false),
        uDay: this._makeTex(uDay, true),
        uNgt: this._makeTex(uNgt, true)
      };
    }

    // ---- 3. BRICK / INDUSTRIAL (Tijolo Báltico + Portão de carga metálico + Janelas loft) ----
    {
      const drawBrickBg = (ctx) => {
        ctx.fillStyle = '#f2ede7';
        ctx.fillRect(0, 0, S, S);
        ctx.fillStyle = 'rgba(0,0,0,0.08)';
        for (let y = 0; y < S; y += 12) {
          ctx.fillRect(0, y, S, 1.5);
          const off = (Math.floor(y / 12) % 2) * 16;
          for (let x = off; x < S; x += 32) ctx.fillRect(x, y, 1.5, 12);
        }
      };

      const [gDay, gd] = createCanvas();
      const [gNgt, gn] = createCanvas();
      drawBrickBg(gd);
      gn.fillStyle = '#000000';
      gn.fillRect(0, 0, S, S);

      // Portão metálico corrugado de galpão/oficina
      gd.fillStyle = '#475569';
      gd.fillRect(16, 48, 126, 208);
      gd.fillStyle = 'rgba(15,23,42,0.34)';
      for (let y = 60; y < 252; y += 14) gd.fillRect(16, y, 126, 3);
      gd.strokeStyle = '#1e293b';
      gd.lineWidth = 4;
      gd.strokeRect(16, 48, 126, 208);

      // Janela industrial ao lado do portão
      gd.fillStyle = '#334155';
      gd.fillRect(162, 66, 76, 98);
      gd.fillStyle = '#536f84';
      gd.fillRect(166, 70, 68, 90);
      gd.fillStyle = '#1e293b';
      gd.fillRect(188, 70, 3, 90);
      gd.fillRect(212, 70, 3, 90);
      gd.fillRect(166, 100, 68, 3);
      gd.fillRect(166, 130, 68, 3);
      gn.fillStyle = '#fbbf24';
      gn.fillRect(167, 71, 66, 88);
      gn.fillStyle = '#0f172a';
      gn.fillRect(188, 70, 3, 90);
      gn.fillRect(212, 70, 3, 90);

      const [uDay, ud] = createCanvas();
      const [uNgt, un] = createCanvas();
      drawBrickBg(ud);
      un.fillStyle = '#000000';
      un.fillRect(0, 0, S, S);

      const litMask = [1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 0, 0, 1, 1];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const wx = c * 64 + 12, wy = r * 64 + 14, ww = 40, wh = 38;
          ud.fillStyle = '#334155';
          ud.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
          ud.fillStyle = '#486070';
          ud.fillRect(wx, wy, ww, wh);
          ud.fillStyle = '#1e293b';
          ud.fillRect(wx + 13, wy, 2, wh);
          ud.fillRect(wx + 26, wy, 2, wh);
          ud.fillRect(wx, wy + 18, ww, 2);
          if (litMask[r * 4 + c]) {
            un.fillStyle = '#f59e0b';
            un.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
            un.fillStyle = '#0f172a';
            un.fillRect(wx + 13, wy, 2, wh);
            un.fillRect(wx + 26, wy, 2, wh);
            un.fillRect(wx, wy + 18, ww, 2);
          }
        }
      }
      this._styleTextures.brick_ind = {
        gDay: this._makeTex(gDay, false),
        gNgt: this._makeTex(gNgt, false),
        uDay: this._makeTex(uDay, true),
        uNgt: this._makeTex(uNgt, true)
      };
    }

    // ---- 4. WOOD / RURAL (Landshövdingehus base de pedra + tábuas verticais nórdicas) ----
    {
      const [gDay, gd] = createCanvas();
      const [gNgt, gn] = createCanvas();
      // Base de alvenaria clara típica do térreo de Gotemburgo
      gd.fillStyle = '#d8d3c9';
      gd.fillRect(0, 0, S, S);
      gd.fillStyle = '#f8fafc';
      gd.fillRect(0, 0, S, 16);
      gd.fillStyle = 'rgba(0,0,0,0.12)';
      gd.fillRect(0, 16, S, 4);
      gn.fillStyle = '#000000';
      gn.fillRect(0, 0, S, S);

      // Porta aconchegante de madeira + janelas com moldura branca
      gd.fillStyle = '#5c402c';
      gd.fillRect(108, 72, 40, 184);
      gd.fillStyle = '#ffffff';
      gd.strokeStyle = '#ffffff';
      gd.lineWidth = 4;
      gd.strokeRect(106, 70, 44, 186);
      gd.fillStyle = '#7393a8';
      gd.fillRect(116, 84, 24, 42);
      gn.fillStyle = '#fde68a';
      gn.fillRect(117, 85, 22, 40);

      for (const wx of [22, 184]) {
        gd.fillStyle = '#ffffff';
        gd.fillRect(wx - 5, 68, 56, 102);
        gd.fillStyle = '#4e697d';
        gd.fillRect(wx, 73, 46, 92);
        gd.fillStyle = '#ffffff';
        gd.fillRect(wx + 22, 73, 3, 92);
        gd.fillRect(wx, 114, 46, 3);
        gn.fillStyle = '#fcd34d';
        gn.fillRect(wx + 1, 74, 44, 90);
        gn.fillStyle = '#0f172a';
        gn.fillRect(wx + 22, 73, 3, 92);
        gn.fillRect(wx, 114, 46, 3);
      }

      const [uDay, ud] = createCanvas();
      const [uNgt, un] = createCanvas();
      ud.fillStyle = '#ffffff';
      ud.fillRect(0, 0, S, S);
      // Tábuas verticais sutis de madeira pintada
      ud.fillStyle = 'rgba(0,0,0,0.09)';
      for (let x = 0; x < S; x += 10) ud.fillRect(x, 0, 1.4, S);
      un.fillStyle = '#000000';
      un.fillRect(0, 0, S, S);

      const litMask = [1, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 1];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const wx = c * 64 + 14, wy = r * 64 + 14, ww = 36, wh = 38;
          ud.fillStyle = '#ffffff';
          ud.fillRect(wx - 5, wy - 4, ww + 10, wh + 8);
          ud.fillStyle = '#496376';
          ud.fillRect(wx, wy, ww, wh);
          ud.fillStyle = '#ffffff';
          ud.fillRect(wx + ww / 2 - 1, wy, 2.5, wh);
          ud.fillRect(wx, wy + 16, ww, 2.5);
          if (litMask[r * 4 + c]) {
            un.fillStyle = '#fde047';
            un.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
            un.fillStyle = '#0f172a';
            un.fillRect(wx + ww / 2 - 1, wy, 2.5, wh);
            un.fillRect(wx, wy + 16, ww, 2.5);
          }
        }
      }
      this._styleTextures.wood_rural = {
        gDay: this._makeTex(gDay, false),
        gNgt: this._makeTex(gNgt, false),
        uDay: this._makeTex(uDay, true),
        uNgt: this._makeTex(uNgt, true)
      };
    }

    // ---- 5. MODERN 2026 (Lobby panorâmico de vidro + janelas amplas e sacadas) ----
    {
      const [gDay, gd] = createCanvas();
      const [gNgt, gn] = createCanvas();
      gd.fillStyle = '#e5e8ec';
      gd.fillRect(0, 0, S, S);
      gn.fillStyle = '#000000';
      gn.fillRect(0, 0, S, S);

      // Laje/marquise superior escura
      gd.fillStyle = '#273240';
      gd.fillRect(0, 0, S, 24);
      // Envidraçamento do chão ao teto
      gd.fillStyle = '#6c91aa';
      gd.fillRect(8, 28, S - 16, S - 36);
      gd.fillStyle = 'rgba(255,255,255,0.22)';
      gd.fillRect(22, 28, 30, S - 36);
      gd.fillRect(142, 28, 22, S - 36);
      // Perfis slim antracite
      gd.fillStyle = '#1e293b';
      for (const mx of [8, 68, 128, 188, S - 12]) gd.fillRect(mx, 28, 4, S - 36);
      gd.fillRect(8, S - 12, S - 16, 12);

      // Lobby noturno luminoso
      gn.fillStyle = '#fef08a';
      gn.fillRect(12, 32, S - 24, S - 44);
      gn.fillStyle = '#0f172a';
      for (const mx of [68, 128, 188]) gn.fillRect(mx, 28, 5, S - 36);

      const [uDay, ud] = createCanvas();
      const [uNgt, un] = createCanvas();
      ud.fillStyle = '#ffffff';
      ud.fillRect(0, 0, S, S);
      un.fillStyle = '#000000';
      un.fillRect(0, 0, S, S);

      // Faixas horizontais de laje limpa
      ud.fillStyle = 'rgba(15,23,42,0.14)';
      for (let r = 0; r < 4; r++) ud.fillRect(0, r * 64, S, 5);

      const litMask = [1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0, 1];
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const wx = c * 64 + 8, wy = r * 64 + 12, ww = 48, wh = 42;
          ud.fillStyle = '#253140';
          ud.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
          ud.fillStyle = '#5a7e96';
          ud.fillRect(wx, wy, ww, wh);
          ud.fillStyle = 'rgba(255,255,255,0.24)';
          ud.fillRect(wx + 3, wy + 2, 14, wh - 4);
          // Sacada envidraçada em colunas alternadas
          if ((r + c) % 2 === 1) {
            ud.fillStyle = 'rgba(226,232,240,0.48)';
            ud.fillRect(wx - 3, wy + wh - 14, ww + 6, 15);
            ud.fillStyle = '#334155';
            ud.fillRect(wx - 3, wy + wh - 15, ww + 6, 2);
          }
          if (litMask[r * 4 + c]) {
            un.fillStyle = (r + c) % 2 === 0 ? '#fef08a' : '#fbbf24';
            un.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
          }
        }
      }
      this._styleTextures.modern = {
        gDay: this._makeTex(gDay, false),
        gNgt: this._makeTex(gNgt, false),
        uDay: this._makeTex(uDay, true),
        uNgt: this._makeTex(uNgt, true)
      };
    }
  }

  /**
   * Texturas procedurais para o solo urbano (paralelepípedos nórdicos / gatsten),
   * campos agrícolas arados e ruas/avenidas com meio-fio de granito.
   */
  _createGroundTextures() {
    // 1. Paralelepípedos nórdicos (gatsten) — base neutra clara multiplicada pela cor do tema!
    const cobCanvas = document.createElement('canvas');
    cobCanvas.width = 256;
    cobCanvas.height = 256;
    const cctx = cobCanvas.getContext('2d');
    cctx.fillStyle = '#c8c3b8';
    cctx.fillRect(0, 0, 256, 256);

    const rows = 16;
    const cols = 12;
    const rh = 256 / rows;
    const cw = 256 / cols;
    let s = 1337;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };

    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * cw + off;
        const y = r * rh;
        const shade = Math.round(212 + (rand() - 0.5) * 34);
        const warm = Math.round((rand() - 0.5) * 10);
        cctx.fillStyle = `rgb(${shade + warm},${shade},${shade - Math.round(warm * 0.6)})`;
        cctx.fillRect(x + 1.2, y + 1.2, cw - 2.4, rh - 2.4);
        // Sutil brilho na borda superior da pedra
        cctx.fillStyle = 'rgba(255,255,255,0.12)';
        cctx.fillRect(x + 1.5, y + 1.4, cw - 3, 2);
      }
    }
    this._cobbleTex = new THREE.CanvasTexture(cobCanvas);
    this._cobbleTex.wrapS = THREE.RepeatWrapping;
    this._cobbleTex.wrapT = THREE.RepeatWrapping;
    this._cobbleTex.anisotropy = 4;

    // 2. Campos agrícolas arados (Östra Landsbygden)
    const fldCanvas = document.createElement('canvas');
    fldCanvas.width = 256;
    fldCanvas.height = 256;
    const fctx = fldCanvas.getContext('2d');
    fctx.fillStyle = '#dce0c6';
    fctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 8) {
      fctx.fillStyle = (y % 16 === 0) ? 'rgba(90,115,60,0.16)' : 'rgba(255,255,255,0.12)';
      fctx.fillRect(0, y, 256, 4);
    }
    this._fieldsTex = new THREE.CanvasTexture(fldCanvas);
    this._fieldsTex.wrapS = THREE.RepeatWrapping;
    this._fieldsTex.wrapT = THREE.RepeatWrapping;
    this._fieldsTex.anisotropy = 4;

    // 3. Vias pavimentadas (paralelepípedo/asfalto de pedra com meio-fio claro nas bordas)
    const rdCanvas = document.createElement('canvas');
    rdCanvas.width = 128;
    rdCanvas.height = 128;
    const rctx = rdCanvas.getContext('2d');
    rctx.fillStyle = '#9aa1a8';
    rctx.fillRect(0, 0, 128, 128);
    // Meio-fio de granito nos dois lados (u próximo a 0 e 1)
    rctx.fillStyle = '#e5e2dc';
    rctx.fillRect(0, 0, 14, 128);
    rctx.fillRect(114, 0, 14, 128);
    rctx.fillStyle = 'rgba(0,0,0,0.22)';
    rctx.fillRect(14, 0, 3, 128);
    rctx.fillRect(111, 0, 3, 128);
    // Pedras sutis na faixa de rolamento
    for (let y = 0; y < 128; y += 8) {
      rctx.fillStyle = 'rgba(0,0,0,0.06)';
      rctx.fillRect(17, y, 94, 1);
    }
    // Linha tracejada central discreta
    rctx.fillStyle = 'rgba(255,255,255,0.42)';
    for (let y = 6; y < 128; y += 24) {
      rctx.fillRect(62, y, 4, 12);
    }
    this._roadTex = new THREE.CanvasTexture(rdCanvas);
    this._roadTex.wrapS = THREE.ClampToEdgeWrapping;
    this._roadTex.wrapT = THREE.RepeatWrapping;
    this._roadTex.anisotropy = 4;

    // 4. Textura sólida de calçada em placas de granito nórdico (lajes claras e limpas, sem borrado!)
    const swCanvas = document.createElement('canvas');
    swCanvas.width = 256;
    swCanvas.height = 256;
    const sctx = swCanvas.getContext('2d');
    sctx.fillStyle = '#d4cfc5';
    sctx.fillRect(0, 0, 256, 256);

    const sRows = 8, sCols = 8;
    const srh = 256 / sRows, scw = 256 / sCols;
    let ss = 7711;
    const srand = () => { ss = (ss * 1664525 + 1013904223) >>> 0; return ss / 4294967296; };
    for (let r = 0; r < sRows; r++) {
      const off = (r % 2) * (scw * 0.5);
      for (let c = -1; c <= sCols; c++) {
        const x = c * scw + off;
        const y = r * srh;
        const v = Math.round(228 + (srand() - 0.5) * 14);
        sctx.fillStyle = `rgb(${v},${v - 2},${v - 6})`;
        sctx.fillRect(x + 1.2, y + 1.2, scw - 2.4, srh - 2.4);
      }
    }
    this._sidewalkTex = new THREE.CanvasTexture(swCanvas);
    this._sidewalkTex.wrapS = THREE.RepeatWrapping;
    this._sidewalkTex.wrapT = THREE.RepeatWrapping;
    this._sidewalkTex.anisotropy = 4;

    // 5. Textura do leito ferroviário do bonde (brita + dormentes paralelos)
    const trCanvas = document.createElement('canvas');
    trCanvas.width = 128;
    trCanvas.height = 128;
    const tctx = trCanvas.getContext('2d');
    tctx.fillStyle = '#8b877e';
    tctx.fillRect(0, 0, 128, 128);
    // Borda de granito do corredor do bonde
    tctx.fillStyle = '#c8c3b8';
    tctx.fillRect(0, 0, 8, 128);
    tctx.fillRect(120, 0, 8, 128);
    // Dormentes espaçados para as duas vias paralelas
    tctx.fillStyle = '#5a5147';
    for (let y = 4; y < 128; y += 16) {
      tctx.fillRect(14, y, 42, 6);
      tctx.fillRect(72, y, 42, 6);
    }
    // Faixa central de brita limpa
    tctx.fillStyle = 'rgba(255,255,255,0.08)';
    tctx.fillRect(58, 0, 12, 128);
    this._tramBedTex = new THREE.CanvasTexture(trCanvas);
    this._tramBedTex.wrapS = THREE.ClampToEdgeWrapping;
    this._tramBedTex.wrapT = THREE.RepeatWrapping;
    this._tramBedTex.anisotropy = 4;

    // 6. Textura vertical de paredão de cais em granito cortado nórdico (com linha d'água escura na base!)
    const qwCanvas = document.createElement('canvas');
    qwCanvas.width = 256;
    qwCanvas.height = 128;
    const qctx = qwCanvas.getContext('2d');
    qctx.fillStyle = '#8b8a84';
    qctx.fillRect(0, 0, 256, 128);
    // Capeamento claro de granito no topo do cais
    qctx.fillStyle = '#d8d5cc';
    qctx.fillRect(0, 0, 256, 14);
    qctx.fillStyle = 'rgba(0,0,0,0.22)';
    qctx.fillRect(0, 14, 256, 3);
    // Fiadas de blocos de granito aparelhado
    let qs = 9091;
    const qrand = () => { qs = (qs * 1664525 + 1013904223) >>> 0; return qs / 4294967296; };
    for (let r = 0; r < 5; r++) {
      const y = 17 + r * 20;
      const off = (r % 2) * 22;
      for (let x = -22; x < 260; x += 44) {
        const v = Math.round(138 + (qrand() - 0.5) * 26);
        qctx.fillStyle = `rgb(${v},${v - 1},${v - 4})`;
        qctx.fillRect(x + off + 1.5, y + 1.5, 41, 17);
      }
    }
    // Faixa úmida/musgo escuro junto à linha d'água (parte inferior da textura)
    const tideGrad = qctx.createLinearGradient(0, 82, 0, 128);
    tideGrad.addColorStop(0, 'rgba(30,45,38,0)');
    tideGrad.addColorStop(0.55, 'rgba(28,44,36,0.48)');
    tideGrad.addColorStop(1, 'rgba(18,32,28,0.78)');
    qctx.fillStyle = tideGrad;
    qctx.fillRect(0, 82, 256, 46);
    this._quayWallTex = new THREE.CanvasTexture(qwCanvas);
    this._quayWallTex.wrapS = THREE.RepeatWrapping;
    this._quayWallTex.wrapT = THREE.ClampToEdgeWrapping;
    this._quayWallTex.anisotropy = 4;

    // 7. Textura nobre do calçadão de cais (grandes lajes de granito nórdico com faixas ornamentais)
    const qdCanvas = document.createElement('canvas');
    qdCanvas.width = 256;
    qdCanvas.height = 256;
    const qdctx = qdCanvas.getContext('2d');
    qdctx.fillStyle = '#c5c1b7';
    qdctx.fillRect(0, 0, 256, 256);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 4; c++) {
        const x = c * 64 + (r % 2) * 32 - 16;
        const y = r * 32;
        const v = Math.round(204 + (qrand() - 0.5) * 18);
        qdctx.fillStyle = `rgb(${v},${v - 2},${v - 6})`;
        qdctx.fillRect(x + 1.5, y + 1.5, 61, 29);
      }
    }
    // Faixa clara de borda de granito
    qdctx.fillStyle = 'rgba(255,255,255,0.16)';
    qdctx.fillRect(0, 0, 256, 8);
    qdctx.fillRect(0, 128, 256, 6);
    this._quayDeckTex = new THREE.CanvasTexture(qdCanvas);
    this._quayDeckTex.wrapS = THREE.RepeatWrapping;
    this._quayDeckTex.wrapT = THREE.RepeatWrapping;
    this._quayDeckTex.anisotropy = 4;

    // 8. Textura de tábuas de madeira envelhecida dos 69 píeres
    const prCanvas = document.createElement('canvas');
    prCanvas.width = 128;
    prCanvas.height = 128;
    const pctx = prCanvas.getContext('2d');
    pctx.fillStyle = '#7c5c3e';
    pctx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 8) {
      const v = Math.round(132 + (qrand() - 0.5) * 24);
      pctx.fillStyle = `rgb(${v},${Math.round(v * 0.76)},${Math.round(v * 0.54)})`;
      pctx.fillRect(2, y + 1, 124, 6.2);
      pctx.fillStyle = 'rgba(25,18,12,0.28)';
      pctx.fillRect(0, y, 128, 1.2);
    }
    // Longarinas laterais escuras do píer
    pctx.fillStyle = '#5c422c';
    pctx.fillRect(0, 0, 7, 128);
    pctx.fillRect(121, 0, 7, 128);
    this._pierTex = new THREE.CanvasTexture(prCanvas);
    this._pierTex.wrapS = THREE.ClampToEdgeWrapping;
    this._pierTex.wrapT = THREE.RepeatWrapping;
    this._pierTex.anisotropy = 4;
  }

  _initScene(world) {
    if (this.initialized) return;
    this._worldRef = world;
    this._projVec = new THREE.Vector3();

    this.scene = new THREE.Scene();

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(50, w / h, 4, 26000);

    this.webgl = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
    this.webgl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.webgl.setSize(w, h);
    this.webgl.toneMapping = THREE.ACESFilmicToneMapping;
    this.webgl.toneMappingExposure = 0.94;
    this.webgl.domElement.className = 'viewer3d-canvas';
    this.container.appendChild(this.webgl.domElement);

    // Iluminação realista (Hemisférica + Sol direcional + Luz de preenchimento)
    this.hemiLight = new THREE.HemisphereLight(0xf0f7ff, 0x7c7060, 0.54);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e4, 0.72);
    this.sunLight.position.set(1600, 2200, 1400);
    this.scene.add(this.sunLight);

    this.fillLight = new THREE.DirectionalLight(0xb8d4f0, 0.20);
    this.fillLight.position.set(-1400, 900, -1200);
    this.scene.add(this.fillLight);

    this._createArchitecturalTextures();
    this._createGroundTextures();
    this._buildTerrainAndWater();
    this._buildWallsAndTowers();
    this._buildWaterfrontAndPiers();
    this._buildBuildingsMerged(world);
    this._buildBridgesAndTransit(world);
    this._buildRingTramway(world);
    this._buildRalsSystem3D();
    this._buildStadium3D();
    this._buildAirport3D();
    this._buildIndustrialParks3D(world);
    this._buildDeepPort3D();
    this._buildCivicAndCoastalLandmarks3D();
    this._buildNordicLandscape3D();
    this._buildUrbanLifeAndNature(world);
    this._buildImmersiveCursors();

    this._bindEvents();
    this.setTheme(this.theme);
    this.initialized = true;
  }

  _buildPolygonMesh(ringsList, yPos, material, uvScale = 0) {
    const positions = [];
    const uvs = uvScale > 0 ? [] : null;
    for (const ring of ringsList) {
      if (!ring || ring.length < 3) continue;
      const contour = [];
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i];
        const prev = contour[contour.length - 1];
        if (!prev || Math.hypot(p[0] - prev.x, p[1] - prev.y) > 0.1) {
          contour.push(new THREE.Vector2(p[0], p[1]));
        }
      }
      if (contour.length > 2 && contour[0].distanceTo(contour[contour.length - 1]) < 0.1) contour.pop();
      if (contour.length < 3) continue;

      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (let t = 0; t < tris.length; t++) {
        const [i0, i1, i2] = tris[t];
        const a = contour[i0], b = contour[i1], c = contour[i2];
        const crossY = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (crossY <= 0) {
          positions.push(a.x, yPos, a.y, b.x, yPos, b.y, c.x, yPos, c.y);
          if (uvs) uvs.push(a.x / uvScale, a.y / uvScale, b.x / uvScale, b.y / uvScale, c.x / uvScale, c.y / uvScale);
        } else {
          positions.push(a.x, yPos, a.y, c.x, yPos, c.y, b.x, yPos, b.y);
          if (uvs) uvs.push(a.x / uvScale, a.y / uvScale, c.x / uvScale, c.y / uvScale, b.x / uvScale, b.y / uvScale);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    if (uvs) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, material);
  }

  _computeMiteredRiverGeometry(rawPts, halfRiv, bankWidth = 12.5) {
    const pts = [];
    for (let i = 0; i < rawPts.length; i++) {
      const p = rawPts[i];
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.5) {
        pts.push([p[0], p[1]]);
      }
    }
    const n = pts.length;
    if (n < 2) return null;

    const segNorms = [];
    for (let i = 0; i < n - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dz = pts[i + 1][1] - pts[i][1];
      const len = Math.hypot(dx, dz) || 1;
      segNorms.push([-dz / len, dx / len]);
    }

    const leftIn = [], rightIn = [];
    const leftOut = [], rightOut = [];
    const leftMask = [], rightMask = [];
    const leftWater = [], rightWater = [];
    const outerBank = halfRiv + bankWidth;
    const maskHalf = halfRiv + 2.2;  // Recua 2.2u sob a laje sólida de granito do cais para eliminar qualquer fresta de 1px!
    const waterHalf = halfRiv + 6.5; // Avança 6.5u sob o paredão de granito para água 100% contínua sem costura!

    for (let i = 0; i < n; i++) {
      let mx, mz, sc = 1;
      if (i === 0) {
        mx = segNorms[0][0]; mz = segNorms[0][1];
      } else if (i === n - 1) {
        mx = segNorms[n - 2][0]; mz = segNorms[n - 2][1];
      } else {
        const n1 = segNorms[i - 1], n2 = segNorms[i];
        const bx = n1[0] + n2[0], bz = n1[1] + n2[1];
        const bl = Math.hypot(bx, bz);
        if (bl < 1e-4) {
          mx = n2[0]; mz = n2[1];
        } else {
          mx = bx / bl; mz = bz / bl;
          const denom = mx * n2[0] + mz * n2[1];
          sc = 1 / Math.max(0.50, denom);
        }
      }
      const px = pts[i][0], pz = pts[i][1];
      leftIn.push([px + mx * halfRiv * sc, pz + mz * halfRiv * sc]);
      rightIn.push([px - mx * halfRiv * sc, pz - mz * halfRiv * sc]);
      leftOut.push([px + mx * outerBank * sc, pz + mz * outerBank * sc]);
      rightOut.push([px - mx * outerBank * sc, pz - mz * outerBank * sc]);
      leftMask.push([px + mx * maskHalf * sc, pz + mz * maskHalf * sc]);
      rightMask.push([px - mx * maskHalf * sc, pz - mz * maskHalf * sc]);
      leftWater.push([px + mx * waterHalf * sc, pz + mz * waterHalf * sc]);
      rightWater.push([px - mx * waterHalf * sc, pz - mz * waterHalf * sc]);
    }

    // Estende a máscara de stencil e a lâmina d'água 35u além da foz (pts[0]) para recortar limpo a costa da baía!
    const d0x = pts[0][0] - pts[1][0], d0z = pts[0][1] - pts[1][1];
    const l0 = Math.hypot(d0x, d0z) || 1;
    const extX = pts[0][0] + (d0x / l0) * 35;
    const extZ = pts[0][1] + (d0z / l0) * 35;
    const n0x = segNorms[0][0], n0z = segNorms[0][1];
    const leftMaskExt = [[extX + n0x * maskHalf, extZ + n0z * maskHalf], ...leftMask];
    const rightMaskExt = [[extX - n0x * maskHalf, extZ - n0z * maskHalf], ...rightMask];
    const leftWaterExt = [[extX + n0x * waterHalf, extZ + n0z * waterHalf], ...leftWater];
    const rightWaterExt = [[extX - n0x * waterHalf, extZ - n0z * waterHalf], ...rightWater];

    return {
      pts,
      leftIn, rightIn,
      leftOut, rightOut,
      leftMask: leftMaskExt, rightMask: rightMaskExt,
      leftWater: leftWaterExt, rightWater: rightWaterExt
    };
  }

  _buildQuadStripGeometry(leftArr, rightArr, yPos) {
    const positions = [];
    const normals = [];
    const pushUpTri = (a, b, c) => {
      const crossY = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (crossY <= 0) {
        positions.push(a[0], yPos, a[1], b[0], yPos, b[1], c[0], yPos, c[1]);
      } else {
        positions.push(a[0], yPos, a[1], c[0], yPos, c[1], b[0], yPos, b[1]);
      }
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    };
    const count = Math.min(leftArr.length, rightArr.length);
    for (let i = 0; i < count - 1; i++) {
      const l0 = leftArr[i], r0 = rightArr[i];
      const l1 = leftArr[i + 1], r1 = rightArr[i + 1];
      pushUpTri(l0, r1, r0);
      pushUpTri(l0, l1, r1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    return geo;
  }

  _buildRibbonGeometry(polylines, width, yBottom, height, withRoadUv = false) {
    const positions = [];
    const normals = [];
    const uvs = withRoadUv ? [] : null;
    const halfW = width * 0.5;
    const yTop = yBottom + height;

    const pushTopTri = (a, b, c, ua, va, ub, vb, uc, vc) => {
      const crossY = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (crossY <= 0) {
        positions.push(a[0], yTop, a[1], b[0], yTop, b[1], c[0], yTop, c[1]);
        if (uvs) uvs.push(ua, va, ub, vb, uc, vc);
      } else {
        positions.push(a[0], yTop, a[1], c[0], yTop, c[1], b[0], yTop, b[1]);
        if (uvs) uvs.push(ua, va, uc, vc, ub, vb);
      }
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    };

    for (const rawPts of polylines) {
      if (!rawPts || rawPts.length < 2) continue;
      const clean = [];
      for (let i = 0; i < rawPts.length; i++) {
        const p = rawPts[i];
        const prev = clean[clean.length - 1];
        if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.25) {
          clean.push([p[0], p[1]]);
        }
      }
      if (clean.length < 2) continue;

      const isClosed = clean.length >= 3 &&
        Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) < 0.5;
      const pts = isClosed ? clean.slice(0, -1) : clean;
      const n = pts.length;
      const segCount = isClosed ? n : n - 1;
      if (segCount < 1) continue;

      const segN = [];
      const segLen = [];
      for (let k = 0; k < segCount; k++) {
        const a = pts[k], b = pts[(k + 1) % n];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const len = Math.hypot(dx, dz) || 1;
        segN.push([-dz / len, dx / len]);
        segLen.push(len);
      }

      const leftPts = [], rightPts = [];
      for (let i = 0; i < n; i++) {
        let nx, nz, sc = 1;
        if (!isClosed && i === 0) {
          nx = segN[0][0]; nz = segN[0][1];
        } else if (!isClosed && i === n - 1) {
          nx = segN[segCount - 1][0]; nz = segN[segCount - 1][1];
        } else {
          const prevIdx = (i - 1 + segCount) % segCount;
          const nextIdx = i % segCount;
          const n1 = segN[prevIdx], n2 = segN[nextIdx];
          const bx = n1[0] + n2[0], bz = n1[1] + n2[1];
          const bl = Math.hypot(bx, bz);
          if (bl < 1e-4) {
            nx = n2[0]; nz = n2[1];
          } else {
            nx = bx / bl; nz = bz / bl;
            const denom = nx * n2[0] + nz * n2[1];
            sc = 1 / Math.max(0.48, denom);
            // Evita dobra em segmentos curtíssimos com ângulo fechado
            const minLen = Math.min(segLen[prevIdx], segLen[nextIdx]);
            const tanShift = halfW * Math.sqrt(Math.max(0, sc * sc - 1));
            if (tanShift > minLen * 0.45 && tanShift > 1e-4) {
              const clampedTan = (minLen * 0.45) / halfW;
              sc = Math.min(sc, Math.hypot(1, clampedTan));
            }
          }
        }
        const p = pts[i];
        leftPts.push([p[0] + nx * halfW * sc, p[1] + nz * halfW * sc]);
        rightPts.push([p[0] - nx * halfW * sc, p[1] - nz * halfW * sc]);
      }

      let accDist = 0;
      for (let k = 0; k < segCount; k++) {
        const i0 = k, i1 = (k + 1) % n;
        const p1 = leftPts[i0], p2 = rightPts[i0];
        const p3 = rightPts[i1], p4 = leftPts[i1];
        const len = segLen[k];
        const v0 = accDist / 18;
        const v1 = (accDist + len) / 18;

        pushTopTri(p1, p3, p2, 0, v0, 1, v1, 1, v0);
        pushTopTri(p1, p4, p3, 0, v0, 0, v1, 1, v1);
        accDist += len;

        if (height > 0.2) {
          const snx = segN[k][0], snz = segN[k][1];
          positions.push(p1[0], yBottom, p1[1], p1[0], yTop, p1[1], p4[0], yTop, p4[1]);
          positions.push(p1[0], yBottom, p1[1], p4[0], yTop, p4[1], p4[0], yBottom, p4[1]);
          for (let j = 0; j < 6; j++) normals.push(snx, 0, snz);
          positions.push(p2[0], yBottom, p2[1], p3[0], yTop, p3[1], p2[0], yTop, p2[1]);
          positions.push(p2[0], yBottom, p2[1], p3[0], yBottom, p3[1], p3[0], yTop, p3[1]);
          for (let j = 0; j < 6; j++) normals.push(-snx, 0, -snz);
          if (uvs) {
            for (let j = 0; j < 12; j++) uvs.push(0, 0);
          }
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    if (uvs) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  /**
   * Constrói malhas 3D contínuas de vias + pontes nórdicas em arco alinhadas 100% ao traçado real das ruas!
   * Elimina qualquer ponte desalinhada ou flutuante: a própria pista sobe suavemente sobre o Rio Emelle
   * acompanhada de calçadas elevadas de granito, tabuleiro/vigas de pedra, encontros nas margens, pilares
   * na água, guarda-corpos metálicos, pilones de entrada e postes iluminados.
   */
  _buildElevatedRoadsAndBridges(polylines, roadWidth, baseY, outBridgeGroup, outLamps = null) {
    const rv = this._riverCoords;
    const halfRiv = (this._riverCarveWidth || 104) * 0.5; // 52u
    const rampDist = halfRiv + 28; // 80u (rampa começa 15.5u terra adentro do cais Älvkajen!)
    const halfRoad = roadWidth * 0.5;
    const halfWalk = halfRoad + 2.35;
    const halfRail = halfWalk - 0.26;

    const roadPos = [], roadNorm = [], roadUv = [];
    const walkPos = [], walkNorm = [], walkUv = [];
    const stonePos = [], stoneNorm = [];
    const railPos = [], railNorm = [];
    const pierSpecs = [];
    const pylonSpecs = [];

    const pushUpQuad3D = (arrP, arrN, arrU, p1, p2, p3, p4, uv1, uv2, uv3, uv4) => {
      const pushTri = (a, b, c, ua, ub, uc) => {
        const crossY = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
        if (crossY <= 0) {
          arrP.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
          if (arrU) arrU.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
        } else {
          arrP.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
          if (arrU) arrU.push(ua[0], ua[1], uc[0], uc[1], ub[0], ub[1]);
        }
        arrN.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      };
      pushTri(p1, p3, p2, uv1, uv3, uv2);
      pushTri(p1, p4, p3, uv1, uv4, uv3);
    };

    const pushSideQuad3D = (arrP, arrN, p1, p2, p3, p4, nx, ny, nz) => {
      arrP.push(p1[0], p1[1], p1[2], p3[0], p3[1], p3[2], p2[0], p2[1], p2[2]);
      arrP.push(p1[0], p1[1], p1[2], p4[0], p4[1], p4[2], p3[0], p3[1], p3[2]);
      for (let k = 0; k < 6; k++) arrN.push(nx, ny, nz);
    };

    const distToRiver = (x, z) => (rv && rv.length >= 2) ? EmelleGeo.pointToPolylineDistance([x, z], rv) : 99999;

    for (const rawPts of polylines) {
      if (!rawPts || rawPts.length < 2) continue;
      const clean = [];
      for (let i = 0; i < rawPts.length; i++) {
        const p = rawPts[i];
        const prev = clean[clean.length - 1];
        if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.25) clean.push([p[0], p[1]]);
      }
      if (clean.length < 2) continue;

      // 1. Subdivisão adaptativa: malha fina (~5.5u) APENAS nos trechos próximos ao rio (< 135u)
      const samples = [];
      let cumS = 0;
      for (let i = 0; i < clean.length - 1; i++) {
        const a = clean[i], b = clean[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const dA = distToRiver(a[0], a[1]);
        const dB = distToRiver(b[0], b[1]);
        const dM = distToRiver((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5);
        const nearRiver = (dA < 135 || dB < 135 || dM < 135 || (len > 160 && Math.min(dA, dB, dM) < 260));
        const steps = nearRiver ? Math.max(2, Math.ceil(len / 5.5)) : 1;
        for (let st = 0; st < steps; st++) {
          const t = st / steps;
          const x = a[0] + dx * t;
          const z = a[1] + dz * t;
          samples.push({ x, z, s: cumS + len * t, rDist: distToRiver(x, z), y: baseY, u: -1, onBridge: false });
        }
        cumS += len;
      }
      const lastP = clean[clean.length - 1];
      samples.push({ x: lastP[0], z: lastP[1], s: cumS, rDist: distToRiver(lastP[0], lastP[1]), y: baseY, u: -1, onBridge: false });

      const n = samples.length;
      if (n < 2) continue;

      // 2. Identifica intervalos contíguos que REALMENTE cruzam o leito d'água do rio (min rDist < halfRiv - 10)
      const bridgeSpans = [];
      let inSpan = false, spanStart = 0, minSpanR = 99999;
      for (let i = 0; i < n; i++) {
        const near = samples[i].rDist < rampDist;
        if (near && !inSpan) {
          inSpan = true;
          spanStart = i;
          minSpanR = samples[i].rDist;
        } else if (near && inSpan) {
          if (samples[i].rDist < minSpanR) minSpanR = samples[i].rDist;
        } else if (!near && inSpan) {
          if (minSpanR < halfRiv - 10 && i - 1 > spanStart) {
            bridgeSpans.push({ start: Math.max(0, spanStart - 1), end: i });
          }
          inSpan = false;
        }
      }
      if (inSpan && minSpanR < halfRiv - 10 && n - 1 > spanStart) {
        bridgeSpans.push({ start: Math.max(0, spanStart - 1), end: n - 1 });
      }

      // 3. Aplica curva de elevação suave C1 em arco nórdico (baseY -> +1.96u no vão central)
      const bridgePeakDelta = 1.48;
      for (const sp of bridgeSpans) {
        const s0 = samples[sp.start].s;
        const s1 = samples[sp.end].s;
        const spanLen = Math.max(1, s1 - s0);
        for (let i = sp.start; i <= sp.end; i++) {
          const u = Math.max(0, Math.min(1, (samples[i].s - s0) / spanLen));
          const arch = Math.pow(Math.sin(Math.PI * u), 1.15);
          samples[i].y = baseY + bridgePeakDelta * arch;
          samples[i].u = u;
          samples[i].onBridge = true;
        }
      }

      // 4. Calcula normais 2D em meia-esquadria (miter) ao longo da polilinha para emendas 100% contínuas!
      const segN = [], segLen = [];
      for (let i = 0; i < n - 1; i++) {
        const dx = samples[i + 1].x - samples[i].x;
        const dz = samples[i + 1].z - samples[i].z;
        const len = Math.hypot(dx, dz) || 1;
        segN.push([-dz / len, dx / len]);
        segLen.push(len);
      }

      const mitN = [], mitSc = [];
      for (let i = 0; i < n; i++) {
        let nx, nz, sc = 1;
        if (i === 0) {
          nx = segN[0][0]; nz = segN[0][1];
        } else if (i === n - 1) {
          nx = segN[n - 2][0]; nz = segN[n - 2][1];
        } else {
          const n1 = segN[i - 1], n2 = segN[i];
          const bx = n1[0] + n2[0], bz = n1[1] + n2[1];
          const bl = Math.hypot(bx, bz);
          if (bl < 1e-4) {
            nx = n2[0]; nz = n2[1];
          } else {
            nx = bx / bl; nz = bz / bl;
            const denom = nx * n2[0] + nz * n2[1];
            sc = 1 / Math.max(0.55, denom);
            const minL = Math.min(segLen[i - 1], segLen[i]);
            const tanShift = halfWalk * Math.sqrt(Math.max(0, sc * sc - 1));
            if (tanShift > minL * 0.45 && tanShift > 1e-4) {
              const clampedTan = (minL * 0.45) / halfWalk;
              sc = Math.min(sc, Math.hypot(1, clampedTan));
            }
          }
        }
        mitN.push([nx, nz]);
        mitSc.push(sc);
      }

      const ptAt = (i, off, y) => [
        samples[i].x + mitN[i][0] * off * mitSc[i],
        y,
        samples[i].z + mitN[i][1] * off * mitSc[i]
      ];

      // 5. Emite a pista contínua de asfalto (subindo/descendo suavemente na ponte!) + estrutura 3D das pontes
      for (let i = 0; i < n - 1; i++) {
        const a = samples[i], b = samples[i + 1];
        const v0 = a.s / 18, v1 = b.s / 18;
        const rL0 = ptAt(i, halfRoad, a.y);
        const rR0 = ptAt(i, -halfRoad, a.y);
        const rR1 = ptAt(i + 1, -halfRoad, b.y);
        const rL1 = ptAt(i + 1, halfRoad, b.y);
        pushUpQuad3D(roadPos, roadNorm, roadUv, rL0, rR0, rR1, rL1, [0, v0], [1, v0], [1, v1], [0, v1]);

        if (!outBridgeGroup) continue;
        if (!a.onBridge || !b.onBridge) continue;

        const uA = a.u, uB = b.u;
        const uMid = (uA + uB) * 0.5;
        const curbA = 0.22 * Math.min(1, Math.sin(Math.PI * uA) * 5.0);
        const curbB = 0.22 * Math.min(1, Math.sin(Math.PI * uB) * 5.0);
        const thickA = 0.90 + 0.45 * (1 - Math.sin(Math.PI * uA));
        const thickB = 0.90 + 0.45 * (1 - Math.sin(Math.PI * uB));

        const wL0 = ptAt(i, halfWalk, a.y + curbA);
        const wL1 = ptAt(i + 1, halfWalk, b.y + curbB);
        const wR0 = ptAt(i, -halfWalk, a.y + curbA);
        const wR1 = ptAt(i + 1, -halfWalk, b.y + curbB);
        const iL0 = ptAt(i, halfRoad, a.y + curbA);
        const iL1 = ptAt(i + 1, halfRoad, b.y + curbB);
        const iR0 = ptAt(i, -halfRoad, a.y + curbA);
        const iR1 = ptAt(i + 1, -halfRoad, b.y + curbB);

        // Calçadas laterais elevadas de granito sobre toda a ponte
        pushUpQuad3D(
          walkPos, walkNorm, walkUv, wL0, iL0, iL1, wL1,
          [wL0[0] / 12, wL0[2] / 12], [iL0[0] / 12, iL0[2] / 12], [iL1[0] / 12, iL1[2] / 12], [wL1[0] / 12, wL1[2] / 12]
        );
        pushUpQuad3D(
          walkPos, walkNorm, walkUv, iR0, wR0, wR1, iR1,
          [iR0[0] / 12, iR0[2] / 12], [wR0[0] / 12, wR0[2] / 12], [wR1[0] / 12, wR1[2] / 12], [iR1[0] / 12, iR1[2] / 12]
        );

        // Meio-fio interno entre calçada e asfalto da ponte
        pushSideQuad3D(stonePos, stoneNorm, rL0, iL0, iL1, rL1, -segN[i][0], 0, -segN[i][1]);
        pushSideQuad3D(stonePos, stoneNorm, iR0, rR0, rR1, iR1, segN[i][0], 0, segN[i][1]);

        // Tabuleiro de pedra + vigas laterais + face inferior do arco (visível ao olhar de baixo!)
        if (uMid > 0.03 && uMid < 0.97) {
          const isAbutment = (a.rDist >= halfRiv - 5 && a.rDist <= halfRiv + 9) || (b.rDist >= halfRiv - 5 && b.rDist <= halfRiv + 9);
          const yBotA = isAbutment ? -2.85 : (a.y - thickA);
          const yBotB = isAbutment ? -2.85 : (b.y - thickB);
          const bL0 = [wL0[0], yBotA, wL0[2]];
          const bL1 = [wL1[0], yBotB, wL1[2]];
          const bR0 = [wR0[0], yBotA, wR0[2]];
          const bR1 = [wR1[0], yBotB, wR1[2]];

          pushSideQuad3D(stonePos, stoneNorm, bL0, wL0, wL1, bL1, segN[i][0], 0, segN[i][1]);
          pushSideQuad3D(stonePos, stoneNorm, wR0, bR0, bR1, wR1, -segN[i][0], 0, -segN[i][1]);
          pushSideQuad3D(stonePos, stoneNorm, bL0, bL1, bR1, bR0, 0, -1, 0);
        }

        // Guarda-corpos metálicos nórdicos + corrimão superior sobre o vão da ponte
        if (uMid > 0.06 && uMid < 0.94) {
          const railH = 1.15;
          for (const side of [-1, 1]) {
            const gOff = side * halfRail;
            const gA0 = ptAt(i, gOff, a.y + curbA);
            const gA1 = ptAt(i, gOff, a.y + curbA + railH);
            const gB1 = ptAt(i + 1, gOff, b.y + curbB + railH);
            const gB0 = ptAt(i + 1, gOff, b.y + curbB);
            pushSideQuad3D(railPos, railNorm, gA0, gA1, gB1, gB0, segN[i][0] * side, 0, segN[i][1] * side);

            // Corrimão superior sólido
            const cOutA = ptAt(i, gOff + side * 0.22, a.y + curbA + railH);
            const cInA = ptAt(i, gOff - side * 0.22, a.y + curbA + railH);
            const cInB = ptAt(i + 1, gOff - side * 0.22, b.y + curbB + railH);
            const cOutB = ptAt(i + 1, gOff + side * 0.22, b.y + curbB + railH);
            pushUpQuad3D(railPos, railNorm, null, cOutA, cInA, cInB, cOutB);
          }
        }
      }

      // 6. Pilares de alvenaria APENAS sobre a água aberta + Pilones de entrada + Postes da ponte!
      if (outBridgeGroup) {
        for (const sp of bridgeSpans) {
          const s0 = samples[sp.start].s;
          const s1 = samples[sp.end].s;
          const spanLen = Math.max(1, s1 - s0);

          const sampleAtS = (targetS) => {
            for (let i = sp.start; i < sp.end; i++) {
              if (samples[i + 1].s >= targetS) {
                const segL = Math.max(0.01, samples[i + 1].s - samples[i].s);
                const t = Math.max(0, Math.min(1, (targetS - samples[i].s) / segL));
                const dx = samples[i + 1].x - samples[i].x;
                const dz = samples[i + 1].z - samples[i].z;
                const len = Math.hypot(dx, dz) || 1;
                return {
                  x: samples[i].x + dx * t,
                  z: samples[i].z + dz * t,
                  y: samples[i].y + (samples[i + 1].y - samples[i].y) * t,
                  nx: -dz / len,
                  nz: dx / len,
                  ang: -Math.atan2(dz, dx)
                };
              }
            }
            return null;
          };

          // 4 Pilones nórdicos de granito marcando as cabeceiras de entrada da ponte
          for (const uEnd of [0.07, 0.93]) {
            const p = sampleAtS(s0 + spanLen * uEnd);
            if (!p) continue;
            for (const side of [-1, 1]) {
              pylonSpecs.push({
                x: p.x + p.nx * (halfRail * side),
                y: p.y + 0.18,
                z: p.z + p.nz * (halfRail * side),
                ang: p.ang
              });
            }
          }

          // Pilares de sustentação exclusivamente no trecho de água aberta (rDist < halfRiv - 12)
          let wStartS = null, wEndS = null;
          for (let i = sp.start; i <= sp.end; i++) {
            if (samples[i].rDist < halfRiv - 12) {
              if (wStartS === null) wStartS = samples[i].s;
              wEndS = samples[i].s;
            }
          }
          if (wStartS !== null && wEndS !== null && (wEndS - wStartS) > 25) {
            const waterLen = wEndS - wStartS;
            const pierFracs = waterLen > 85 ? [0.22, 0.50, 0.78] : [0.30, 0.70];
            for (const f of pierFracs) {
              const p = sampleAtS(wStartS + waterLen * f);
              if (p) pierSpecs.push({ x: p.x, y: p.y, z: p.z, ang: p.ang, width: halfWalk * 2.02 });
            }
          }

          // Postes escandinavos ao longo das duas calçadas da ponte (acendem à noite!)
          if (outLamps) {
            const lampStep = 34;
            for (let ls = s0 + spanLen * 0.16; ls <= s0 + spanLen * 0.84; ls += lampStep) {
              const p = sampleAtS(ls);
              if (!p) continue;
              for (const side of [-1, 1]) {
                outLamps.push({
                  x: p.x + p.nx * ((halfWalk - 0.85) * side),
                  y: p.y + 0.20,
                  z: p.z + p.nz * ((halfWalk - 0.85) * side)
                });
              }
            }
          }
        }
      }
    }

    // Monta malha contínua da pista (asfalto + meio-fio)
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));

    // Monta malhas mescladas das pontes no outBridgeGroup (apenas 3 draw calls + instâncias!)
    if (outBridgeGroup) {
      if (walkPos.length > 0) {
        const wg = new THREE.BufferGeometry();
        wg.setAttribute('position', new THREE.Float32BufferAttribute(walkPos, 3));
        wg.setAttribute('normal', new THREE.Float32BufferAttribute(walkNorm, 3));
        wg.setAttribute('uv', new THREE.Float32BufferAttribute(walkUv, 2));
        const walkMat = new THREE.MeshLambertMaterial({ color: 0xd8d3c8, map: this._quayDeckTex });
        const wMesh = new THREE.Mesh(wg, walkMat);
        wMesh.renderOrder = 5;
        outBridgeGroup.add(wMesh);
      }
      if (stonePos.length > 0) {
        const sg = new THREE.BufferGeometry();
        sg.setAttribute('position', new THREE.Float32BufferAttribute(stonePos, 3));
        sg.setAttribute('normal', new THREE.Float32BufferAttribute(stoneNorm, 3));
        const stoneMat = new THREE.MeshStandardMaterial({ color: 0xc5bfb1, roughness: 0.78, side: THREE.DoubleSide });
        const sMesh = new THREE.Mesh(sg, stoneMat);
        sMesh.renderOrder = 5;
        outBridgeGroup.add(sMesh);
      }
      if (railPos.length > 0) {
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
        rg.setAttribute('normal', new THREE.Float32BufferAttribute(railNorm, 3));
        const railMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.5, roughness: 0.42, side: THREE.DoubleSide });
        const rMesh = new THREE.Mesh(rg, railMat);
        rMesh.renderOrder = 5;
        outBridgeGroup.add(rMesh);
      }
      if (pierSpecs.length > 0) {
        const pierMat = new THREE.MeshStandardMaterial({ color: 0x8a8478, roughness: 0.82 });
        const pierGeo = new THREE.BoxGeometry(3.4, 1, 1);
        for (const pc of pierSpecs) {
          const topY = pc.y - 0.35;
          const botY = -2.85;
          const ph = Math.max(1, topY - botY);
          const pier = new THREE.Mesh(pierGeo, pierMat);
          pier.scale.set(1, ph, pc.width);
          pier.position.set(pc.x, botY + ph * 0.5, pc.z);
          pier.rotation.y = pc.ang;
          outBridgeGroup.add(pier);
        }
      }
      if (pylonSpecs.length > 0) {
        const pyMat = new THREE.MeshStandardMaterial({ color: 0xbcb6a8, roughness: 0.75 });
        const pyGeo = new THREE.BoxGeometry(1.15, 1.95, 1.15);
        for (const py of pylonSpecs) {
          const m = new THREE.Mesh(pyGeo, pyMat);
          m.position.set(py.x, py.y + 0.95, py.z);
          m.rotation.y = py.ang;
          outBridgeGroup.add(m);
        }
      }
    }

    return roadGeo;
  }

  _buildTerrainAndWater() {
    const byId = {};
    for (const f of this.mapData.features) byId[f.id] = f;

    this._waterY = -2.35; // Água rebaixada (~3,8 m abaixo do cais) para efeito real de cais nórdico!

    this.waterMat = new THREE.MeshStandardMaterial({
      color: 0x35748a,
      roughness: 0.20,
      metalness: 0.22
    });
    const seaGeo = new THREE.PlaneGeometry(40000, 40000);
    seaGeo.rotateX(-Math.PI / 2);
    const seaMesh = new THREE.Mesh(seaGeo, this.waterMat);
    seaMesh.position.y = this._waterY - 0.08;
    seaMesh.renderOrder = -8;
    this.scene.add(seaMesh);

    // 1. Geometria mitered unificada do Rio Emelle (máscara stencil + lâmina d'água + margens do cais Älvkajen!)
    // Elimina 100% os triângulos/frestas nos nós entre segmentos retos em todas as curvas do rio!
    this._riverCarveWidth = 104;
    this._riverGeom = null;
    if (byId.rivers && byId.rivers.geometries) {
      const rv = byId.rivers.geometries[0];
      this._riverCoords = rv.coordinates;
      this._riverGeom = this._computeMiteredRiverGeometry(rv.coordinates, this._riverCarveWidth * 0.5, 12.5);

      if (this._riverGeom) {
        const maskGeo = this._buildQuadStripGeometry(this._riverGeom.leftMask, this._riverGeom.rightMask, 0.0);
        const maskMat = new THREE.MeshBasicMaterial({
          colorWrite: false,
          depthWrite: false,
          side: THREE.DoubleSide,
          stencilWrite: true,
          stencilRef: 1,
          stencilFunc: THREE.AlwaysStencilFunc,
          stencilZPass: THREE.ReplaceStencilOp
        });
        const riverMask = new THREE.Mesh(maskGeo, maskMat);
        riverMask.renderOrder = -10; // Renderiza estritamente ANTES de qualquer malha da cena!
        this.scene.add(riverMask);

        // Água profunda contínua do Rio Emelle no fundo do canal recortado (y = -2.32), sem sobreposições nem triângulos!
        const rGeo = this._buildQuadStripGeometry(this._riverGeom.leftWater, this._riverGeom.rightWater, this._waterY + 0.03);
        this.riverMesh = new THREE.Mesh(rGeo, this.waterMat);
        this.riverMesh.renderOrder = -8;
        this.scene.add(this.riverMesh);
      }
    }

    // 2. Piso urbano de paralelepípedos nórdicos (respeita o recorte stencil contínuo do rio!)
    this.earthMat = new THREE.MeshLambertMaterial({
      color: 0xc8bfa8,
      map: this._cobbleTex,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp
    });
    if (byId.earth && byId.earth.coordinates) {
      this._earthRing = byId.earth.coordinates[0];
      this.earthMesh = this._buildPolygonMesh([this._earthRing], 0.0, this.earthMat, 22);
      this.earthMesh.renderOrder = -9;
      this.scene.add(this.earthMesh);
    }

    // 3. Campos agrícolas com sulcos arados (também respeita o recorte stencil contínuo do rio)
    this.fieldsMat = new THREE.MeshLambertMaterial({
      color: 0xb2b580,
      map: this._fieldsTex,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp
    });
    if (byId.fields && byId.fields.coordinates) {
      this._fieldRings = byId.fields.coordinates.map(p => p[0]);
      this.fieldsMesh = this._buildPolygonMesh(this._fieldRings, 0.22, this.fieldsMat, 48);
      this.fieldsMesh.renderOrder = -9;
      this.scene.add(this.fieldsMesh);
    }

    // 4. Água costeira / baía portuária no nível rebaixado (y = -2.35)
    this._waterRings = [];
    if (byId.water && byId.water.coordinates) {
      this._waterRings = byId.water.coordinates.map(p => ({
        ring: p[0],
        bounds: EmelleGeo.polygonBounds(p[0])
      }));
      this.coastWaterMesh = this._buildPolygonMesh(byId.water.coordinates.map(p => p[0]), this._waterY, this.waterMat);
      this.coastWaterMesh.renderOrder = -8;
      this.scene.add(this.coastWaterMesh);
    }

    // 5. Estradas arteriais pavimentadas + Pontes Nórdicas 3D (exclui Road[1], convertida na ferrovia Räls System!)
    this.roadsMat = new THREE.MeshLambertMaterial({ color: 0xc8c3ba, map: this._roadTex });
    this._ralsGeo = EmelleGeo.buildRalsSystemGeometry(this.mapData);
    this._baseRoadLines = [];
    this._bridgeLamps = [];
    if (byId.roads && byId.roads.geometries) {
      this._baseRoadLines = byId.roads.geometries
        .filter((g, idx) => !(this._ralsGeo && idx === this._ralsGeo.roadIndex))
        .map(g => g.coordinates);
      this._arterialBridgesGroup = new THREE.Group();
      const rdGeo = this._buildElevatedRoadsAndBridges(
        this._baseRoadLines,
        11.5,
        0.48,
        this._arterialBridgesGroup,
        this._bridgeLamps
      );
      this.roadsMesh = new THREE.Mesh(rdGeo, this.roadsMat);
      this.roadsMesh.renderOrder = 5;
      this.scene.add(this.roadsMesh);
      this.scene.add(this._arterialBridgesGroup);
    }
  }

  _buildWallsAndTowers() {
    const byId = {};
    for (const f of this.mapData.features) byId[f.id] = f;
    if (!byId.walls || !byId.walls.geometries) return;

    const wallLines = [];
    const towerCoords = [];
    byId.walls.geometries.forEach((g, wi) => {
      const ring = g.coordinates[0];
      if (!ring || ring.length < 3) return;
      if (wi === 0) {
        // Antiga muralha externa da cidade foi convertida no anel ferroviário de bonde Ringlinjen (R1)!
        this._ringWallPts = ring;
        return;
      }
      // Mantém murado APENAS o Castelo / Palácio Real (wi === 1)!
      const closed = ring.concat([ring[0]]);
      wallLines.push({ pts: closed, height: 15, width: 9 });
      for (let i = 0; i < ring.length; i++) {
        const pt = ring[i];
        const prev = ring[(i - 1 + ring.length) % ring.length];
        if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 28) {
          towerCoords.push({ x: pt[0], z: pt[1], h: 21, r: 8.5 });
        }
      }
    });

    const wallMat = new THREE.MeshLambertMaterial({ color: 0x7c7469 });
    const towerRoofMat = new THREE.MeshLambertMaterial({ color: 0x3b494f });
    for (const wl of wallLines) {
      const wg = this._buildRibbonGeometry([wl.pts], wl.width, 0.4, wl.height);
      this.scene.add(new THREE.Mesh(wg, wallMat));
    }

    const cylGeo = new THREE.CylinderGeometry(1, 1.08, 1, 10);
    const coneGeo = new THREE.ConeGeometry(1.18, 1, 10);
    for (const tw of towerCoords) {
      const body = new THREE.Mesh(cylGeo, wallMat);
      body.scale.set(tw.r, tw.h, tw.r);
      body.position.set(tw.x, 0.4 + tw.h * 0.5, tw.z);
      this.scene.add(body);

      const cap = new THREE.Mesh(coneGeo, towerRoofMat);
      cap.scale.set(tw.r, tw.r * 0.95, tw.r);
      cap.position.set(tw.x, 0.4 + tw.h + tw.r * 0.47, tw.z);
      this.scene.add(cap);
    }
  }

  _isInCoastWater(x, z) {
    if (!this._waterRings) return false;
    for (let i = 0; i < this._waterRings.length; i++) {
      const w = this._waterRings[i];
      if (x >= w.bounds.minX && x <= w.bounds.maxX && z >= w.bounds.minY && z <= w.bounds.maxY) {
        if (EmelleGeo.pointInPolygon([x, z], w.ring)) return true;
      }
    }
    return false;
  }

  _isOverRiver(x, z, pad = 6) {
    const rivers = this.renderer2d.riverPaths || [];
    const halfW = (this._riverCarveWidth || 104) * 0.5 + pad;
    for (let i = 0; i < rivers.length; i++) {
      if (EmelleGeo.pointToPolylineDistance([x, z], rivers[i].points) < halfW) return true;
    }
    return false;
  }

  /**
   * Constrói toda a Orla Nórdica de Emelle (Kajpromenaden + Älvkajen),
   * os 69 píeres de madeira com estacas cravadas na água e ~60 embarcações nórdicas atracadas!
   */
  _buildWaterfrontAndPiers() {
    this._waterfrontGroup = new THREE.Group();
    this._mooredBoats = [];

    const byId = {};
    for (const f of this.mapData.features) byId[f.id] = f;

    const quayWallMat = new THREE.MeshLambertMaterial({ color: 0xbcb8ae, map: this._quayWallTex, side: THREE.DoubleSide });
    const quayDeckMat = new THREE.MeshLambertMaterial({ color: 0xd0cbc0, map: this._quayDeckTex });
    const pierMat = new THREE.MeshLambertMaterial({ color: 0xc29e78, map: this._pierTex });
    const pilingMat = new THREE.MeshLambertMaterial({ color: 0x5c4632 });
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.6, roughness: 0.4 });
    const benchWoodMat = new THREE.MeshLambertMaterial({ color: 0x7c5332 });

    const yQuay = 0.56;
    const yWallBot = -2.85;

    const wallPos = [], wallNorm = [], wallUv = [];
    const deckPos = [], deckNorm = [], deckUv = [];
    const roadPos = [], roadNorm = [], roadUv = [];

    const pushWallQuad = (ax, az, bx, bz, yTop, yBot, nx, nz) => {
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.2) return;
      const u1 = len / 14;
      wallPos.push(ax, yBot, az, ax, yTop, az, bx, yTop, bz, ax, yBot, az, bx, yTop, bz, bx, yBot, bz);
      wallUv.push(0, 0, 0, 1, u1, 1, 0, 0, u1, 1, u1, 0);
      for (let k = 0; k < 6; k++) wallNorm.push(nx, 0, nz);
    };

    const pushDeckQuad = (p1, p2, p3, p4, y, arrP, arrN, arrU, uvScale = 16, roadUvMode = false, v0 = 0, v1 = 1) => {
      const pushUpTri = (a, b, c, ua, va, ub, vb, uc, vc) => {
        const crossY = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (crossY <= 0) {
          arrP.push(a[0], y, a[1], b[0], y, b[1], c[0], y, c[1]);
          arrU.push(ua, va, ub, vb, uc, vc);
        } else {
          arrP.push(a[0], y, a[1], c[0], y, c[1], b[0], y, b[1]);
          arrU.push(ua, va, uc, vc, ub, vb);
        }
        arrN.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      };
      if (roadUvMode) {
        pushUpTri(p1, p3, p2, 0, v0, 1, v1, 1, v0);
        pushUpTri(p1, p4, p3, 0, v0, 0, v1, 1, v1);
      } else {
        pushUpTri(p1, p3, p2, p1[0] / uvScale, p1[1] / uvScale, p3[0] / uvScale, p3[1] / uvScale, p2[0] / uvScale, p2[1] / uvScale);
        pushUpTri(p1, p4, p3, p1[0] / uvScale, p1[1] / uvScale, p4[0] / uvScale, p4[1] / uvScale, p3[0] / uvScale, p3[1] / uvScale);
      }
    };

    // ---- 1. PAREDÃO DE GRANITO AO LONGO DE TODA A COSTA NATURAL (Earth[0]) ----
    if (this._earthRing && this._earthRing.length >= 3) {
      const er = this._earthRing;
      for (let i = 0; i < er.length; i++) {
        const a = er[i], b = er[(i + 1) % er.length];
        const mx = (a[0] + b[0]) * 0.5, mz = (a[1] + b[1]) * 0.5;
        // Apenas bordas que tocam a baía (distância razoável da cidade) e não bloqueiam a foz do Rio Emelle!
        if (Math.abs(mx) > 4500 || Math.abs(mz) > 4500) continue;
        if (this._isOverRiver(mx, mz, -2)) continue;
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const len = Math.hypot(dx, dz) || 1;
        pushWallQuad(a[0], a[1], b[0], b[1], 0.12, yWallBot, dz / len, -dx / len);
      }
    }

    const wfTrees = [];
    const wfLamps = [];
    const wfBenches = [];
    const wfBollards = [];

    // ---- 2. CAIS ALARGADO NAS DUAS MARGENS DO RIO EMELLE (ÄLVKAJEN) ----
    // Reutiliza EXATAMENTE os mesmos vértices mitered de this._riverGeom (zero frestas e zero triângulos nos nós!)
    if (this._riverGeom && this._riverGeom.pts.length >= 2) {
      const { pts: rv, leftIn, leftOut, rightIn, rightOut } = this._riverGeom;
      const nRv = rv.length;

      for (let i = 0; i < nRv - 1; i++) {
        const midX = (rv[i][0] + rv[i + 1][0]) * 0.5;
        const midZ = (rv[i][1] + rv[i + 1][1]) * 0.5;
        // Encerra o cais do rio ao desembocar na baía aberta
        if (this._isInCoastWater(midX, midZ) && midZ > 760) continue;

        for (const side of ['L', 'R']) {
          const inA = side === 'L' ? leftIn[i] : rightIn[i];
          const inB = side === 'L' ? leftIn[i + 1] : rightIn[i + 1];
          const outA = side === 'L' ? leftOut[i] : rightOut[i];
          const outB = side === 'L' ? leftOut[i + 1] : rightOut[i + 1];

          const dx = inB[0] - inA[0], dz = inB[1] - inA[1];
          const len = Math.hypot(dx, dz) || 1;
          const faceNx = side === 'L' ? (dz / len) : (-dz / len);
          const faceNz = side === 'L' ? (-dx / len) : (dx / len);

          // Calçadão superior de granito do rio + paredão vertical descendo até a água!
          if (side === 'L') {
            pushDeckQuad(outA, inA, inB, outB, 0.54, deckPos, deckNorm, deckUv, 16);
          } else {
            pushDeckQuad(inA, outA, outB, inB, 0.54, deckPos, deckNorm, deckUv, 16);
          }
          pushWallQuad(inA[0], inA[1], inB[0], inB[1], 0.54, yWallBot, faceNx, faceNz);

          // Mobiliário urbano (postes, bancos e árvores ribeirinhas) dentro do perímetro urbano
          // Pula mobiliário diretamente sob as cabeceiras das pontes arteriais!
          if (Math.abs(midX) < 1500 && midZ > -1800 && midZ < 900) {
            const nearArterialRoad = (x, z) => {
              if (!this._baseRoadLines) return false;
              for (let ri = 0; ri < this._baseRoadLines.length; ri++) {
                if (EmelleGeo.pointToPolylineDistance([x, z], this._baseRoadLines[ri]) < 12.5) return true;
              }
              return false;
            };
            const ang = Math.atan2(dz, dx);
            const steps = Math.max(1, Math.floor(len / 28));
            for (let s = 0; s < steps; s++) {
              const t = (s + 0.5) / steps;
              const bx = inA[0] + (inB[0] - inA[0]) * t;
              const bz = inA[1] + (inB[1] - inA[1]) * t;
              const px = bx - faceNx * 2.2, pz = bz - faceNz * 2.2;
              if (nearArterialRoad(px, pz)) continue;
              wfBollards.push({ x: bx - faceNx * 0.8, z: bz - faceNz * 0.8 });
              if ((i + s) % 2 === 0) wfLamps.push({ x: px, z: pz });
              else wfBenches.push({ x: px - faceNx * 1.4, z: pz - faceNz * 1.4, ang });
              const tx = bx - faceNx * 5.8, tz = bz - faceNz * 5.8;
              if ((i + s) % 2 === 0 && !this._isInCoastWater(tx, tz) && !nearArterialRoad(tx, tz)) {
                wfTrees.push({ x: tx, z: tz, scale: 0.82 + ((i * 7 + s) % 5) * 0.08 });
              }
            }
          }
        }
      }
    }

    // ---- 3. ORLA PORTUÁRIA ALARGADA (KAJPROMENADEN — v6..P_west e P_east..v21) ----
    // Segue continuamente até as DUAS entradas da ponte em meia-lua da Ringlinjen sobre a foz do rio,
    // acomodando trilhos no nível do solo + pista de carros + calçadão arborizado!
    this._harborQuaySegments = [];
    this._ringWaterfrontGeo = EmelleGeo.buildRingWaterfrontGeometry(this._ringWallPts);
    if (this._ringWaterfrontGeo) {
      const harborPointArcs = this._ringWaterfrontGeo.harborPointArcs;
      const innerOff = -7.5;  // liga suavemente ao tecido urbano da cidade
      const roadIn = 6.6;     // faixa de carros entre +6.6u e +14.0u (100% livre das plataformas de bonde em +3.65..+5.65!)
      const roadOut = 14.0;
      const outerOff = 22.0;  // borda do cais sobre a baía (calçadão arborizado de pedestres +14.0u .. +22.0u!)

      for (const arcPts of harborPointArcs) {
        const m = arcPts.length;
        if (m < 2) continue;
        // Calcula normais com bissectriz (miter) para emendas limpas ao longo de toda a orla!
        const segNorms = [];
        for (let k = 0; k < m - 1; k++) {
          const a = arcPts[k], b = arcPts[k + 1];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const len = Math.hypot(dx, dz) || 1;
          segNorms.push([-dz / len, dx / len]); // +n aponta para o Sul / baía!
          this._harborQuaySegments.push([a, b, -dz / len, dx / len]);
        }

        const pInArr = EmelleGeo.offsetPolylineMiter(arcPts, innerOff);
        const pOutArr = EmelleGeo.offsetPolylineMiter(arcPts, outerOff);
        const rInArr = EmelleGeo.offsetPolylineMiter(arcPts, roadIn);
        const rOutArr = EmelleGeo.offsetPolylineMiter(arcPts, roadOut);

        let accRoadS = 0;
        for (let k = 0; k < m - 1; k++) {
          const pInA = pInArr[k], pInB = pInArr[k + 1];
          const pOutA = pOutArr[k], pOutB = pOutArr[k + 1];
          const rInA = rInArr[k], rInB = rInArr[k + 1];
          const rOutA = rOutArr[k], rOutB = rOutArr[k + 1];

          const sn = segNorms[k];
          const segLen = Math.hypot(pOutB[0] - pOutA[0], pOutB[1] - pOutA[1]);

          // Grande laje de granito da orla (y = 0.56) + paredão vertical até o fundo da baía!
          pushDeckQuad(pOutA, pInA, pInB, pOutB, yQuay, deckPos, deckNorm, deckUv, 14);
          pushWallQuad(pOutA[0], pOutA[1], pOutB[0], pOutB[1], yQuay, yWallBot, sn[0], sn[1]);
          // Fechamento lateral nas extremidades do arco (junto às duas entradas da ponte em meia-lua!)
          if (k === 0) pushWallQuad(pInA[0], pInA[1], pOutA[0], pOutA[1], yQuay, yWallBot, -sn[1], sn[0]);
          if (k === m - 2) pushWallQuad(pOutB[0], pOutB[1], pInB[0], pInB[1], yQuay, yWallBot, sn[1], -sn[0]);

          // Faixa pavimentada para carros com meio-fio ao longo do calçadão!
          pushDeckQuad(rOutA, rInA, rInB, rOutB, yQuay + 0.03, roadPos, roadNorm, roadUv, 16, true, accRoadS / 18, (accRoadS + segLen) / 18);
          accRoadS += segLen;

          // Calçadão arborizado à beira-mar (+14.5u .. +19.5u): árvores, bancos, postes e cabeços de amarração!
          const a = arcPts[k], b = arcPts[k + 1];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const baseLen = Math.hypot(dx, dz) || 1;
          const ang = Math.atan2(dz, dx);
          const countSteps = Math.max(1, Math.floor(baseLen / 22));
          for (let s = 0; s < countSteps; s++) {
            const t = (s + 0.5) / countSteps;
            const cx = a[0] + dx * t, cz = a[1] + dz * t;
            // Cabeços de ferro junto à borda do cais
            wfBollards.push({ x: cx + sn[0] * (outerOff - 0.9), z: cz + sn[1] * (outerOff - 0.9) });
            // Postes escandinavos iluminando o calçadão
            if (s % 2 === 0) {
              wfLamps.push({ x: cx + sn[0] * (outerOff - 2.3), z: cz + sn[1] * (outerOff - 2.3) });
            } else {
              // Bancos voltados para a vista da baía!
              wfBenches.push({ x: cx + sn[0] * (outerOff - 3.2), z: cz + sn[1] * (outerOff - 3.2), ang });
            }
            // Alamedas de tílias nórdicas ao longo do calçadão (entre a pista de carros e os bancos!)
            wfTrees.push({
              x: cx + sn[0] * (roadOut + 3.2),
              z: cz + sn[1] * (roadOut + 3.2),
              scale: 0.85 + ((k * 11 + s * 3) % 5) * 0.09
            });
          }
        }
      }
    }

    // Monta malhas mescladas dos paredões de cais, calçadões e pista litorânea (apenas 3 draw calls!)
    if (wallPos.length > 0) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
      wg.setAttribute('normal', new THREE.Float32BufferAttribute(wallNorm, 3));
      wg.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
      this._quayWallMesh = new THREE.Mesh(wg, quayWallMat);
      this._quayWallMesh.renderOrder = 4;
      this._waterfrontGroup.add(this._quayWallMesh);
    }
    if (deckPos.length > 0) {
      const dg = new THREE.BufferGeometry();
      dg.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
      dg.setAttribute('normal', new THREE.Float32BufferAttribute(deckNorm, 3));
      dg.setAttribute('uv', new THREE.Float32BufferAttribute(deckUv, 2));
      this._quayDeckMat = quayDeckMat;
      const dMesh = new THREE.Mesh(dg, quayDeckMat);
      dMesh.renderOrder = 4;
      this._waterfrontGroup.add(dMesh);
    }
    if (roadPos.length > 0) {
      const rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
      rg.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
      rg.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
      const rMesh = new THREE.Mesh(rg, this.roadsMat);
      rMesh.renderOrder = 4;
      this._waterfrontGroup.add(rMesh);
    }

    // Guarda árvores/postes da orla para fundir nos InstancedMeshes em _buildUrbanLifeAndNature!
    this._wfTrees = wfTrees;
    this._wfLamps = wfLamps;

    // InstancedMesh de bancos de madeira + cabeços de amarração da orla (2 draw calls!)
    if (wfBenches.length > 0) {
      const bGeo = new THREE.BoxGeometry(3.2, 0.85, 1.1);
      const bInst = new THREE.InstancedMesh(bGeo, benchWoodMat, wfBenches.length);
      const dum = new THREE.Object3D();
      for (let i = 0; i < wfBenches.length; i++) {
        dum.position.set(wfBenches[i].x, yQuay + 0.45, wfBenches[i].z);
        dum.rotation.set(0, -wfBenches[i].ang, 0);
        dum.scale.set(1, 1, 1);
        dum.updateMatrix();
        bInst.setMatrixAt(i, dum.matrix);
      }
      bInst.instanceMatrix.needsUpdate = true;
      this._waterfrontGroup.add(bInst);
    }
    if (wfBollards.length > 0) {
      const bolGeo = new THREE.CylinderGeometry(0.28, 0.36, 0.85, 6);
      const bolInst = new THREE.InstancedMesh(bolGeo, bollardMat, wfBollards.length);
      const dum = new THREE.Object3D();
      for (let i = 0; i < wfBollards.length; i++) {
        dum.position.set(wfBollards[i].x, yQuay + 0.42, wfBollards[i].z);
        dum.rotation.set(0, 0, 0);
        dum.scale.set(1, 1, 1);
        dum.updateMatrix();
        bolInst.setMatrixAt(i, dum.matrix);
      }
      bolInst.instanceMatrix.needsUpdate = true;
      this._waterfrontGroup.add(bolInst);
    }

    // ---- 4. 69 PÍERES DE MADEIRA DETALHADOS COM ESTACAS, ESCADAS E ~62 EMBARCAÇÕES ATRACADAS! ----
    if (byId.planks && byId.planks.geometries) {
      const pGeos = byId.planks.geometries;
      const pilingsPos = [];
      const boatConfigs = [];
      const yPier = -1.08; // píer de madeira ~1,27u acima da água (-2,35), abaixo do cais de granito (+0,56)!

      let bSeed = 5151;
      const bRand = () => { bSeed = (bSeed * 1664525 + 1013904223) >>> 0; return bSeed / 4294967296; };

      for (let i = 0; i < pGeos.length; i++) {
        const pts = pGeos[i].coordinates;
        if (!pts || pts.length < 2) continue;
        let a = pts[0], b = pts[pts.length - 1];
        let dx = b[0] - a[0], dz = b[1] - a[1];
        let len = Math.hypot(dx, dz);
        if (len < 2) continue;
        const ux = dx / len, uz = dz / len;
        const pnx = -uz, pnz = ux;

        // Se o píer parte da orla portuária alargada, projeta-o limpo para fora do novo paredão de granito!
        let nearHarbor = false;
        for (let hi = 0; hi < this._harborQuaySegments.length; hi++) {
          const hs = this._harborQuaySegments[hi];
          if (EmelleGeo.pointToSegmentDistance(a, hs[0], hs[1]) < 16) {
            nearHarbor = true;
            break;
          }
        }
        const startPt = nearHarbor ? [a[0] + ux * 20.0, a[1] + uz * 20.0] : a;
        const pierLen = nearHarbor ? 34 : len;
        const endPt = [startPt[0] + ux * pierLen, startPt[1] + uz * pierLen];
        const midX = (startPt[0] + endPt[0]) * 0.5;
        const midZ = (startPt[1] + endPt[1]) * 0.5;
        const ang = -Math.atan2(uz, ux);
        const pierW = 4.6;

        // Prancha / deck de madeira do píer com textura de tábuas
        const deck = new THREE.Mesh(new THREE.BoxGeometry(pierLen, 0.42, pierW), pierMat);
        deck.position.set(midX, yPier, midZ);
        deck.rotation.y = ang;
        this._waterfrontGroup.add(deck);

        // Escada / passarela de acesso descendo do cais de granito (+0.56) até o píer (-1.08)!
        const rampLen = 4.6;
        const ramp = new THREE.Mesh(new THREE.BoxGeometry(rampLen, 0.28, pierW * 0.72), pierMat);
        ramp.position.set(startPt[0] + ux * 1.4, (yQuay + yPier) * 0.5, startPt[1] + uz * 1.4);
        ramp.rotation.order = 'YXZ';
        ramp.rotation.y = ang;
        ramp.rotation.z = -Math.atan2(yQuay - yPier, rampLen);
        this._waterfrontGroup.add(ramp);

        // Estacas verticais de madeira cravadas no fundo da água + cabeços de amarração ao longo das laterais!
        const pairs = Math.max(3, Math.floor(pierLen / 6.5));
        for (let k = 0; k <= pairs; k++) {
          const t = k / pairs;
          const px = startPt[0] + ux * (pierLen * t);
          const pz = startPt[1] + uz * (pierLen * t);
          for (const side of [-1, 1]) {
            pilingsPos.push({
              x: px + pnx * (pierW * 0.52) * side,
              z: pz + pnz * (pierW * 0.52) * side
            });
          }
        }

        // Pequenas embarcações nórdicas atracadas ao lado do píer (veleiros, barcos de pesca e lanchas!)
        if (bRand() < 0.78) {
          const boatsHere = bRand() < 0.28 ? 2 : 1;
          for (let bi = 0; bi < boatsHere; bi++) {
            const side = bi === 0 ? (bRand() < 0.5 ? 1 : -1) : -1;
            const along = pierLen * (bi === 0 ? (0.38 + bRand() * 0.42) : (0.35 + bRand() * 0.40));
            const bx = startPt[0] + ux * along + pnx * (pierW * 0.5 + 2.4) * side;
            const bz = startPt[1] + uz * along + pnz * (pierW * 0.5 + 2.4) * side;
            const bType = bRand() < 0.46 ? 'sailboat' : (bRand() < 0.74 ? 'wooden' : 'cruiser');
            boatConfigs.push({
              x: bx,
              z: bz,
              ang: ang + (bRand() < 0.5 ? 0 : Math.PI) + (bRand() - 0.5) * 0.08,
              type: bType,
              colorIdx: Math.floor(bRand() * 4),
              phase: bRand() * Math.PI * 2
            });
          }
        }
      }

      // InstancedMesh de todas as estacas dos 69 píeres (1 draw call!)
      if (pilingsPos.length > 0) {
        const pilGeo = new THREE.CylinderGeometry(0.24, 0.28, 3.0, 6);
        const pilInst = new THREE.InstancedMesh(pilGeo, pilingMat, pilingsPos.length);
        const dum = new THREE.Object3D();
        for (let i = 0; i < pilingsPos.length; i++) {
          dum.position.set(pilingsPos[i].x, -2.0, pilingsPos[i].z);
          dum.rotation.set(0, 0, 0);
          dum.scale.set(1, 1, 1);
          dum.updateMatrix();
          pilInst.setMatrixAt(i, dum.matrix);
        }
        pilInst.instanceMatrix.needsUpdate = true;
        this._waterfrontGroup.add(pilInst);
      }

      // Constrói as ~62 embarcações nórdicas atracadas (veleiros com mastro, snipas de madeira e lanchas!)
      const hullMats = [
        new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 }), // Branco nórdico
        new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.38 }), // Azul marinho
        new THREE.MeshStandardMaterial({ color: 0x8f332c, roughness: 0.45 }), // Vermelho escandinavo
        new THREE.MeshStandardMaterial({ color: 0x7c5332, roughness: 0.55 })  // Madeira envernizada
      ];
      const teakMat = new THREE.MeshLambertMaterial({ color: 0xb68b5a });
      const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.38 });
      const mastMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.65, roughness: 0.25 });
      const sailMat = new THREE.MeshLambertMaterial({ color: 0xfefce8, side: THREE.DoubleSide });
      this._boatCabinGlowMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
        roughness: 0.2
      });

      for (const bc of boatConfigs) {
        const bg = new THREE.Group();
        const hMat = bc.type === 'wooden' ? hullMats[3] : hullMats[bc.colorIdx % 3];
        const bLen = bc.type === 'sailboat' ? 7.8 : (bc.type === 'cruiser' ? 7.2 : 6.2);
        const bBeam = bc.type === 'sailboat' ? 2.4 : 2.3;

        // Casco principal + proa afilada
        const hull = new THREE.Mesh(new THREE.BoxGeometry(bLen * 0.72, 1.0, bBeam), hMat);
        hull.position.set(-bLen * 0.08, 0.32, 0);
        bg.add(hull);

        const bow = new THREE.Mesh(new THREE.ConeGeometry(bBeam * 0.68, bLen * 0.38, 4), hMat);
        bow.rotation.z = -Math.PI / 2;
        bow.rotation.x = Math.PI / 4;
        bow.scale.set(1, 1, 0.68);
        bow.position.set(bLen * 0.42, 0.36, 0);
        bg.add(bow);

        const deckTop = new THREE.Mesh(new THREE.BoxGeometry(bLen * 0.66, 0.14, bBeam * 0.86), teakMat);
        deckTop.position.set(-bLen * 0.06, 0.85, 0);
        bg.add(deckTop);

        if (bc.type === 'sailboat') {
          // Cabine baixa + mastro de alumínio + retranca + vela enrolada!
          const cab = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.62, bBeam * 0.64), whiteMat);
          cab.position.set(-0.2, 1.18, 0);
          bg.add(cab);

          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 10.6, 5), mastMat);
          mast.position.set(0.4, 6.0, 0);
          bg.add(mast);

          const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.6, 5), mastMat);
          boom.rotation.z = Math.PI / 2;
          boom.position.set(-1.3, 2.35, 0);
          bg.add(boom);

          // Vela triangular branca semi-içada / enrolada no mastro
          const sail = new THREE.Mesh(new THREE.ConeGeometry(0.45, 7.6, 3), sailMat);
          sail.position.set(-0.15, 5.8, 0);
          bg.add(sail);
        } else if (bc.type === 'wooden') {
          // Barco de pesca / snipa nórdica com casario aconchegante
          const cab = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.35, bBeam * 0.72), hullMats[(bc.colorIdx + 1) % 3]);
          cab.position.set(0.3, 1.5, 0);
          bg.add(cab);
          const win = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.55, bBeam * 0.76), this._boatCabinGlowMat);
          win.position.set(0.35, 1.65, 0);
          bg.add(win);
        } else {
          // Lancha cabinada escandinava moderna (2026)
          const cab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.15, bBeam * 0.76), whiteMat);
          cab.position.set(0.2, 1.4, 0);
          bg.add(cab);
          const win = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.52, bBeam * 0.80), this._boatCabinGlowMat);
          win.position.set(0.35, 1.52, 0);
          bg.add(win);
        }

        const baseBoatY = this._waterY - 0.08;
        bg.position.set(bc.x, baseBoatY, bc.z);
        bg.rotation.y = bc.ang;
        this._waterfrontGroup.add(bg);
        this._mooredBoats.push({ mesh: bg, baseY: baseBoatY, phase: bc.phase });
      }
    }

    this.scene.add(this._waterfrontGroup);
  }

  _isConvexCW(pts) {
    const n = pts.length;
    if (n < 3) return false;
    for (let k = 0; k < n; k++) {
      const a = pts[k];
      const b = pts[(k + 1) % n];
      const c = pts[(k + 2) % n];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (cross < -0.05) return false;
    }
    return true;
  }

  _classifyFacadeBucket(archetype, bData) {
    const kind = bData?.kind || 'residence';
    if (archetype === 'modern' || archetype === 'station_modern') return 'modern';
    if (archetype === 'rural' || archetype === 'wood') return 'wood_rural';
    if (archetype === 'brick' || kind === 'industry' || kind === 'warehouse') return 'brick_ind';
    if (archetype === 'monumental' || archetype === 'religious') return 'classic';
    if (kind === 'shop' || kind === 'mixed' || kind === 'services' || kind === 'cultural' || kind === 'for_sale') {
      return 'commercial';
    }
    return 'classic';
  }

  /**
   * Constrói os 24.487 edifícios em lotes mesclados:
   * - 5 buckets de térreo + 5 buckets de andares superiores (10 draw calls leves!)
   * - 1 draw call de cornijas / roda-tetos 3D
   * - 1 draw call de telhados 3D inclinados / mansardas / platibandas
   * - Marcos 3D exclusivos (Estação de Emelle, bandeiras, campanários, silos rurais)
   */
  _buildBuildingsMerged(world) {
    const blds = this.renderer2d.buildings;
    const reg = (world && world.buildings) || {};
    const kindMap = Object.create(null);
    for (const k of (world.buildingKinds || [])) kindMap[k.id] = k;

    const STYLE_KEYS = ['commercial', 'classic', 'brick_ind', 'wood_rural', 'modern'];
    const buckets = {};
    for (const sk of STYLE_KEYS) {
      buckets[sk] = {
        gPos: [], gNorm: [], gUv: [], gCol: [],
        uPos: [], uNorm: [], uUv: [], uCol: []
      };
    }

    const cornicePos = [];
    const corniceNorm = [];
    const sidewalkPos = [];
    const sidewalkNorm = [];
    const sidewalkUv = [];
    const roofPos = [];
    const roofNorm = [];
    const roofColType = [];
    const roofColReal = [];

    this._landmarksGroup = new THREE.Group();
    this._notableCache = [];
    this._buildingHeights = Object.create(null);

    const mpu = (world && world.metersPerUnit) || 1.6;
    const floorHWorld = (3.2 / mpu) * 1.45; // ~2.90 unidades/andar (unidade 1:1 com SVG e Guia 3D!)

    const pushRoofTri = (ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, tRgb, rRgb) => {
      roofPos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      roofNorm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      for (let v = 0; v < 3; v++) {
        roofColType.push(tRgb[0], tRgb[1], tRgb[2]);
        roofColReal.push(rRgb[0], rRgb[1], rRgb[2]);
      }
    };

    const pushTriangulatedCap = (polyPts, yCap, tRgb, rRgb) => {
      const m = polyPts.length;
      if (m === 4) {
        const p0 = polyPts[0], p1 = polyPts[1], p2 = polyPts[2], p3 = polyPts[3];
        pushRoofTri(p0[0], yCap, p0[1], p2[0], yCap, p2[1], p1[0], yCap, p1[1], 0, 1, 0, tRgb, rRgb);
        pushRoofTri(p0[0], yCap, p0[1], p3[0], yCap, p3[1], p2[0], yCap, p2[1], 0, 1, 0, tRgb, rRgb);
      } else {
        const contour = [];
        for (let k = 0; k < m; k++) {
          const prev = contour[contour.length - 1];
          if (!prev || Math.hypot(polyPts[k][0] - prev.x, polyPts[k][1] - prev.y) > 0.1) {
            contour.push(new THREE.Vector2(polyPts[k][0], polyPts[k][1]));
          }
        }
        if (contour.length > 2 && contour[0].distanceTo(contour[contour.length - 1]) < 0.1) contour.pop();
        if (contour.length >= 3) {
          const tris = THREE.ShapeUtils.triangulateShape(contour, []);
          for (let t = 0; t < tris.length; t++) {
            const a = contour[tris[t][0]];
            const b = contour[tris[t][1]];
            const c = contour[tris[t][2]];
            const crossY = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
            if (crossY <= 0) {
              pushRoofTri(a.x, yCap, a.y, b.x, yCap, b.y, c.x, yCap, c.y, 0, 1, 0, tRgb, rRgb);
            } else {
              pushRoofTri(a.x, yCap, a.y, c.x, yCap, c.y, b.x, yCap, b.y, 0, 1, 0, tRgb, rRgb);
            }
          }
        }
      }
    };

    // Geometrias/materiais reutilizados para marcos exclusivos (bandeiras, campanários, silos)
    const poleGeo = new THREE.CylinderGeometry(0.18, 0.24, 9.5, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.45, roughness: 0.35 });
    const tolivFlagMat = new THREE.MeshLambertMaterial({ color: 0x1d4ed8, side: THREE.DoubleSide });
    const tolivCrossMat = new THREE.MeshLambertMaterial({ color: 0xeab308, side: THREE.DoubleSide });
    const dipFlagMat = new THREE.MeshLambertMaterial({ color: 0xb91c1c, side: THREE.DoubleSide });
    const dipCrossMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
    const spireMat = new THREE.MeshStandardMaterial({ color: 0x3b5d56, roughness: 0.55, metalness: 0.2 });
    const siloMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.42, metalness: 0.35 });

    for (let i = 0; i < blds.length; i++) {
      const geo = blds[i];
      const bData = reg[geo.id] || null;
      const rawRing = geo.ring;
      if (!rawRing || rawRing.length < 3) continue;

      // Remove vértices duplicados e normaliza sentido CW na tela (signedA > 0)
      const ringClean = [];
      for (let k = 0; k < rawRing.length; k++) {
        const p = rawRing[k];
        const prev = ringClean[ringClean.length - 1];
        if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.2) ringClean.push(p);
      }
      if (ringClean.length > 2 && Math.hypot(ringClean[0][0] - ringClean[ringClean.length - 1][0], ringClean[0][1] - ringClean[ringClean.length - 1][1]) < 0.2) {
        ringClean.pop();
      }
      const n = ringClean.length;
      if (n < 3) continue;

      let signedA = 0;
      for (let k = 0; k < n; k++) {
        const p1 = ringClean[k], p2 = ringClean[(k + 1) % n];
        signedA += p1[0] * p2[1] - p2[0] * p1[1];
      }
      const pts = signedA >= 0 ? ringClean : ringClean.slice().reverse();

      const floors = this.renderer2d._getBuildingFloors(geo.id, bData, geo);
      const h = Math.max(2.9, floors * floorHWorld);
      const y0 = 0.5;
      const y1 = y0 + h;
      const yGF = floors <= 1 ? y1 : Math.min(y1 - 1.2, y0 + floorHWorld * 1.15);

      // Identidade arquitetônica unificada (100% igual à Fachada SVG!)
      const km = bData && kindMap[bData.kind] ? kindMap[bData.kind] : null;
      const typeRgb = km ? this._hexToRgb01(km.color) : [0.76, 0.54, 0.40];

      if (geo._cachedDistrictId === undefined) {
        const dObj = EmelleGeo.findDistrictAt(geo.centroid, this.renderer2d.districts);
        geo._cachedDistrictId = dObj ? dObj.id : null;
      }
      const isRural = (!geo._cachedDistrictId) && geo.centroid[0] > 1050 && geo.centroid[1] < 450 && geo.centroid[1] > -2900;

      let archetype = 'plaster';
      let wRgb, realRgb;
      if (window.EmelleSvgFacade && typeof window.EmelleSvgFacade.getBuildingStyle === 'function') {
        const st = window.EmelleSvgFacade.getBuildingStyle(geo.index, bData, geo._cachedDistrictId, isRural, floors);
        archetype = st.archetype;
        wRgb = this._hexToRgb01(st.pal.wall);
        realRgb = this._hexToRgb01(st.pal.roof);
      } else {
        wRgb = [0.85, 0.78, 0.66];
        realRgb = [0.22, 0.25, 0.28];
      }

      const bktKey = this._classifyFacadeBucket(archetype, bData);
      const bkt = buckets[bktKey];
      const upperFloors = Math.max(0, floors - 1);
      const vUpper = Math.max(0.25, upperFloors / 4);

      // --- 1. PAREDES (TÉRREO + ANDARES SUPERIORES + CORNIJA/RODA-TETO 3D) ---
      for (let k = 0; k < n; k++) {
        const a = pts[k];
        const b = pts[(k + 1) % n];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const edgeLen = Math.hypot(dx, dz);
        if (edgeLen < 0.2) continue;

        const nx = dz / edgeLen;
        const nz = -dx / edgeLen;
        const uGF = Math.max(0.5, (edgeLen * mpu) / 9.5);
        const uUp = Math.max(0.25, (edgeLen * mpu) / 14);

        // Faixa do Térreo (v: 0..1)
        bkt.gPos.push(
          a[0], y0, a[1],   a[0], yGF, a[1],   b[0], yGF, b[1],
          a[0], y0, a[1],   b[0], yGF, b[1],   b[0], y0, b[1]
        );
        bkt.gUv.push(
          0, 0,   0, 1,   uGF, 1,
          0, 0,   uGF, 1, uGF, 0
        );
        for (let v = 0; v < 6; v++) {
          bkt.gNorm.push(nx, 0, nz);
          bkt.gCol.push(wRgb[0], wRgb[1], wRgb[2]);
        }

        // Faixa dos Andares Superiores (se floors >= 2)
        if (floors >= 2) {
          bkt.uPos.push(
            a[0], yGF, a[1],   a[0], y1, a[1],   b[0], y1, b[1],
            a[0], yGF, a[1],   b[0], y1, b[1],   b[0], yGF, b[1]
          );
          bkt.uUv.push(
            0, 0,   0, vUpper,   uUp, vUpper,
            0, 0,   uUp, vUpper, uUp, 0
          );
          for (let v = 0; v < 6; v++) {
            bkt.uNorm.push(nx, 0, nz);
            bkt.uCol.push(wRgb[0], wRgb[1], wRgb[2]);
          }
        }

        // Cornija / roda-teto 3D saliente no encontro parede-telhado!
        const cOff = 0.24;
        const cBot = y1 - 0.34;
        const cTop = y1 + 0.14;
        const ax = a[0] + nx * cOff, az = a[1] + nz * cOff;
        const bx = b[0] + nx * cOff, bz = b[1] + nz * cOff;
        cornicePos.push(
          ax, cBot, az,   ax, cTop, az,   bx, cTop, bz,
          ax, cBot, az,   bx, cTop, bz,   bx, cBot, bz
        );
        for (let v = 0; v < 6; v++) corniceNorm.push(nx, 0.2, nz);
      }

      // --- 1B. CALÇADA 3D SÓLIDA ELEVADA EM ESCALA REALISTA (~1,45m / 0.90u, MEIO-FIO BAIXO E EMENDAS MITER) ---
      {
        const swW = 0.90;
        const ySwTop = 0.68;
        const ySwBot = 0.44;
        // Pré-calcula normais de todas as arestas para bissectriz exata (miter) sem frestas nas quinas!
        const eNorms = new Array(n);
        for (let k = 0; k < n; k++) {
          const a = pts[k], b = pts[(k + 1) % n];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const len = Math.hypot(dx, dz) || 1;
          eNorms[k] = [dz / len, -dx / len];
        }
        const outPts = new Array(n);
        for (let k = 0; k < n; k++) {
          const nPrev = eNorms[(k - 1 + n) % n];
          const nNext = eNorms[k];
          let mx = nPrev[0] + nNext[0];
          let mz = nPrev[1] + nNext[1];
          const mLen = Math.hypot(mx, mz);
          if (mLen < 0.05) {
            mx = nNext[0];
            mz = nNext[1];
          } else {
            mx /= mLen;
            mz /= mLen;
          }
          const denom = Math.max(0.55, mx * nNext[0] + mz * nNext[1]);
          const dist = swW / denom;
          outPts[k] = [pts[k][0] + mx * dist, pts[k][1] + mz * dist];
        }

        const uvScaleSw = 9;
        for (let k = 0; k < n; k++) {
          const next = (k + 1) % n;
          const a = pts[k], b = pts[next];
          const ao = outPts[k], bo = outPts[next];
          const enx = eNorms[k][0], enz = eNorms[k][1];

          // Topo sólido da calçada (normal +Y, UVs em coordenadas de mundo => zero emenda entre vizinhos!)
          sidewalkPos.push(
            a[0], ySwTop, a[1],     bo[0], ySwTop, bo[1],   b[0], ySwTop, b[1],
            a[0], ySwTop, a[1],     ao[0], ySwTop, ao[1],   bo[0], ySwTop, bo[1]
          );
          sidewalkUv.push(
            a[0] / uvScaleSw, a[1] / uvScaleSw,   bo[0] / uvScaleSw, bo[1] / uvScaleSw,   b[0] / uvScaleSw, b[1] / uvScaleSw,
            a[0] / uvScaleSw, a[1] / uvScaleSw,   ao[0] / uvScaleSw, ao[1] / uvScaleSw,   bo[0] / uvScaleSw, bo[1] / uvScaleSw
          );
          for (let v = 0; v < 6; v++) sidewalkNorm.push(0, 1, 0);

          // Meio-fio vertical 3D real na borda externa da calçada (elevada sobre a rua!)
          const curbLen = Math.hypot(bo[0] - ao[0], bo[1] - ao[1]);
          if (curbLen > 0.15) {
            sidewalkPos.push(
              ao[0], ySwBot, ao[1],   ao[0], ySwTop, ao[1],   bo[0], ySwTop, bo[1],
              ao[0], ySwBot, ao[1],   bo[0], ySwTop, bo[1],   bo[0], ySwBot, bo[1]
            );
            sidewalkUv.push(
              0, 0,   0, 0.25,   curbLen / uvScaleSw, 0.25,
              0, 0,   curbLen / uvScaleSw, 0.25,   curbLen / uvScaleSw, 0
            );
            for (let v = 0; v < 6; v++) sidewalkNorm.push(enx, 0, enz);
          }
        }
      }

      // --- 2. TELHADO 3D (MANSARDA INCLINADA, ÍNGREME RELIGIOSO OU PLATIBANDA MODERNA) ---
      const isFlatModern = archetype === 'modern' || archetype === 'station_modern';
      const isConvex = n <= 4 || this._isConvexCW(pts);
      const spanDiag = Math.hypot(geo.bounds.maxX - geo.bounds.minX, geo.bounds.maxY - geo.bounds.minY);
      let roofH = 0;

      if (isFlatModern) {
        // Cobertura moderna plana com platibanda elevada sutil (+0.55)
        roofH = 0.55;
        const yPar = y1 + roofH;
        for (let k = 0; k < n; k++) {
          const a = pts[k], b = pts[(k + 1) % n];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const elen = Math.hypot(dx, dz) || 1;
          const nx = dz / elen, nz = -dx / elen;
          pushRoofTri(a[0], y1, a[1], a[0], yPar, a[1], b[0], yPar, b[1], nx, 0, nz, typeRgb, realRgb);
          pushRoofTri(a[0], y1, a[1], b[0], yPar, b[1], b[0], y1, b[1], nx, 0, nz, typeRgb, realRgb);
        }
        pushTriangulatedCap(pts, yPar, typeRgb, realRgb);
      } else if (isConvex) {
        // Telhado 3D inclinado / mansarda real!
        const inset = archetype === 'religious' ? 0.50 : 0.28;
        roofH = archetype === 'religious'
          ? Math.max(2.6, Math.min(5.8, spanDiag * 0.18))
          : Math.max(1.4, Math.min(3.4, spanDiag * 0.085));
        const yPeak = y1 + roofH;
        const cx = geo.centroid[0], cz = geo.centroid[1];
        const ridgePts = pts.map(p => [p[0] + (cx - p[0]) * inset, p[1] + (cz - p[1]) * inset]);

        for (let k = 0; k < n; k++) {
          const next = (k + 1) % n;
          const a = pts[k], b = pts[next];
          const ra = ridgePts[k], rb = ridgePts[next];
          // Calcula normal inclinada real da água do telhado
          const v1x = ra[0] - a[0], v1y = yPeak - y1, v1z = ra[1] - a[1];
          const v2x = rb[0] - a[0], v2y = yPeak - y1, v2z = rb[1] - a[1];
          let snx = v1y * v2z - v1z * v2y;
          let sny = v1z * v2x - v1x * v2z;
          let snz = v1x * v2y - v1y * v2x;
          const slen = Math.hypot(snx, sny, snz) || 1;
          snx /= slen; sny /= slen; snz /= slen;

          pushRoofTri(a[0], y1, a[1], ra[0], yPeak, ra[1], rb[0], yPeak, rb[1], snx, sny, snz, typeRgb, realRgb);
          pushRoofTri(a[0], y1, a[1], rb[0], yPeak, rb[1], b[0], y1, b[1], snx, sny, snz, typeRgb, realRgb);
        }
        pushTriangulatedCap(ridgePts, yPeak, typeRgb, realRgb);
      } else {
        // Polígonos côncavos (ex: Palácio Real em L, blocos com pátio): saia de mansarda elevada sem auto-interseção!
        roofH = 1.45;
        const yPeak = y1 + roofH;
        for (let k = 0; k < n; k++) {
          const a = pts[k], b = pts[(k + 1) % n];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const elen = Math.hypot(dx, dz) || 1;
          const nx = dz / elen, nz = -dx / elen;
          pushRoofTri(a[0], y1, a[1], a[0], yPeak, a[1], b[0], yPeak, b[1], nx * 0.8, 0.6, nz * 0.8, typeRgb, realRgb);
          pushRoofTri(a[0], y1, a[1], b[0], yPeak, b[1], b[0], y1, b[1], nx * 0.8, 0.6, nz * 0.8, typeRgb, realRgb);
        }
        pushTriangulatedCap(pts, yPeak, typeRgb, realRgb);
      }

      const totalTopY = y1 + roofH;
      this._buildingHeights[geo.id] = totalTopY;

      // --- 3. MARCOS 3D EXCLUSIVOS (ESTAÇÃO, BANDEIRAS MONUMENTAIS, CAMPANÁRIOS, SILOS RURAIS) ---
      if (bData && bData.notable) {
        const cleanNm = (bData.name || '').replace(/\s*\(.*?\)\s*/g, '').trim();
        this._notableCache.push({
          id: geo.id,
          name: cleanNm || `#${geo.number}`,
          kind: bData.kind,
          x: geo.centroid[0],
          z: geo.centroid[1],
          yTop: totalTopY,
          secret: Boolean(bData.secret)
        });

        if (archetype === 'station_modern') {
          // Grande abóbada de vidro de Moroff&Malbot na Estação de Emelle!
          const bw = Math.max(12, geo.bounds.maxX - geo.bounds.minX);
          const bh = Math.max(12, geo.bounds.maxY - geo.bounds.minY);
          const major = Math.max(bw, bh) * 0.72;
          const minor = Math.min(bw, bh) * 0.42;
          const vaultGeo = new THREE.CylinderGeometry(minor * 0.52, minor * 0.52, major, 14, 1, false, 0, Math.PI);
          const vaultMat = new THREE.MeshStandardMaterial({
            color: 0xbae6fd,
            roughness: 0.16,
            metalness: 0.25,
            transparent: true,
            opacity: 0.78
          });
          const vault = new THREE.Mesh(vaultGeo, vaultMat);
          vault.rotation.z = Math.PI / 2;
          if (bh > bw) vault.rotation.y = Math.PI / 2;
          vault.position.set(geo.centroid[0], totalTopY + 0.3, geo.centroid[1]);
          this._landmarksGroup.add(vault);
        } else if (archetype === 'monumental') {
          // Mastro 3D com bandeira de Toliv (ou diplomática nas embaixadas/consulados!)
          const isDip = /Embassy|Consulate|Embaixada|Consulado/i.test(bData.name || '');
          const px = geo.centroid[0], pz = geo.centroid[1];
          const pole = new THREE.Mesh(poleGeo, poleMat);
          pole.position.set(px, totalTopY + 4.75, pz);
          this._landmarksGroup.add(pole);

          const flag = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 3.2), isDip ? dipFlagMat : tolivFlagMat);
          flag.position.set(px + 2.8, totalTopY + 7.8, pz);
          this._landmarksGroup.add(flag);

          const crossH = new THREE.Mesh(new THREE.PlaneGeometry(5.65, 0.65), isDip ? dipCrossMat : tolivCrossMat);
          crossH.position.set(px + 2.8, totalTopY + 7.8, pz + 0.05);
          this._landmarksGroup.add(crossH);
          const crossV = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 3.25), isDip ? dipCrossMat : tolivCrossMat);
          crossV.position.set(px + 1.8, totalTopY + 7.8, pz + 0.05);
          this._landmarksGroup.add(crossV);
        }
      } else if (bData && bData.kind === 'religious') {
        // Campanário + pináculo nórdico nos templos e igrejas!
        const px = geo.centroid[0], pz = geo.centroid[1];
        const towerBase = new THREE.Mesh(
          new THREE.BoxGeometry(4.2, 6.2, 4.2),
          new THREE.MeshLambertMaterial({ color: new THREE.Color(wRgb[0], wRgb[1], wRgb[2]) })
        );
        towerBase.position.set(px, totalTopY + 2.6, pz);
        this._landmarksGroup.add(towerBase);

        const spire = new THREE.Mesh(new THREE.ConeGeometry(3.1, 10.5, 4), spireMat);
        spire.rotation.y = Math.PI / 4;
        spire.position.set(px, totalTopY + 10.9, pz);
        this._landmarksGroup.add(spire);
      } else if (isRural && bData && !bData.industrialStyle && (bData.kind === 'industry' || bData.kind === 'warehouse')) {
        // Silo metálico rural em Östra Landsbygden
        const sx = geo.bounds.maxX + 3.2, sz = geo.centroid[1];
        const silo = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 12.5, 10), siloMat);
        silo.position.set(sx, 6.6, sz);
        this._landmarksGroup.add(silo);
        const cap = new THREE.Mesh(new THREE.ConeGeometry(3.0, 2.8, 10), siloMat);
        cap.position.set(sx, 14.2, sz);
        this._landmarksGroup.add(cap);
      }
    }

    // Cria os 10 draw calls de paredes (5 estilos x Térreo + Andares Superiores)
    for (const sk of STYLE_KEYS) {
      const bkt = buckets[sk];
      const tex = this._styleTextures[sk];

      if (bkt.gPos.length > 0) {
        const gGeo = new THREE.BufferGeometry();
        gGeo.setAttribute('position', new THREE.Float32BufferAttribute(bkt.gPos, 3));
        gGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bkt.gNorm, 3));
        gGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bkt.gUv, 2));
        gGeo.setAttribute('color', new THREE.Float32BufferAttribute(bkt.gCol, 3));
        const gMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          map: tex.gDay,
          emissive: new THREE.Color(0x000000),
          emissiveMap: tex.gNgt,
          emissiveIntensity: 0,
          roughness: 0.82,
          metalness: 0.05
        });
        const gMesh = new THREE.Mesh(gGeo, gMat);
        this.scene.add(gMesh);
        this._wallMeshes.push(gMesh);
        this._wallMats.push(gMat);
      }

      if (bkt.uPos.length > 0) {
        const uGeo = new THREE.BufferGeometry();
        uGeo.setAttribute('position', new THREE.Float32BufferAttribute(bkt.uPos, 3));
        uGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bkt.uNorm, 3));
        uGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bkt.uUv, 2));
        uGeo.setAttribute('color', new THREE.Float32BufferAttribute(bkt.uCol, 3));
        const uMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          map: tex.uDay,
          emissive: new THREE.Color(0x000000),
          emissiveMap: tex.uNgt,
          emissiveIntensity: 0,
          roughness: 0.85,
          metalness: 0.04
        });
        const uMesh = new THREE.Mesh(uGeo, uMat);
        this.scene.add(uMesh);
        this._wallMeshes.push(uMesh);
        this._wallMats.push(uMat);
      }
    }

    // 1 Draw Call: Cornijas / Roda-tetos 3D de todos os 24.487 prédios
    const cGeo = new THREE.BufferGeometry();
    cGeo.setAttribute('position', new THREE.Float32BufferAttribute(cornicePos, 3));
    cGeo.setAttribute('normal', new THREE.Float32BufferAttribute(corniceNorm, 3));
    this._corniceMat = new THREE.MeshLambertMaterial({ color: 0xece6d8 });
    this._corniceMesh = new THREE.Mesh(cGeo, this._corniceMat);
    this.scene.add(this._corniceMesh);

    // 1 Draw Call: Calçadas 3D sólidas elevadas de granito nórdico com meio-fio vertical (zero frestas!)
    const swGeo = new THREE.BufferGeometry();
    swGeo.setAttribute('position', new THREE.Float32BufferAttribute(sidewalkPos, 3));
    swGeo.setAttribute('normal', new THREE.Float32BufferAttribute(sidewalkNorm, 3));
    swGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sidewalkUv, 2));
    this._sidewalkMat = new THREE.MeshLambertMaterial({ color: 0xddd7cc, map: this._sidewalkTex });
    this._sidewalkMesh = new THREE.Mesh(swGeo, this._sidewalkMat);
    this.scene.add(this._sidewalkMesh);

    // 1 Draw Call: Telhados 3D inclinados / mansardas / platibandas (troca instantânea Tipos <-> Nórdicos!)
    const roofsGeo = new THREE.BufferGeometry();
    roofsGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
    roofsGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofNorm, 3));
    this._roofAttrType = new THREE.Float32BufferAttribute(roofColType, 3);
    this._roofAttrReal = new THREE.Float32BufferAttribute(roofColReal, 3);
    roofsGeo.setAttribute('color', this.roofMode === 'realistic' ? this._roofAttrReal : this._roofAttrType);

    this.roofsMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.08
    });
    this.buildingsRoofsMesh = new THREE.Mesh(roofsGeo, this.roofsMat);
    this.scene.add(this.buildingsRoofsMesh);

    this.scene.add(this._landmarksGroup);
  }

  _buildBridgesAndTransit(world) {
    // Pontes arteriais 3D agora são geradas automaticamente sobre o traçado exato das estradas em _buildTerrainAndWater(),
    // e qualquer rua/ponte customizada traçada pelo gestor cruzando o rio ganha ponte 3D em _buildUrbanLifeAndNature().
    this._bridgesGroup = new THREE.Group();
    this.scene.add(this._bridgesGroup);

    this._transitGroup = new THREE.Group();
    for (const line of (world.transitLines || [])) {
      // Ringlinjen (tr_ring1), Räls System (tr_rals1) e Hamnbanan (tr_hamnbanan) possuem trilhos 3D reais completos próprios!
      if (line.id === 'tr_ring1' || line.id === 'tr_rals1' || line.id === 'tr_hamnbanan' || line.visible === false || !line.points || line.points.length < 2) continue;
      const col = new THREE.Color(line.color || '#e11d48');
      const isFerry = line.mode === 'ferry';
      const lGeo = this._buildRibbonGeometry([line.points], isFerry ? 4.2 : 5.2, isFerry ? (this._waterY + 0.14) : 0.72, isFerry ? 0.12 : 0.25);
      const lMat = new THREE.MeshBasicMaterial({ color: col, transparent: isFerry, opacity: isFerry ? 0.72 : 1 });
      this._transitGroup.add(new THREE.Mesh(lGeo, lMat));

      if (line.stops) {
        const pinMat = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.35 });
        const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        for (const s of line.stops) {
          if (isFerry) {
            // Terminal flutuante discreto de balsa na altura da água (nunca atravessa pontes!)
            const pontoon = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.75, 4.2), whiteMat);
            pontoon.position.set(s.x, this._waterY + 0.32, s.y);
            this._transitGroup.add(pontoon);
            const roof = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.25, 3.2), pinMat);
            roof.position.set(s.x, this._waterY + 2.4, s.y);
            this._transitGroup.add(roof);
          } else {
            const p = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 5.2, 10), pinMat);
            p.position.set(s.x, 3.1, s.y);
            this._transitGroup.add(p);
            const sp = new THREE.Mesh(new THREE.SphereGeometry(2.0, 10, 8), whiteMat);
            sp.position.set(s.x, 6.2, s.y);
            this._transitGroup.add(sp);
          }
        }
      }
    }
    this.scene.add(this._transitGroup);
  }

  _isOverRiverOrCoast(x, z) {
    if (this._waterRings) {
      for (let i = 0; i < this._waterRings.length; i++) {
        const w = this._waterRings[i];
        if (x >= w.bounds.minX - 4 && x <= w.bounds.maxX + 4 && z >= w.bounds.minY - 4 && z <= w.bounds.maxY + 4) {
          if (EmelleGeo.pointInPolygon([x, z], w.ring)) return true;
        }
      }
    }
    const rivers = this.renderer2d.riverPaths || [];
    for (let i = 0; i < rivers.length; i++) {
      const rv = rivers[i];
      if (EmelleGeo.pointToPolylineDistance([x, z], rv.points) < (rv.width || 126) * 0.56 + 6) {
        return true;
      }
    }
    return false;
  }

  /**
   * Constrói o Anel Ferroviário de Bonde Circular (R1 · Ringlinjen) sobre o traçado da antiga muralha externa:
   * - Via dupla (4 trilhos de aço + leito com dormentes e brita)
   * - Pontes ferroviárias 3D automáticas com pilares e guarda-corpos sobre o Rio Emelle e orla da baía
   * - 28 Estações nórdicas com plataformas, cobertura de vidro, iluminação noturna e totem R1 (1 a cada 2 torres)
   * - 12 Bondes articulados de 3 carros (6 sentido horário + 6 anti-horário) rodando em velocidade real!
   */
  _buildRingTramway(world) {
    if (!this._ringWallPts || this._ringWallPts.length < 4) return;
    this._ringGroup = new THREE.Group();
    this._ringTrams = [];

    const ring = this._ringWallPts;
    const rn = ring.length;
    const wfGeo = this._ringWaterfrontGeo || EmelleGeo.buildRingWaterfrontGeometry(ring);
    this._ringCurvePts = wfGeo ? wfGeo.smoothedRing : ring;
    const rawSamples = [];
    const stopArcS = [];
    let cumS = 0;

    const appendSegmentSamples = (a, b, stepDist, overWaterMode) => {
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.2) return;
      const steps = Math.max(2, Math.ceil(segLen / stepDist));
      for (let st = 0; st < steps; st++) {
        const t = st / steps;
        const px = a[0] + dx * t;
        const pz = a[1] + dz * t;
        let isOver = false;
        if (overWaterMode === 'force_on') isOver = true;
        else if (overWaterMode === 'force_off') isOver = false;
        else isOver = this._isOverRiver(px, pz, 6);
        rawSamples.push({
          s: cumS + segLen * t,
          x: px,
          z: pz,
          tx: dx / segLen,
          tz: dz / segLen,
          nx: -dz / segLen,
          nz: dx / segLen,
          overWater: isOver
        });
      }
      cumS += segLen;
    };

    // 1. Subdivide os segmentos do anel mantendo todas as 28 estações nos vértices pares originais
    // e substituindo a curva em L de v8->v9->v10 pela ponte ferroviária em meia-lua (P_west -> P_east)!
    for (let i = 0; i < rn; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % rn];
      if (i % 2 === 0) stopArcS.push({ s: cumS, vIdx: i, x: a[0], z: a[1] });

      if (wfGeo && i === 8) {
        // Trecho oeste da orla: segue plano no calçadão Kajpromenaden de v[8] até a entrada oeste da ponte (P_west)
        appendSegmentSamples(a, wfGeo.pWest, 10, 'force_off');
      } else if (wfGeo && i === 9) {
        // Ponte ferroviária curva em meia-lua (P_west -> P_east) sobre a foz sul do rio + trecho até v[10]
        const cp = wfGeo.crescentPts;
        const cSegs = cp.length - 1;
        for (let ci = 0; ci < cSegs; ci++) {
          const midT = (ci + 0.5) / cSegs;
          const over = (midT > 0.08 && midT < 0.92) ? 'force_on' : 'force_off';
          appendSegmentSamples(cp[ci], cp[ci + 1], 5, over);
        }
        appendSegmentSamples(wfGeo.pEast, b, 8, 'force_off');
      } else {
        appendSegmentSamples(a, b, 10, 'auto');
      }
    }

    const totalLen = cumS;
    const N = rawSamples.length;
    if (N < 10) return;

    // 2. Trilhos no NÍVEL DA RUA em toda a orla do cais (y=0.62) — ponte baixa suave (y=1.75) APENAS sobre o Rio Emelle!
    const bridgeMask = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (rawSamples[i].overWater) {
        for (let k = -1; k <= 1; k++) bridgeMask[(i + k + N) % N] = 1.0;
      }
    }
    let elev = new Float32Array(N);
    for (let i = 0; i < N; i++) elev[i] = bridgeMask[i];
    for (let pass = 0; pass < 3; pass++) {
      const nextE = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        let sum = 0;
        for (let k = -2; k <= 2; k++) sum += elev[(i + k + N) % N];
        nextE[i] = Math.max(bridgeMask[i], sum / 5);
      }
      elev = nextE;
    }

    const baseY = 0.62;
    const bridgeY = 1.75; // Arco elegante e baixo (~4,1u / 6,5m livres sobre a água em -2,35!)
    for (let i = 0; i < N; i++) {
      rawSamples[i].y = baseY + (bridgeY - baseY) * elev[i];
      rawSamples[i].isBridge = elev[i] > 0.25;
    }

    // Recalcula tangentes suaves nas quinas entre amostras vizinhas
    for (let i = 0; i < N; i++) {
      const pPrev = rawSamples[(i - 1 + N) % N];
      const pNext = rawSamples[(i + 1) % N];
      const dx = pNext.x - pPrev.x, dz = pNext.z - pPrev.z;
      const len = Math.hypot(dx, dz) || 1;
      rawSamples[i].tx = dx / len;
      rawSamples[i].tz = dz / len;
      rawSamples[i].nx = -dz / len;
      rawSamples[i].nz = dx / len;
    }

    this._ringSamples = rawSamples;
    this._ringTotalLen = totalLen;

    // 2B. Posiciona as 28 estações a partir dos dados oficiais auditados de tr_ring1.stops (world.transitLines),
    // garantindo 100% de coesão entre 2D, 2.5D, 3D Livre e paradas dos bondes (sempre em trechos retos e fora de cruzamentos!)
    const ringTransit = (world && world.transitLines || []).find(l => l.id === 'tr_ring1');
    const resolvedStopS = [];
    if (ringTransit && Array.isArray(ringTransit.stops) && ringTransit.stops.length > 0) {
      for (let si = 0; si < ringTransit.stops.length; si++) {
        const st = ringTransit.stops[si];
        let bestDist = Infinity;
        let bestS = 0;
        for (let k = 0; k < N; k++) {
          const a = rawSamples[k];
          const b = rawSamples[(k + 1) % N];
          const dx = b.x - a.x, dz = b.z - a.z;
          const l2 = dx * dx + dz * dz;
          const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((st.x - a.x) * dx + (st.y - a.z) * dz) / l2)) : 0;
          const px = a.x + dx * t, pz = a.z + dz * t;
          const d = Math.hypot(st.x - px, st.y - pz);
          if (d < bestDist) {
            bestDist = d;
            const segS = (k === N - 1 ? totalLen : b.s) - a.s;
            bestS = a.s + segS * t;
          }
        }
        resolvedStopS.push({ s: bestS, name: st.name || `R1 #${si + 1}` });
      }
      resolvedStopS.sort((a, b) => a.s - b.s);
    } else {
      for (const st of stopArcS) resolvedStopS.push({ s: st.s, name: `R1` });
    }
    this._ringStopS = resolvedStopS.map(st => st.s);
    this._ringStopNames = resolvedStopS.map(st => st.name);

    // 3. Constrói malha 3D contínua do leito com dormentes + 4 trilhos metálicos + pontes ferroviárias!
    const bedPos = [], bedNorm = [], bedUv = [];
    const railPos = [], railNorm = [];
    const brDeckPos = [], brDeckNorm = [];
    const brRailPos = [], brRailNorm = [];

    const pushQuad3D = (arrPos, arrNorm, arrUv, p1, p2, p3, p4, nVec, u0, u1, v0, v1) => {
      arrPos.push(p1[0], p1[1], p1[2], p3[0], p3[1], p3[2], p2[0], p2[1], p2[2]);
      arrPos.push(p1[0], p1[1], p1[2], p4[0], p4[1], p4[2], p3[0], p3[1], p3[2]);
      for (let k = 0; k < 6; k++) arrNorm.push(nVec[0], nVec[1], nVec[2]);
      if (arrUv) {
        arrUv.push(u0, v0, u1, v1, u1, v0);
        arrUv.push(u0, v0, u0, v1, u1, v1);
      }
    };

    const railOffsets = [-2.05, -1.05, 1.05, 2.05]; // 2 vias paralelas (horário + anti-horário)
    const pierCoords = [];
    let lastPierS = -999;

    for (let i = 0; i < N; i++) {
      const a = rawSamples[i];
      const b = rawSamples[(i + 1) % N];
      const segS0 = a.s / 14;
      const segS1 = (i === N - 1 ? totalLen : b.s) / 14;

      // Leito ferroviário (largura 7.2u)
      const hw = 3.6;
      const aL = [a.x + a.nx * hw, a.y, a.z + a.nz * hw];
      const aR = [a.x - a.nx * hw, a.y, a.z - a.nz * hw];
      const bR = [b.x - b.nx * hw, b.y, b.z - b.nz * hw];
      const bL = [b.x + b.nx * hw, b.y, b.z + b.nz * hw];
      pushQuad3D(bedPos, bedNorm, bedUv, aL, aR, bR, bL, [0, 1, 0], 0, 1, segS0, segS1);

      // 4 Trilhos de aço brilhando acima do leito
      const rw = 0.17;
      for (let ri = 0; ri < 4; ri++) {
        const ro = railOffsets[ri];
        const rAL = [a.x + a.nx * (ro + rw), a.y + 0.16, a.z + a.nz * (ro + rw)];
        const rAR = [a.x + a.nx * (ro - rw), a.y + 0.16, a.z + a.nz * (ro - rw)];
        const rBR = [b.x + b.nx * (ro - rw), b.y + 0.16, b.z + b.nz * (ro - rw)];
        const rBL = [b.x + b.nx * (ro + rw), b.y + 0.16, b.z + b.nz * (ro + rw)];
        pushQuad3D(railPos, railNorm, null, rAL, rAR, rBR, rBL, [0, 1, 0]);
      }

      // Estrutura de PONTE FERROVIÁRIA nos trechos elevados (rio + orla da baía!)
      if (a.isBridge || b.isBridge) {
        const bw = 4.25;
        const deckThick = 1.35;
        const topAL = [a.x + a.nx * bw, a.y - 0.05, a.z + a.nz * bw];
        const topAR = [a.x - a.nx * bw, a.y - 0.05, a.z - a.nz * bw];
        const topBR = [b.x - b.nx * bw, b.y - 0.05, b.z - b.nz * bw];
        const topBL = [b.x + b.nx * bw, b.y - 0.05, b.z + b.nz * bw];
        const botAL = [topAL[0], a.y - deckThick, topAL[2]];
        const botAR = [topAR[0], a.y - deckThick, topAR[2]];
        const botBR = [topBR[0], b.y - deckThick, topBR[2]];
        const botBL = [topBL[0], b.y - deckThick, topBL[2]];

        // Tabuleiro superior e vigas laterais da ponte
        pushQuad3D(brDeckPos, brDeckNorm, null, topAL, topAR, topBR, topBL, [0, 1, 0]);
        pushQuad3D(brDeckPos, brDeckNorm, null, botAL, topAL, topBL, botBL, [a.nx, 0, a.nz]);
        pushQuad3D(brDeckPos, brDeckNorm, null, topAR, botAR, botBR, topBR, [-a.nx, 0, -a.nz]);

        // Guarda-corpos metálicos laterais da ponte ferroviária
        const railH = 1.25;
        for (const side of [-1, 1]) {
          const gOff = side * 4.05;
          const pA0 = [a.x + a.nx * gOff, a.y, a.z + a.nz * gOff];
          const pA1 = [a.x + a.nx * gOff, a.y + railH, a.z + a.nz * gOff];
          const pB1 = [b.x + b.nx * gOff, b.y + railH, b.z + b.nz * gOff];
          const pB0 = [b.x + b.nx * gOff, b.y, b.z + b.nz * gOff];
          pushQuad3D(brRailPos, brRailNorm, null, pA0, pA1, pB1, pB0, [a.nx * side, 0, a.nz * side]);
          pushQuad3D(brRailPos, brRailNorm, null, pB0, pB1, pA1, pA0, [-a.nx * side, 0, -a.nz * side]);
        }

        // Pilares de sustentação no fundo do rio a cada ~28 unidades
        if (a.overWater && (a.s - lastPierS) >= 28) {
          lastPierS = a.s;
          pierCoords.push({ x: a.x, y: a.y, z: a.z, ang: -Math.atan2(a.tz, a.tx) });
        }
      }
    }

    const bedGeo = new THREE.BufferGeometry();
    bedGeo.setAttribute('position', new THREE.Float32BufferAttribute(bedPos, 3));
    bedGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bedNorm, 3));
    bedGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bedUv, 2));
    const bedMat = new THREE.MeshLambertMaterial({ color: 0xc8c3ba, map: this._tramBedTex });
    this._ringGroup.add(new THREE.Mesh(bedGeo, bedMat));

    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
    railGeo.setAttribute('normal', new THREE.Float32BufferAttribute(railNorm, 3));
    const steelRailMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.72, roughness: 0.28 });
    this._ringGroup.add(new THREE.Mesh(railGeo, steelRailMat));

    if (brDeckPos.length > 0) {
      const bdGeo = new THREE.BufferGeometry();
      bdGeo.setAttribute('position', new THREE.Float32BufferAttribute(brDeckPos, 3));
      bdGeo.setAttribute('normal', new THREE.Float32BufferAttribute(brDeckNorm, 3));
      const bdMat = new THREE.MeshStandardMaterial({ color: 0xd6d1c4, roughness: 0.72 });
      this._ringGroup.add(new THREE.Mesh(bdGeo, bdMat));

      const brGeo = new THREE.BufferGeometry();
      brGeo.setAttribute('position', new THREE.Float32BufferAttribute(brRailPos, 3));
      brGeo.setAttribute('normal', new THREE.Float32BufferAttribute(brRailNorm, 3));
      const brMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.42 });
      this._ringGroup.add(new THREE.Mesh(brGeo, brMat));

      const pierMat = new THREE.MeshStandardMaterial({ color: 0x78746c, roughness: 0.8 });
      const pierGeo = new THREE.BoxGeometry(2.8, 1, 7.6);
      for (const pc of pierCoords) {
        const ph = pc.y + 3.2;
        const pier = new THREE.Mesh(pierGeo, pierMat);
        pier.scale.set(1, ph, 1);
        pier.position.set(pc.x, -3.2 + ph * 0.5, pc.z);
        pier.rotation.y = pc.ang;
        this._ringGroup.add(pier);
      }
    }

    // 4. Constrói as 28 ESTAÇÕES NÓRDICAS DA RINGLINJEN (1 a cada 2 torres antigas!)
    const platMat = new THREE.MeshLambertMaterial({ color: 0xe2ddd2 });
    const edgeStripeMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.5, roughness: 0.4 });
    const glassRoofMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      roughness: 0.18,
      metalness: 0.25,
      transparent: true,
      opacity: 0.72
    });
    const totemMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35 });
    this._stationGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0
    });

    const platGeo = new THREE.BoxGeometry(18.0, 0.72, 2.0);
    const stripeGeo = new THREE.BoxGeometry(17.8, 0.08, 0.20);
    const canopyGeo = new THREE.BoxGeometry(11.8, 0.20, 2.15);
    const colGeo = new THREE.CylinderGeometry(0.13, 0.13, 3.15, 6);
    const glowStripGeo = new THREE.BoxGeometry(10.8, 0.14, 0.42);
    const totemGeo = new THREE.BoxGeometry(0.42, 3.6, 0.92);
    const crossWalkGeo = new THREE.BoxGeometry(1.6, 0.14, 7.6);
    const crossWalkMat = new THREE.MeshLambertMaterial({ color: 0xc9c3b6 });

    for (let si = 0; si < resolvedStopS.length; si++) {
      const sample = this._sampleRingAt(resolvedStopS[si].s);
      const stGroup = new THREE.Group();
      stGroup.position.set(sample.x, sample.y, sample.z);
      stGroup.rotation.y = -Math.atan2(sample.tz, sample.tx);

      // Travessias de pedestres niveladas nas duas extremidades da estação
      for (const endX of [-9.4, 9.4]) {
        const cw = new THREE.Mesh(crossWalkGeo, crossWalkMat);
        cw.position.set(endX, 0.09, 0);
        stGroup.add(cw);
      }

      // Duas plataformas laterais esguias (zOff = ±4.65 => ocupa ±3.65 .. ±5.65, 100% livre da pista em +6.6 e dos prédios!)
      for (const side of [-1, 1]) {
        const zOff = side * 4.65;
        const plat = new THREE.Mesh(platGeo, platMat);
        plat.position.set(0, 0.36, zOff);
        stGroup.add(plat);

        const stripe = new THREE.Mesh(stripeGeo, edgeStripeMat);
        stripe.position.set(0, 0.74, zOff - side * 0.84);
        stGroup.add(stripe);

        // Cobertura envidraçada escandinava + pilares + fita LED noturna
        const canopy = new THREE.Mesh(canopyGeo, glassRoofMat);
        canopy.position.set(0, 3.65, zOff);
        stGroup.add(canopy);

        const glow = new THREE.Mesh(glowStripGeo, this._stationGlowMat);
        glow.position.set(0, 3.52, zOff);
        stGroup.add(glow);

        for (const cx of [-4.4, 0, 4.4]) {
          const col = new THREE.Mesh(colGeo, steelMat);
          col.position.set(cx, 2.1, zOff + side * 0.62);
          stGroup.add(col);
        }

        // Totem azul Ringlinjen R1 na ponta da plataforma
        const totem = new THREE.Mesh(totemGeo, totemMat);
        totem.position.set(7.2 * side, 2.4, zOff);
        stGroup.add(totem);

        // Suporte até a água/chão se a estação ficar sobre terreno rebaixado
        if (sample.y > 1.4) {
          const supH = sample.y + 1.2;
          const sup = new THREE.Mesh(new THREE.BoxGeometry(17.5, supH, 1.9), new THREE.MeshLambertMaterial({ color: 0x78746c }));
          sup.position.set(0, -supH * 0.5, zOff);
          stGroup.add(sup);
        }
      }
      this._ringGroup.add(stGroup);
    }

    // 5. 12 BONDES ARTICULADOS DE 3 CARROS CIRCULANDO EM VELOCIDADE REAL (~35 km/h) E PARANDO NAS ESTAÇÕES!
    const bodyBlueMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.32, metalness: 0.18 });
    const bodyWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.38 });
    const roofGreyMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.25 });
    this._tramWindowMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      roughness: 0.2,
      metalness: 0.35
    });
    const headLightMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    const tailLightMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    const carLowerGeo = new THREE.BoxGeometry(5.1, 1.15, 2.2);
    const carUpperGeo = new THREE.BoxGeometry(5.05, 1.35, 2.15);
    const carWinGeo = new THREE.BoxGeometry(4.65, 0.92, 2.22);
    const carRoofGeo = new THREE.BoxGeometry(4.9, 0.28, 2.05);
    const acPodGeo = new THREE.BoxGeometry(2.1, 0.34, 1.25);
    const lightGeo = new THREE.BoxGeometry(0.18, 0.30, 1.65);

    const buildTramCar = (role) => {
      const car = new THREE.Group();
      const lower = new THREE.Mesh(carLowerGeo, bodyBlueMat);
      lower.position.y = 0.85;
      car.add(lower);

      const upper = new THREE.Mesh(carUpperGeo, bodyWhiteMat);
      upper.position.y = 2.05;
      car.add(upper);

      const win = new THREE.Mesh(carWinGeo, this._tramWindowMat);
      win.position.y = 2.10;
      car.add(win);

      const roof = new THREE.Mesh(carRoofGeo, roofGreyMat);
      roof.position.y = 2.84;
      car.add(roof);

      const ac = new THREE.Mesh(acPodGeo, roofGreyMat);
      ac.position.y = 3.12;
      car.add(ac);

      if (role === 'front') {
        const hl = new THREE.Mesh(lightGeo, headLightMat);
        hl.position.set(2.58, 0.96, 0);
        car.add(hl);
      } else if (role === 'rear') {
        const tl = new THREE.Mesh(lightGeo, tailLightMat);
        tl.position.set(-2.58, 0.96, 0);
        car.add(tl);
      } else {
        // Pantógrafo leve no carro central
        const panto = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.05, 0.18), roofGreyMat);
        panto.position.y = 3.55;
        car.add(panto);
      }
      return car;
    };

    const tramsPerDir = 14; // 14 horário + 14 anti-horário = 28 bondes articulados no anel de 14,7 km!
    for (const dir of [1, -1]) {
      const trackOffset = dir === 1 ? 1.55 : -1.55;
      for (let ti = 0; ti < tramsPerDir; ti++) {
        // Distribui de forma que sempre haja bondes visíveis próximos às pontes e estações principais!
        const startS = (((ti + (dir === -1 ? 0.35 : 0.12)) / tramsPerDir) * totalLen + 150) % totalLen;
        const cars = [buildTramCar('front'), buildTramCar('mid'), buildTramCar('rear')];
        for (const c of cars) this._ringGroup.add(c);
        this._ringTrams.push({
          dir,
          trackOffset,
          s: startS,
          speed: 6.2,
          dwellLeft: 0,
          lastStopIdx: -1,
          cars
        });
      }
    }

    this.scene.add(this._ringGroup);
    this._updateRingTrams(0.016);
  }

  _sampleRingAt(sRaw) {
    const samples = this._ringSamples;
    const total = this._ringTotalLen;
    if (!samples || samples.length < 2 || total <= 0) {
      return { x: 0, y: 0.62, z: 0, tx: 1, tz: 0, nx: 0, nz: 1, slopeY: 0 };
    }
    const s = ((sRaw % total) + total) % total;
    // Busca binária O(log N) na tabela ordenada de arcos
    let lo = 0, hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (samples[mid].s <= s) lo = mid;
      else hi = mid - 1;
    }
    const a = samples[lo];
    const b = samples[(lo + 1) % samples.length];
    const segEnd = (lo === samples.length - 1) ? total : b.s;
    const span = Math.max(0.001, segEnd - a.s);
    const t = Math.max(0, Math.min(1, (s - a.s) / span));
    const tx = a.tx + (b.tx - a.tx) * t;
    const tz = a.tz + (b.tz - a.tz) * t;
    const tLen = Math.hypot(tx, tz) || 1;
    const nx = -tz / tLen, nz = tx / tLen;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      tx: tx / tLen,
      tz: tz / tLen,
      nx,
      nz,
      slopeY: (b.y - a.y) / span
    };
  }

  /**
   * Atualiza os 12 bondes articulados em velocidade real (~35 km/h = 6,2 u/s),
   * desacelerando e parando 4,5s em cada uma das 28 estações da Ringlinjen!
   */
  _updateRingTrams(dt) {
    if (!this._ringTrams || !this._ringTrams.length || !this._ringTotalLen) return;
    const total = this._ringTotalLen;
    const stops = this._ringStopS;
    const maxSpeed = 6.2; // ~35,7 km/h reais (1u = 1,6m)
    const carOffsets = [5.5, 0, -5.5];

    for (let i = 0; i < this._ringTrams.length; i++) {
      const tr = this._ringTrams[i];

      if (tr.dwellLeft > 0) {
        tr.dwellLeft = Math.max(0, tr.dwellLeft - dt);
        tr.speed = 0;
      } else {
        // Verifica distância até a próxima estação à frente no sentido do bonde
        let nearestDist = Infinity;
        let nearestIdx = -1;
        for (let si = 0; si < stops.length; si++) {
          let ahead = tr.dir === 1 ? (stops[si] - tr.s) : (tr.s - stops[si]);
          ahead = ((ahead % total) + total) % total;
          if (ahead < nearestDist) {
            nearestDist = ahead;
            nearestIdx = si;
          }
        }

        if (nearestIdx !== tr.lastStopIdx && nearestDist < 2.2) {
          // Chegou na plataforma: para por 4,5 segundos!
          tr.s = stops[nearestIdx];
          tr.dwellLeft = 4.5;
          tr.lastStopIdx = nearestIdx;
          tr.speed = 0;
        } else {
          // Desaceleração realista ao se aproximar (<24u) ou aceleração suave ao partir
          const targetSpd = (nearestIdx !== tr.lastStopIdx && nearestDist < 24)
            ? Math.max(1.2, maxSpeed * (nearestDist / 24))
            : maxSpeed;
          const accel = targetSpd > tr.speed ? 2.4 : 4.2;
          if (tr.speed < targetSpd) tr.speed = Math.min(targetSpd, tr.speed + accel * dt);
          else tr.speed = Math.max(targetSpd, tr.speed - accel * dt);

          tr.s = ((tr.s + tr.dir * tr.speed * dt) % total + total) % total;
        }
      }

      // Posiciona os 3 carros articulados acompanhando curvas e rampas das pontes!
      for (let ci = 0; ci < 3; ci++) {
        const carS = tr.s + tr.dir * carOffsets[ci];
        const p = this._sampleRingAt(carS);
        const car = tr.cars[ci];
        car.position.set(
          p.x + p.nx * tr.trackOffset,
          p.y + 0.18,
          p.z + p.nz * tr.trackOffset
        );
        const ftx = p.tx * tr.dir;
        const ftz = p.tz * tr.dir;
        car.rotation.order = 'YXZ';
        car.rotation.y = -Math.atan2(ftz, ftx);
        car.rotation.z = Math.atan(p.slopeY * tr.dir);
      }
    }
  }

  /**
   * Constrói TODO o corredor ferroviário eletrificado da Räls System (ex-Road[1]):
   * 1. Via dupla eletrificada + Ponte Ferroviária Metálica em Arco sobre o Rio Emelle + Pórticos de Catenária
   * 2. Novo Complexo Periférico EMELLE STATION (Moroff&Malbot 2012): cobertura metálica escultural em balanço
   *    com forro treliçado iluminado, 11 pilares estruturais inclinados, fachada envidraçada, mezanino curvo,
   *    praça de chegada, pátio de 6 vias + 4 plataformas cobertas + Armazém/Depósito de Manutenção de 4 baias!
   * 3. Nova Estação Central Menor EMELLE RIKSPLAN STATION em Gamla Stan (2 vias terminais sob nave envidraçada)
   * 4. 4 Trens articulados animados (2 TTK Pendeltåg até Riksplan + 2 Lusithanya Intercity encerrando em Emelle Station!)
   */
  _buildRalsSystem3D() {
    if (!this._ralsGeo) return;
    const rg = this._ralsGeo;
    const es = rg.emelleStation;
    const rk = rg.riksplan;

    this._ralsGroup = new THREE.Group();
    this._ralsTrains = [];
    this._ralsLamps = [];

    const ballastMat = new THREE.MeshLambertMaterial({ color: 0xb5afa3, map: this._tramBedTex });
    const yardGravelMat = new THREE.MeshLambertMaterial({ color: 0x9b9589, map: this._cobbleTex });
    const plazaMat = new THREE.MeshLambertMaterial({ color: 0xd9d4c9, map: this._quayDeckTex });
    const steelRailMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.74, roughness: 0.26 });
    const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2a3441, metalness: 0.62, roughness: 0.34 });
    const brushedRoofMat = new THREE.MeshStandardMaterial({ color: 0x5c6672, metalness: 0.58, roughness: 0.32 });
    const concreteRibMat = new THREE.MeshStandardMaterial({ color: 0xc2bcb2, roughness: 0.62, metalness: 0.12 });
    const glassWallMat = new THREE.MeshStandardMaterial({
      color: 0x1f364d,
      roughness: 0.14,
      metalness: 0.45,
      transparent: true,
      opacity: 0.68
    });
    const glassCanopyMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      roughness: 0.16,
      metalness: 0.25,
      transparent: true,
      opacity: 0.66
    });
    this._ralsWarmGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: new THREE.Color(0xfbbf24),
      emissiveIntensity: 0.55,
      roughness: 0.4
    });
    const platConcreteMat = new THREE.MeshLambertMaterial({ color: 0xe3ded3 });
    const safetyYellowMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const depotWallMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.68, metalness: 0.28 });
    const sandstoneMat = new THREE.MeshLambertMaterial({ color: 0xd2b895 });
    const copperRoofMat = new THREE.MeshStandardMaterial({ color: 0x3b5d5a, roughness: 0.55, metalness: 0.22 });

    // ---- 1. LINHA-TRONCO ELETRIFICADA RÄLS SYSTEM + PONTE FERROVIÁRIA EM ARCO SOBRE O RIO EMELLE ----
    const rv = this._riverCoords;
    const halfRiv = (this._riverCarveWidth || 104) * 0.5;
    const distToRiv = (x, z) => (rv && rv.length >= 2) ? EmelleGeo.pointToPolylineDistance([x, z], rv) : 99999;

    const rawPts = rg.mainTrack;
    const mainSamples = [];
    let accS = 0;
    for (let i = 0; i < rawPts.length - 1; i++) {
      const a = rawPts[i], b = rawPts[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const midR = Math.hypot((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5);
      if (midR > 5600) break;
      const nearRiv = distToRiv(a[0], a[1]) < 140 || distToRiv(b[0], b[1]) < 140 || distToRiv((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5) < 140;
      const stepL = nearRiv ? 6.0 : (midR < 3200 ? 18.0 : 45.0);
      const steps = Math.max(1, Math.ceil(len / stepL));
      for (let st = 0; st < steps; st++) {
        const t = st / steps;
        const x = a[0] + dx * t, z = a[1] + dz * t;
        const rDist = distToRiv(x, z);
        mainSamples.push({ x, z, s: accS + len * t, rDist, y: 0.52, onBridge: false });
      }
      accS += len;
    }
    const lastPt = rawPts[Math.min(rawPts.length - 1, 20)];
    if (mainSamples.length > 1) {
      const prevL = mainSamples[mainSamples.length - 1];
      accS += Math.hypot(lastPt[0] - prevL.x, lastPt[1] - prevL.z);
      mainSamples.push({ x: lastPt[0], z: lastPt[1], s: accS, rDist: distToRiv(lastPt[0], lastPt[1]), y: 0.52, onBridge: false });
    }

    const mN = mainSamples.length;
    let bStart = -1, bEnd = -1;
    for (let i = 0; i < mN; i++) {
      if (mainSamples[i].rDist < halfRiv + 28) {
        if (bStart === -1) bStart = Math.max(0, i - 1);
        bEnd = Math.min(mN - 1, i + 1);
      }
    }
    if (bStart >= 0 && bEnd > bStart) {
      const s0 = mainSamples[bStart].s, s1 = mainSamples[bEnd].s;
      const spanL = Math.max(1, s1 - s0);
      for (let i = bStart; i <= bEnd; i++) {
        const u = Math.max(0, Math.min(1, (mainSamples[i].s - s0) / spanL));
        mainSamples[i].y = 0.52 + 1.62 * Math.pow(Math.sin(Math.PI * u), 1.15);
        mainSamples[i].onBridge = u > 0.05 && u < 0.95;
        mainSamples[i].bridgeU = u;
      }
    }

    for (let i = 0; i < mN; i++) {
      const p0 = mainSamples[Math.max(0, i - 1)];
      const p1 = mainSamples[Math.min(mN - 1, i + 1)];
      const dx = p1.x - p0.x, dz = p1.z - p0.z;
      const l = Math.hypot(dx, dz) || 1;
      mainSamples[i].tx = dx / l; mainSamples[i].tz = dz / l;
      mainSamples[i].nx = -dz / l; mainSamples[i].nz = dx / l;
    }
    this._ralsSamples = mainSamples;
    this._ralsTotalLen = accS;

    const findS = (tx, tz) => {
      let bestD = Infinity, bestS = 0;
      for (let i = 0; i < mN; i++) {
        const d = Math.hypot(mainSamples[i].x - tx, mainSamples[i].z - tz);
        if (d < bestD) { bestD = d; bestS = mainSamples[i].s; }
      }
      return bestS;
    };
    this._ralsRiksplanS = findS(rk.center[0], rk.center[1]);
    this._ralsEmelleStationS = findS(es.center[0], es.center[1]);

    const bedP = [], bedN = [], bedU = [];
    const railP = [], railN = [];
    const brDeckP = [], brDeckN = [];
    const pushQuad3 = (arrP, arrN, arrU, p1, p2, p3, p4, nVec, u0, u1, v0, v1) => {
      arrP.push(p1[0], p1[1], p1[2], p3[0], p3[1], p3[2], p2[0], p2[1], p2[2]);
      arrP.push(p1[0], p1[1], p1[2], p4[0], p4[1], p4[2], p3[0], p3[1], p3[2]);
      for (let k = 0; k < 6; k++) arrN.push(nVec[0], nVec[1], nVec[2]);
      if (arrU) { arrU.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1); }
    };

    const mainRailOffs = [-2.25, -1.15, 1.15, 2.25];
    const gantryPositions = [];
    let lastGantryS = 40;
    for (let i = 0; i < mN - 1; i++) {
      const a = mainSamples[i], b = mainSamples[i + 1];
      const nearYardCore = Math.abs(a.s - this._ralsEmelleStationS) < 118;
      if (!nearYardCore) {
        const hw = 3.9;
        const aL = [a.x + a.nx * hw, a.y, a.z + a.nz * hw];
        const aR = [a.x - a.nx * hw, a.y, a.z - a.nz * hw];
        const bR = [b.x - b.nx * hw, b.y, b.z - b.nz * hw];
        const bL = [b.x + b.nx * hw, b.y, b.z + b.nz * hw];
        pushQuad3(bedP, bedN, bedU, aL, aR, bR, bL, [0, 1, 0], 0, 1, a.s / 14, b.s / 14);

        const rw = 0.18;
        for (const ro of mainRailOffs) {
          const rAL = [a.x + a.nx * (ro + rw), a.y + 0.16, a.z + a.nz * (ro + rw)];
          const rAR = [a.x + a.nx * (ro - rw), a.y + 0.16, a.z + a.nz * (ro - rw)];
          const rBR = [b.x + b.nx * (ro - rw), b.y + 0.16, b.z + b.nz * (ro - rw)];
          const rBL = [b.x + b.nx * (ro + rw), b.y + 0.16, b.z + b.nz * (ro + rw)];
          pushQuad3(railP, railN, null, rAL, rAR, rBR, rBL, [0, 1, 0]);
        }
      }

      if (a.onBridge || b.onBridge) {
        const bw = 5.2, dTh = 1.4;
        const tAL = [a.x + a.nx * bw, a.y - 0.04, a.z + a.nz * bw];
        const tAR = [a.x - a.nx * bw, a.y - 0.04, a.z - a.nz * bw];
        const tBR = [b.x - b.nx * bw, b.y - 0.04, b.z - b.nz * bw];
        const tBL = [b.x + b.nx * bw, b.y - 0.04, b.z + b.nz * bw];
        const bAL = [tAL[0], a.y - dTh, tAL[2]], bAR = [tAR[0], a.y - dTh, tAR[2]];
        const bBR = [tBR[0], b.y - dTh, tBR[2]], bBL = [tBL[0], b.y - dTh, tBL[2]];
        pushQuad3(brDeckP, brDeckN, null, tAL, tAR, tBR, tBL, [0, 1, 0]);
        pushQuad3(brDeckP, brDeckN, null, bAL, tAL, tBL, bBL, [a.nx, 0, a.nz]);
        pushQuad3(brDeckP, brDeckN, null, tAR, bAR, bBR, tBR, [-a.nx, 0, -a.nz]);
      }

      if (a.s - lastGantryS >= 78 && Math.abs(a.s - this._ralsEmelleStationS) > 160 && a.s > 48 && a.s < 3800 && !a.onBridge) {
        lastGantryS = a.s;
        gantryPositions.push({ x: a.x, y: a.y, z: a.z, ang: -Math.atan2(a.tz, a.tx) });
      }
    }

    const addSingleTrackMesh = (pts, yTrack = 0.42) => {
      let cs = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.2) continue;
        const nx = -dz / len, nz = dx / len;
        const hw = 1.65;
        pushQuad3(
          bedP, bedN, bedU,
          [a[0] + nx * hw, yTrack, a[1] + nz * hw],
          [a[0] - nx * hw, yTrack, a[1] - nz * hw],
          [b[0] - nx * hw, yTrack, b[1] - nz * hw],
          [b[0] + nx * hw, yTrack, b[1] + nz * hw],
          [0, 1, 0], 0, 1, cs / 12, (cs + len) / 12
        );
        for (const ro of [-0.62, 0.62]) {
          const rw = 0.15;
          pushQuad3(
            railP, railN, null,
            [a[0] + nx * (ro + rw), yTrack + 0.14, a[1] + nz * (ro + rw)],
            [a[0] + nx * (ro - rw), yTrack + 0.14, a[1] + nz * (ro - rw)],
            [b[0] + nx * (ro - rw), yTrack + 0.14, b[1] + nz * (ro - rw)],
            [b[0] + nx * (ro + rw), yTrack + 0.14, b[1] + nz * (ro + rw)],
            [0, 1, 0]
          );
        }
        cs += len;
      }
    };
    for (const tr of es.yardTracks) addSingleTrackMesh(tr, 0.42);
    for (const tr of es.depotTracks) addSingleTrackMesh(tr, 0.42);

    const bGeo = new THREE.BufferGeometry();
    bGeo.setAttribute('position', new THREE.Float32BufferAttribute(bedP, 3));
    bGeo.setAttribute('normal', new THREE.Float32BufferAttribute(bedN, 3));
    bGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bedU, 2));
    const bMesh = new THREE.Mesh(bGeo, ballastMat);
    bMesh.renderOrder = 5;
    this._ralsGroup.add(bMesh);

    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.Float32BufferAttribute(railP, 3));
    rGeo.setAttribute('normal', new THREE.Float32BufferAttribute(railN, 3));
    const rMesh = new THREE.Mesh(rGeo, steelRailMat);
    rMesh.renderOrder = 6;
    this._ralsGroup.add(rMesh);

    if (brDeckP.length > 0) {
      const dGeo = new THREE.BufferGeometry();
      dGeo.setAttribute('position', new THREE.Float32BufferAttribute(brDeckP, 3));
      dGeo.setAttribute('normal', new THREE.Float32BufferAttribute(brDeckN, 3));
      this._ralsGroup.add(new THREE.Mesh(dGeo, darkMetalMat));
    }

    // Ponte Ferroviária em Arco Metálico (Through-Arch Bridge) sobre o Rio Emelle!
    if (bStart >= 0 && bEnd > bStart) {
      const midIdx = Math.floor((bStart + bEnd) * 0.5);
      const bm = mainSamples[midIdx];
      const brGroup = new THREE.Group();
      brGroup.position.set(bm.x, bm.y, bm.z);
      brGroup.rotation.y = -Math.atan2(bm.tz, bm.tx);
      const archSpan = 108;
      const archH = 12.5;
      const segs = 14;
      for (const side of [-1, 1]) {
        const zOff = side * 5.0;
        for (let k = 0; k < segs; k++) {
          const t0 = k / segs, t1 = (k + 1) / segs;
          const x0 = (t0 - 0.5) * archSpan, x1 = (t1 - 0.5) * archSpan;
          const y0 = Math.sin(t0 * Math.PI) * archH, y1 = Math.sin(t1 * Math.PI) * archH;
          const dx = x1 - x0, dy = y1 - y0, sl = Math.hypot(dx, dy);
          const chord = new THREE.Mesh(new THREE.BoxGeometry(sl + 0.4, 0.95, 0.85), darkMetalMat);
          chord.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, zOff);
          chord.rotation.z = Math.atan2(dy, dx);
          brGroup.add(chord);
          if (k > 0 && k < segs && k % 2 === 0) {
            const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.32, y0, 0.32), darkMetalMat);
            hanger.position.set(x0, y0 * 0.5, zOff);
            brGroup.add(hanger);
          }
        }
      }
      for (const f of [0.28, 0.42, 0.58, 0.72]) {
        const x = (f - 0.5) * archSpan;
        const y = Math.sin(f * Math.PI) * archH;
        const tie = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.55, 10.2), darkMetalMat);
        tie.position.set(x, y, 0);
        brGroup.add(tie);
      }
      const pierMat = new THREE.MeshStandardMaterial({ color: 0x7c776c, roughness: 0.82 });
      for (const px of [-36, 0, 36]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(3.8, 5.2, 11.4), pierMat);
        pier.position.set(px, -3.1, 0);
        brGroup.add(pier);
      }
      this._ralsGroup.add(brGroup);
    }

    if (gantryPositions.length > 0) {
      const postGeo = new THREE.BoxGeometry(0.36, 7.2, 0.36);
      const beamGeo = new THREE.BoxGeometry(0.30, 0.32, 9.2);
      const pInst = new THREE.InstancedMesh(postGeo, darkMetalMat, gantryPositions.length * 2);
      const bInst = new THREE.InstancedMesh(beamGeo, darkMetalMat, gantryPositions.length);
      const dum = new THREE.Object3D();
      for (let i = 0; i < gantryPositions.length; i++) {
        const gp = gantryPositions[i];
        const ca = Math.cos(gp.ang), sa = Math.sin(gp.ang);
        for (let si = 0; si < 2; si++) {
          const s = si === 0 ? -4.5 : 4.5;
          dum.position.set(gp.x + sa * s, gp.y + 3.6, gp.z + ca * s);
          dum.rotation.set(0, gp.ang, 0);
          dum.scale.set(1, 1, 1);
          dum.updateMatrix();
          pInst.setMatrixAt(i * 2 + si, dum.matrix);
        }
        dum.position.set(gp.x, gp.y + 6.9, gp.z);
        dum.rotation.set(0, gp.ang, 0);
        dum.updateMatrix();
        bInst.setMatrixAt(i, dum.matrix);
      }
      pInst.instanceMatrix.needsUpdate = true;
      bInst.instanceMatrix.needsUpdate = true;
      this._ralsGroup.add(pInst);
      this._ralsGroup.add(bInst);
    }

    const buildIntercityCar = (bodyCol, stripeCol, isNose = false, noseDir = 1) => {
      const g = new THREE.Group();
      const bMat = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.32, metalness: 0.22 });
      const sMat = new THREE.MeshStandardMaterial({ color: stripeCol, roughness: 0.36 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(11.4, 2.55, 2.55), bMat);
      body.position.y = 1.65;
      g.add(body);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(11.46, 0.55, 2.58), sMat);
      stripe.position.y = 1.05;
      g.add(stripe);
      const win = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.92, 2.60), this._ralsWarmGlowMat);
      win.position.y = 2.08;
      g.add(win);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(11.0, 0.32, 2.35), darkMetalMat);
      roof.position.y = 3.02;
      g.add(roof);
      if (isNose) {
        const nose = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.1, 2.45), bMat);
        nose.position.set(noseDir * 6.2, 1.45, 0);
        nose.rotation.z = -noseDir * 0.22;
        g.add(nose);
        const hl = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.35, 1.85), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
        hl.position.set(noseDir * 7.25, 1.12, 0);
        g.add(hl);
      }
      return g;
    };

    // ---- 2. COMPLEXO PERIFÉRICO: NOVA EMELLE STATION (MOROFF&MALBOT 2012) + 6 VIAS + DEPÓSITO ----
    const stGroup = new THREE.Group();
    stGroup.position.set(es.center[0], 0, es.center[1]);
    stGroup.rotation.y = -es.angle;

    const yardBed = new THREE.Mesh(new THREE.BoxGeometry(354, 0.45, 102), yardGravelMat);
    yardBed.position.set(21, 0.14, 35);
    stGroup.add(yardBed);

    const forecourt = new THREE.Mesh(new THREE.BoxGeometry(164, 0.50, 34), plazaMat);
    forecourt.position.set(0, 0.22, -71);
    stGroup.add(forecourt);

    // Prédio principal Moroff&Malbot (núcleo iluminado + fachadas de vidro com montantes + 11 pilares inclinados + grande cobertura escultural + mezanino curvo!)
    const concourseCore = new THREE.Mesh(new THREE.BoxGeometry(96, 15.2, 35), this._ralsWarmGlowMat);
    concourseCore.position.set(0, 8.2, -35.5);
    stGroup.add(concourseCore);

    const glassBox = new THREE.Mesh(new THREE.BoxGeometry(102, 16.4, 39), glassWallMat);
    glassBox.position.set(0, 8.7, -35.5);
    stGroup.add(glassBox);

    for (let mx = -48; mx <= 48; mx += 6) {
      for (const mz of [-55.1, -15.9]) {
        const mul = new THREE.Mesh(new THREE.BoxGeometry(0.35, 16.4, 0.35), darkMetalMat);
        mul.position.set(mx, 8.7, mz);
        stGroup.add(mul);
      }
    }
    for (let mz = -52; mz <= -18; mz += 6) {
      for (const mx of [-51.1, 51.1]) {
        const mul = new THREE.Mesh(new THREE.BoxGeometry(0.35, 16.4, 0.35), darkMetalMat);
        mul.position.set(mx, 8.7, mz);
        stGroup.add(mul);
      }
    }
    for (const hy of [5.2, 10.8, 15.8]) {
      const hBarF = new THREE.Mesh(new THREE.BoxGeometry(102.4, 0.38, 0.35), darkMetalMat);
      hBarF.position.set(0, hy, -55.1);
      stGroup.add(hBarF);
      const hBarB = new THREE.Mesh(new THREE.BoxGeometry(102.4, 0.38, 0.35), darkMetalMat);
      hBarB.position.set(0, hy, -15.9);
      stGroup.add(hBarB);
    }

    const ribGeo = new THREE.BoxGeometry(2.1, 18.2, 2.8);
    for (let rx = -45; rx <= 45; rx += 9) {
      const ribTrack = new THREE.Mesh(ribGeo, concreteRibMat);
      ribTrack.position.set(rx, 9.0, -14.2);
      ribTrack.rotation.x = 0.32;
      stGroup.add(ribTrack);

      const ribPlaza = new THREE.Mesh(ribGeo, concreteRibMat);
      ribPlaza.position.set(rx, 9.0, -56.8);
      ribPlaza.rotation.x = -0.28;
      stGroup.add(ribPlaza);
    }

    const roofW = 120, roofD = 53.5, cornerR = 6.0, roofY = 18.8, roofH = 2.6;
    const roofCenterX = new THREE.Mesh(new THREE.BoxGeometry(roofW - cornerR * 2, roofH, roofD), brushedRoofMat);
    roofCenterX.position.set(0, roofY, -35.5);
    stGroup.add(roofCenterX);
    const roofCenterZ = new THREE.Mesh(new THREE.BoxGeometry(roofW, roofH, roofD - cornerR * 2), brushedRoofMat);
    roofCenterZ.position.set(0, roofY, -35.5);
    stGroup.add(roofCenterZ);
    const cornerCylGeo = new THREE.CylinderGeometry(cornerR, cornerR, roofH, 12);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cc = new THREE.Mesh(cornerCylGeo, brushedRoofMat);
        cc.position.set(sx * (roofW * 0.5 - cornerR), roofY, -35.5 + sz * (roofD * 0.5 - cornerR));
        stGroup.add(cc);
      }
    }
    const soffitGlow = new THREE.Mesh(new THREE.BoxGeometry(roofW - 4, 0.25, roofD - 4), this._ralsWarmGlowMat);
    soffitGlow.position.set(0, roofY - roofH * 0.5 - 0.12, -35.5);
    stGroup.add(soffitGlow);
    for (let lx = -54; lx <= 54; lx += 8) {
      const diagA = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, roofD - 3), darkMetalMat);
      diagA.position.set(lx, roofY - roofH * 0.5 - 0.32, -35.5);
      diagA.rotation.y = 0.48;
      stGroup.add(diagA);
      const diagB = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, roofD - 3), darkMetalMat);
      diagB.position.set(lx, roofY - roofH * 0.5 - 0.32, -35.5);
      diagB.rotation.y = -0.48;
      stGroup.add(diagB);
    }
    const skylight = new THREE.Mesh(new THREE.BoxGeometry(92, 0.9, 18), glassWallMat);
    skylight.position.set(0, roofY + roofH * 0.5 + 0.45, -35.5);
    stGroup.add(skylight);

    const mezY = 6.2;
    const mezMain = new THREE.Mesh(new THREE.BoxGeometry(46, 0.85, 13.5), concreteRibMat);
    mezMain.position.set(-34, mezY, -60.5);
    stGroup.add(mezMain);
    const mezCorner = new THREE.Mesh(new THREE.CylinderGeometry(6.75, 6.75, 0.85, 12), concreteRibMat);
    mezCorner.position.set(-57, mezY, -60.5);
    stGroup.add(mezCorner);
    const mezGlow = new THREE.Mesh(new THREE.BoxGeometry(44, 0.16, 11.5), this._ralsWarmGlowMat);
    mezGlow.position.set(-34, mezY - 0.48, -60.5);
    stGroup.add(mezGlow);
    const mezGlassRail = new THREE.Mesh(new THREE.BoxGeometry(46, 1.35, 0.25), glassCanopyMat);
    mezGlassRail.position.set(-34, mezY + 1.05, -67.1);
    stGroup.add(mezGlassRail);

    const signBox = new THREE.Mesh(new THREE.BoxGeometry(22, 1.8, 0.5), darkMetalMat);
    signBox.position.set(-28, 4.4, -55.4);
    stGroup.add(signBox);
    const vltRoof = new THREE.Mesh(new THREE.BoxGeometry(18, 0.28, 4.2), glassCanopyMat);
    vltRoof.position.set(-28, 4.1, -72);
    stGroup.add(vltRoof);
    for (const vx of [-35, -28, -21]) {
      const vc = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 3.8, 6), darkMetalMat);
      vc.position.set(vx, 2.2, -72);
      stGroup.add(vc);
    }

    for (const pl of es.platforms) {
      const pMesh = new THREE.Mesh(new THREE.BoxGeometry(pl.len, 1.15, pl.width), platConcreteMat);
      pMesh.position.set(0, 0.62, pl.centerAcross);
      stGroup.add(pMesh);
      for (const s of [-1, 1]) {
        const stp = new THREE.Mesh(new THREE.BoxGeometry(pl.len - 1, 0.08, 0.28), safetyYellowMat);
        stp.position.set(0, 1.21, pl.centerAcross + s * (pl.width * 0.5 - 0.35));
        stGroup.add(stp);
      }
      const canLen = pl.id === 'P1' ? 142 : pl.len - 18;
      const canW = pl.width + 0.8;
      const can = new THREE.Mesh(new THREE.BoxGeometry(canLen, 0.26, canW), glassCanopyMat);
      can.position.set(0, 5.15, pl.centerAcross);
      stGroup.add(can);
      const led = new THREE.Mesh(new THREE.BoxGeometry(canLen - 6, 0.14, 0.55), this._ralsWarmGlowMat);
      led.position.set(0, 4.98, pl.centerAcross);
      stGroup.add(led);
      for (let cx = -canLen * 0.44; cx <= canLen * 0.44; cx += 18) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 4.1, 6), darkMetalMat);
        col.position.set(cx, 3.1, pl.centerAcross);
        stGroup.add(col);
      }
    }

    for (const gx of [-110, -82, 82, 108]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.85, 58), darkMetalMat);
      beam.position.set(gx, 8.2, 16);
      stGroup.add(beam);
      for (const pz of [-13, 16, 45]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.65, 8.4, 0.65), darkMetalMat);
        post.position.set(gx, 4.2, pz);
        stGroup.add(post);
      }
    }

    const addParkedTrain = (startX, trackZ, numCars, bodyCol, stripeCol) => {
      for (let ci = 0; ci < numCars; ci++) {
        const car = buildIntercityCar(bodyCol, stripeCol, ci === 0 || ci === numCars - 1, ci === 0 ? -1 : 1);
        car.position.set(startX + ci * 12.2, 0.56, trackZ);
        stGroup.add(car);
      }
    };
    addParkedTrain(-36, 12.0, 5, 0x1e3a8a, 0xe2e8f0);
    addParkedTrain(-24, 30.0, 4, 0x991b1b, 0xfef3c7);
    addParkedTrain(118, 78.0, 3, 0x0f4c81, 0xfacc15);

    // Armazém de Manutenção (Vagnhall — 4 baias + telhado dente-de-serra com claraboias!)
    const depX = 150, depZ = 54, depL = 76, depW = 36, depH = 12.5;
    const depBack = new THREE.Mesh(new THREE.BoxGeometry(1.4, depH, depW), depotWallMat);
    depBack.position.set(depX + depL * 0.5, depH * 0.5 + 0.3, depZ);
    stGroup.add(depBack);
    for (const s of [-1, 1]) {
      const sideW = new THREE.Mesh(new THREE.BoxGeometry(depL, depH, 1.4), depotWallMat);
      sideW.position.set(depX, depH * 0.5 + 0.3, depZ + s * (depW * 0.5 - 0.7));
      stGroup.add(sideW);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(1.6, 5.2, depW), depotWallMat);
    lintel.position.set(depX - depL * 0.5, depH - 2.3, depZ);
    stGroup.add(lintel);
    for (const pz of [37.0, 46.0, 54.0, 62.0, 71.0]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(1.8, depH, 2.2), concreteRibMat);
      pil.position.set(depX - depL * 0.5, depH * 0.5 + 0.3, pz);
      stGroup.add(pil);
    }
    const shopGlow = new THREE.Mesh(new THREE.BoxGeometry(depL - 6, 0.35, depW - 4), this._ralsWarmGlowMat);
    shopGlow.position.set(depX, depH - 1.2, depZ);
    stGroup.add(shopGlow);
    const bayTrain = buildIntercityCar(0x991b1b, 0xfef3c7, true, -1);
    bayTrain.position.set(112, 0.56, 50.0);
    stGroup.add(bayTrain);

    for (let si = 0; si < 4; si++) {
      const sx = depX - depL * 0.5 + (si + 0.5) * (depL / 4);
      const slope = new THREE.Mesh(new THREE.BoxGeometry(depL / 4 + 1.2, 0.55, depW + 1.2), brushedRoofMat);
      slope.position.set(sx, depH + 1.5, depZ);
      slope.rotation.z = -0.22;
      stGroup.add(slope);
      const skyWin = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.2, depW - 2), glassCanopyMat);
      skyWin.position.set(sx - depL / 8 + 0.8, depH + 1.5, depZ);
      stGroup.add(skyWin);
    }

    for (let lx = -66; lx <= 66; lx += 22) {
      const wp = es.toWorld(lx, -74);
      this._ralsLamps.push({ x: wp[0], y: 0.48, z: wp[1] });
    }
    this._ralsGroup.add(stGroup);

    // ---- 3. ESTAÇÃO CENTRAL MENOR: EMELLE RIKSPLAN STATION (GAMLA STAN, DIANTE DAS CÂMARAS!) ----
    const rkGroup = new THREE.Group();
    rkGroup.position.set(rk.center[0], 0, rk.center[1]);
    rkGroup.rotation.y = -rk.angle;

    const rkPlaza = new THREE.Mesh(new THREE.BoxGeometry(44, 0.45, 19.4), plazaMat);
    rkPlaza.position.set(0, 0.24, 15.5);
    rkGroup.add(rkPlaza);

    const rkSouthPlat = new THREE.Mesh(new THREE.BoxGeometry(44, 1.05, 3.9), platConcreteMat);
    rkSouthPlat.position.set(0, 0.58, 4.55);
    rkGroup.add(rkSouthPlat);
    const rkSouthStripe = new THREE.Mesh(new THREE.BoxGeometry(43, 0.08, 0.24), safetyYellowMat);
    rkSouthStripe.position.set(0, 1.12, 2.8);
    rkGroup.add(rkSouthStripe);

    const rkNorthPlat = new THREE.Mesh(new THREE.BoxGeometry(40, 0.95, 1.3), platConcreteMat);
    rkNorthPlat.position.set(0, 0.54, -3.05);
    rkGroup.add(rkNorthPlat);

    const bufRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 });
    for (const bz of [-1.7, 1.7]) {
      const buf = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.25, 2.1), bufRedMat);
      buf.position.set(-23.2, 1.15, bz);
      rkGroup.add(buf);
    }

    const rkBody = new THREE.Mesh(new THREE.BoxGeometry(34, 9.6, 12.8), sandstoneMat);
    rkBody.position.set(0, 5.1, 12.8);
    rkGroup.add(rkBody);
    const rkHallGlow = new THREE.Mesh(new THREE.BoxGeometry(26, 6.2, 13.1), this._ralsWarmGlowMat);
    rkHallGlow.position.set(0, 4.2, 12.8);
    rkGroup.add(rkHallGlow);
    const rkHallGlass = new THREE.Mesh(new THREE.BoxGeometry(26.6, 6.5, 13.25), glassWallMat);
    rkHallGlass.position.set(0, 4.2, 12.8);
    rkGroup.add(rkHallGlass);
    const rkRoofL = new THREE.Mesh(new THREE.BoxGeometry(35.2, 0.65, 7.6), copperRoofMat);
    rkRoofL.position.set(0, 11.2, 9.8);
    rkRoofL.rotation.x = -0.36;
    rkGroup.add(rkRoofL);
    const rkRoofR = new THREE.Mesh(new THREE.BoxGeometry(35.2, 0.65, 7.6), copperRoofMat);
    rkRoofR.position.set(0, 11.2, 15.8);
    rkRoofR.rotation.x = 0.36;
    rkGroup.add(rkRoofR);
    const clockGable = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.2, 1.4), sandstoneMat);
    clockGable.position.set(0, 11.4, 19.1);
    rkGroup.add(clockGable);
    const clockFace = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, 0.25, 14), this._ralsWarmGlowMat);
    clockFace.rotation.x = Math.PI / 2;
    clockFace.position.set(0, 11.6, 19.85);
    rkGroup.add(clockFace);

    const shedGeo = new THREE.CylinderGeometry(5.1, 5.1, 40, 14, 1, true, 0, Math.PI);
    const shed = new THREE.Mesh(shedGeo, glassCanopyMat);
    shed.rotation.z = Math.PI / 2;
    shed.scale.set(0.68, 1, 1);
    shed.position.set(0, 5.4, 1.4);
    rkGroup.add(shed);
    for (let ax = -18; ax <= 18; ax += 9) {
      const archRib = new THREE.Mesh(new THREE.TorusGeometry(5.1, 0.22, 6, 14, Math.PI), darkMetalMat);
      archRib.rotation.y = Math.PI / 2;
      archRib.scale.set(1, 0.68, 1);
      archRib.position.set(ax, 5.4, 1.4);
      rkGroup.add(archRib);
      for (const pz of [-3.5, 6.3]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.22, 5.2, 6), darkMetalMat);
        col.position.set(ax, 2.8, pz);
        rkGroup.add(col);
      }
    }
    for (const lx of [-15, 15]) {
      const wp = rk.toWorld(lx, 22.5);
      this._ralsLamps.push({ x: wp[0], y: 0.48, z: wp[1] });
    }
    this._ralsGroup.add(rkGroup);

    // ---- 4. 4 TRENS ANIMADOS DA RÄLS SYSTEM (2 TTK ATÉ RIKSPLAN + 2 LUSITHANYA APENAS ATÉ EMELLE STATION!) ----
    const trainSpecs = [
      { id: 'ttk_1', minS: this._ralsRiksplanS + 16, maxS: Math.min(accS - 180, this._ralsEmelleStationS + 1450), s: this._ralsRiksplanS + 320, dir: 1, speed: 16.5, cars: 4, body: 0x1e3a8a, stripe: 0xe2e8f0, stops: [this._ralsRiksplanS + 16, this._ralsEmelleStationS] },
      { id: 'ttk_2', minS: this._ralsRiksplanS + 16, maxS: Math.min(accS - 180, this._ralsEmelleStationS + 1450), s: this._ralsEmelleStationS - 380, dir: -1, speed: 16.5, cars: 4, body: 0x1e3a8a, stripe: 0xe2e8f0, stops: [this._ralsRiksplanS + 16, this._ralsEmelleStationS] },
      { id: 'lus_1', minS: this._ralsEmelleStationS, maxS: Math.min(accS - 150, this._ralsEmelleStationS + 1800), s: this._ralsEmelleStationS + 420, dir: -1, speed: 19.0, cars: 5, body: 0x991b1b, stripe: 0xfef3c7, stops: [this._ralsEmelleStationS] },
      { id: 'lus_2', minS: this._ralsEmelleStationS, maxS: Math.min(accS - 150, this._ralsEmelleStationS + 1800), s: this._ralsEmelleStationS + 1100, dir: 1, speed: 19.0, cars: 5, body: 0x991b1b, stripe: 0xfef3c7, stops: [this._ralsEmelleStationS] }
    ];
    for (const sp of trainSpecs) {
      const carMeshes = [];
      for (let ci = 0; ci < sp.cars; ci++) {
        const cm = buildIntercityCar(sp.body, sp.stripe, ci === 0 || ci === sp.cars - 1, ci === 0 ? 1 : -1);
        this._ralsGroup.add(cm);
        carMeshes.push(cm);
      }
      this._ralsTrains.push({
        ...sp,
        curSpeed: sp.speed,
        dwell: 0,
        lastStopIdx: -1,
        carMeshes
      });
    }

    this.scene.add(this._ralsGroup);
    this._updateRalsTrains(0.016);
  }

  _sampleRalsAt(sTarget) {
    const arr = this._ralsSamples;
    if (!arr || arr.length < 2) return { x: 0, y: 0.52, z: 0, tx: 1, tz: 0, nx: 0, nz: 1 };
    const s = Math.max(0, Math.min(this._ralsTotalLen - 0.1, sTarget));
    let lo = 0, hi = arr.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].s <= s) lo = mid;
      else hi = mid;
    }
    const a = arr[lo], b = arr[Math.min(arr.length - 1, lo + 1)];
    const segL = Math.max(0.001, b.s - a.s);
    const t = Math.max(0, Math.min(1, (s - a.s) / segL));
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      tx: a.tx + (b.tx - a.tx) * t,
      tz: a.tz + (b.tz - a.tz) * t,
      nx: a.nx + (b.nx - a.nx) * t,
      nz: a.nz + (b.nz - a.nz) * t
    };
  }

  _updateRalsTrains(dt) {
    if (!this._ralsTrains || !this._ralsTrains.length || !this._ralsSamples) return;
    const stepDt = Math.min(0.05, Math.max(0.001, dt));
    for (const tr of this._ralsTrains) {
      if (tr.dwell > 0) {
        tr.dwell -= stepDt;
        tr.curSpeed = 0;
      } else {
        let nearDist = 9999;
        let hitIdx = -1;
        for (let si = 0; si < tr.stops.length; si++) {
          const diff = (tr.stops[si] - tr.s) * tr.dir;
          if (diff >= -2 && diff < nearDist) { nearDist = diff; hitIdx = si; }
        }
        if (hitIdx !== -1 && hitIdx !== tr.lastStopIdx && nearDist <= 4.0) {
          tr.s = tr.stops[hitIdx];
          tr.dwell = 5.5;
          tr.curSpeed = 0;
          tr.lastStopIdx = hitIdx;
          if (tr.s <= tr.minS + 2) tr.dir = 1;
          else if (tr.s >= tr.maxS - 2) tr.dir = -1;
        } else {
          if (hitIdx !== tr.lastStopIdx && nearDist > 22) tr.lastStopIdx = -1;
          const targetSpd = nearDist < 55 ? Math.max(2.6, tr.speed * (nearDist / 55)) : tr.speed;
          tr.curSpeed += (targetSpd - tr.curSpeed) * Math.min(1, stepDt * 2.5);
          tr.s += tr.dir * tr.curSpeed * stepDt;
          if (tr.s <= tr.minS) { tr.s = tr.minS; tr.dir = 1; tr.dwell = 5.0; tr.lastStopIdx = -1; }
          if (tr.s >= tr.maxS) { tr.s = tr.maxS; tr.dir = -1; tr.dwell = 3.0; tr.lastStopIdx = -1; }
        }
      }
      const laneOff = tr.dir > 0 ? 1.7 : -1.7;
      for (let ci = 0; ci < tr.carMeshes.length; ci++) {
        const sc = tr.s - tr.dir * (ci - (tr.carMeshes.length - 1) * 0.5) * 12.1;
        const sm = this._sampleRalsAt(sc);
        const cm = tr.carMeshes[ci];
        cm.position.set(sm.x + sm.nx * laneOff, sm.y + 0.16, sm.z + sm.nz * laneOff);
        cm.rotation.y = -Math.atan2(sm.tz * tr.dir, sm.tx * tr.dir);
      }
    }
    this._updatePortFreightTrain(stepDt);
    this._updateBayAndWindAnimations(stepDt);
  }

  /**
   * Constrói o grande estádio escandinavo TOLIV NATIONALARENA (atrás de #21465 · Ledig Lokal — Kronan Space):
   * - Fachada elíptica vazada em ripas de madeira nórdica (larch) + anéis metálicos escovados + saguão envidraçado iluminado
   * - Arquibancadas contínuas em 2 anéis (azul real e dourado de Toliv), placas LED, 2 telões suspensos e traves 3D
   * - Gramado FIFA texturizado com faixas de corte e marcações oficiais visível pela abertura oval da cobertura
   * - Cobertura translúcida em balanço sustentada por 2 grandes arcos metálicos treliçados + holofotes noturnos
   * - Esplanada de torcedores (Arenatorget), avenida de acesso e amplo estacionamento pavimentado com ~150 carros e 10 ônibus!
   */
  _buildStadium3D() {
    this._stadiumGeo = EmelleGeo.buildStadiumGeometry();
    if (!this._stadiumGeo) return;
    const sg = this._stadiumGeo;

    this._stadiumGroup = new THREE.Group();
    this._stadiumLamps = [];
    this._stadiumTrees = [];

    // 1. Textura procedural do Gramado Oficial FIFA (faixas de grama aparada + marcações brancas nítidas!)
    const pitchCanvas = document.createElement('canvas');
    pitchCanvas.width = 512;
    pitchCanvas.height = 320;
    const pctx = pitchCanvas.getContext('2d');
    const stripes = 14;
    const sw = pitchCanvas.width / stripes;
    for (let i = 0; i < stripes; i++) {
      pctx.fillStyle = i % 2 === 0 ? '#2f964e' : '#39a85a';
      pctx.fillRect(i * sw, 0, sw + 1, pitchCanvas.height);
    }
    pctx.strokeStyle = 'rgba(255,255,255,0.92)';
    pctx.lineWidth = 3;
    const pad = 16;
    const pw = pitchCanvas.width - pad * 2;
    const ph = pitchCanvas.height - pad * 2;
    pctx.strokeRect(pad, pad, pw, ph);
    // Meio-campo e círculo central
    pctx.beginPath();
    pctx.moveTo(pitchCanvas.width / 2, pad);
    pctx.lineTo(pitchCanvas.width / 2, pitchCanvas.height - pad);
    pctx.stroke();
    pctx.beginPath();
    pctx.arc(pitchCanvas.width / 2, pitchCanvas.height / 2, 42, 0, Math.PI * 2);
    pctx.stroke();
    pctx.fillStyle = '#ffffff';
    pctx.beginPath();
    pctx.arc(pitchCanvas.width / 2, pitchCanvas.height / 2, 3.5, 0, Math.PI * 2);
    pctx.fill();
    // Grandes áreas, pequenas áreas e marcas do pênalti
    const boxW = 74, boxH = 166, sixW = 26, sixH = 82;
    pctx.strokeRect(pad, (pitchCanvas.height - boxH) / 2, boxW, boxH);
    pctx.strokeRect(pitchCanvas.width - pad - boxW, (pitchCanvas.height - boxH) / 2, boxW, boxH);
    pctx.strokeRect(pad, (pitchCanvas.height - sixH) / 2, sixW, sixH);
    pctx.strokeRect(pitchCanvas.width - pad - sixW, (pitchCanvas.height - sixH) / 2, sixW, sixH);
    pctx.beginPath(); pctx.arc(pad + 52, pitchCanvas.height / 2, 32, -0.78, 0.78); pctx.stroke();
    pctx.beginPath(); pctx.arc(pitchCanvas.width - pad - 52, pitchCanvas.height / 2, 32, Math.PI - 0.78, Math.PI + 0.78); pctx.stroke();

    const pitchTex = new THREE.CanvasTexture(pitchCanvas);
    pitchTex.anisotropy = 4;

    // 2. Textura procedural do Amplo Estacionamento Escandinavo (asfalto, vias internas e faixas brancas de vagas!)
    const parkCanvas = document.createElement('canvas');
    parkCanvas.width = 512;
    parkCanvas.height = 512;
    const kctx = parkCanvas.getContext('2d');
    kctx.fillStyle = '#535861';
    kctx.fillRect(0, 0, 512, 512);
    // Ruído sutil de asfalto
    kctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let i = 0; i < 600; i++) {
      kctx.fillRect((i * 73) % 512, (i * 137) % 512, 2, 2);
    }
    // Corredores de circulação e fileiras duplas de vagas marcadas em branco
    kctx.strokeStyle = 'rgba(241,245,249,0.72)';
    kctx.lineWidth = 2;
    for (let row = 0; row < 4; row++) {
      const yMid = row * 128 + 64;
      kctx.beginPath(); kctx.moveTo(12, yMid); kctx.lineTo(500, yMid); kctx.stroke();
      for (let x = 20; x <= 492; x += 24) {
        kctx.beginPath(); kctx.moveTo(x, yMid - 34); kctx.lineTo(x, yMid + 34); kctx.stroke();
      }
    }
    const parkTex = new THREE.CanvasTexture(parkCanvas);
    parkTex.wrapS = parkTex.wrapT = THREE.RepeatWrapping;
    parkTex.repeat.set(3.2, 2.2);
    parkTex.anisotropy = 4;

    // Materiais arquitetônicos escandinavos
    const plazaMat = new THREE.MeshLambertMaterial({ color: 0xdcd6c8, map: this._quayDeckTex });
    const parkMat = new THREE.MeshLambertMaterial({ color: 0xc2c6cc, map: parkTex });
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0xc8c3b8, roughness: 0.72 });
    const nordicWoodMat = new THREE.MeshStandardMaterial({ color: 0xb88b58, roughness: 0.65, metalness: 0.05 });
    const brushedSteelMat = new THREE.MeshStandardMaterial({ color: 0xd0d6dc, metalness: 0.58, roughness: 0.30 });
    const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.38 });
    const roofHaloMat = new THREE.MeshStandardMaterial({
      color: 0xe2eef7,
      roughness: 0.22,
      metalness: 0.18,
      transparent: true,
      opacity: 0.76,
      side: THREE.DoubleSide
    });
    const standBlueMat = new THREE.MeshLambertMaterial({ color: 0x1e3a8a });
    const standGoldMat = new THREE.MeshLambertMaterial({ color: 0xd9a420 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x1e3a5f,
      roughness: 0.16,
      metalness: 0.42,
      transparent: true,
      opacity: 0.65
    });
    this._stadiumGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: new THREE.Color(0xfbbf24),
      emissiveIntensity: 0.45,
      roughness: 0.4
    });
    this._stadiumFloodMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfffbeb),
      emissiveIntensity: 0.85,
      roughness: 0.2
    });
    const pitchMat = new THREE.MeshLambertMaterial({ map: pitchTex });
    const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const lawnIslandMat = new THREE.MeshLambertMaterial({ color: 0x5c8b49 });

    // Helper para gerar THREE.Shape de retângulo arredondado no plano local (X = along, Y = -across => após rotateX(-PI/2): Z = +across!)
    const makeRoundedShape = (a0, a1, c0, c1, rad) => {
      const sh = new THREE.Shape();
      const y0 = -c1, y1 = -c0;
      const r = Math.min(rad, (a1 - a0) * 0.45, (y1 - y0) * 0.45);
      sh.moveTo(a0 + r, y0);
      sh.lineTo(a1 - r, y0);
      sh.quadraticCurveTo(a1, y0, a1, y0 + r);
      sh.lineTo(a1, y1 - r);
      sh.quadraticCurveTo(a1, y1, a1 - r, y1);
      sh.lineTo(a0 + r, y1);
      sh.quadraticCurveTo(a0, y1, a0, y1 - r);
      sh.lineTo(a0, y0 + r);
      sh.quadraticCurveTo(a0, y0, a0 + r, y0);
      return sh;
    };
    const makeRoundedPath = (a0, a1, c0, c1, rad) => {
      const p = new THREE.Path();
      const y0 = -c1, y1 = -c0;
      const r = Math.min(rad, (a1 - a0) * 0.45, (y1 - y0) * 0.45);
      p.moveTo(a0 + r, y0);
      p.lineTo(a1 - r, y0);
      p.quadraticCurveTo(a1, y0, a1, y0 + r);
      p.lineTo(a1, y1 - r);
      p.quadraticCurveTo(a1, y1, a1 - r, y1);
      p.lineTo(a0 + r, y1);
      p.quadraticCurveTo(a0, y1, a0, y1 - r);
      p.lineTo(a0, y0 + r);
      p.quadraticCurveTo(a0, y0, a0 + r, y0);
      return p;
    };

    // Grupo local centrado em sg.center (2195, -1265), rotacionado por -sg.angle!
    const arena = new THREE.Group();
    arena.position.set(sg.center[0], 0, sg.center[1]);
    arena.rotation.y = -sg.angle;

    // ---- 1. ESPLANADA DE GRANITO (ARENATORGET) + ESTACIONAMENTO AMPLO + BOLSÃO DE ÔNIBUS ----
    const espGeo = new THREE.ExtrudeGeometry(makeRoundedShape(-86, 86, -71, 71, 24), { depth: 0.45, bevelEnabled: false });
    espGeo.rotateX(-Math.PI / 2);
    const espMesh = new THREE.Mesh(espGeo, plazaMat);
    espMesh.position.y = 0.08;
    arena.add(espMesh);

    const parkGeo = new THREE.ExtrudeGeometry(makeRoundedShape(-258, -94, -68, 62, 10), { depth: 0.34, bevelEnabled: false });
    parkGeo.rotateX(-Math.PI / 2);
    // Ajusta UVs planares limpas no estacionamento (escala de mundo)
    const pkPos = parkGeo.attributes.position;
    const pkUv = new Float32Array(pkPos.count * 2);
    for (let i = 0; i < pkPos.count; i++) {
      pkUv[i * 2] = (pkPos.getX(i) + 258) / 52;
      pkUv[i * 2 + 1] = (pkPos.getZ(i) + 68) / 56;
    }
    parkGeo.setAttribute('uv', new THREE.BufferAttribute(pkUv, 2));
    const parkMesh = new THREE.Mesh(parkGeo, parkMat);
    parkMesh.position.y = 0.06;
    arena.add(parkMesh);

    const busParkGeo = new THREE.ExtrudeGeometry(makeRoundedShape(-74, 74, -114, -76, 8), { depth: 0.34, bevelEnabled: false });
    busParkGeo.rotateX(-Math.PI / 2);
    const busParkMesh = new THREE.Mesh(busParkGeo, new THREE.MeshLambertMaterial({ color: 0x676d77 }));
    busParkMesh.position.y = 0.06;
    arena.add(busParkMesh);

    // Via pavimentada de acesso ligando o estacionamento e o estádio ao bairro próximo de #21465
    const accGeo = this._buildRibbonGeometry([sg.accessRoadLine], 10.5, 0.48, 0, true);
    this._stadiumGroup.add(new THREE.Mesh(accGeo, this.roadsMat));

    // ---- 2. GRAMADO OFICIAL FIFA + TRAVES 3D + BANCOS DE RESERVA + PLACAS LED ----
    const pitchMesh = new THREE.Mesh(new THREE.PlaneGeometry(66, 43), pitchMat);
    pitchMesh.rotation.x = -Math.PI / 2;
    pitchMesh.position.y = 0.65;
    arena.add(pitchMesh);

    // Moldura verde externa do campo (área técnica / aquecimento)
    const apronMesh = new THREE.Mesh(new THREE.PlaneGeometry(82, 56), new THREE.MeshLambertMaterial({ color: 0x2a7d43 }));
    apronMesh.rotation.x = -Math.PI / 2;
    apronMesh.position.y = 0.60;
    arena.add(apronMesh);

    // 2 Traves brancas 3D com redes
    const netMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32, side: THREE.DoubleSide });
    for (const sx of [-1, 1]) {
      const gx = sx * 31.2;
      const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 5.2), whiteMat);
      crossBar.position.set(gx, 2.35, 0);
      arena.add(crossBar);
      for (const sz of [-2.55, 2.55]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.75, 0.2), whiteMat);
        post.position.set(gx, 1.5, sz);
        arena.add(post);
      }
      const net = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.7, 5.1), netMat);
      net.position.set(gx + sx * 0.85, 1.5, 0);
      arena.add(net);
    }

    // Placas publicitárias LED ao redor do campo
    const ledAdMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: new THREE.Color(0x38bdf8), emissiveIntensity: 0.65 });
    for (const sz of [-24.5, 24.5]) {
      const ad = new THREE.Mesh(new THREE.BoxGeometry(66, 0.95, 0.35), ledAdMat);
      ad.position.set(0, 1.05, sz);
      arena.add(ad);
    }
    for (const sx of [-35.5, 35.5]) {
      const ad = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.95, 44), ledAdMat);
      ad.position.set(sx, 1.05, 0);
      arena.add(ad);
    }

    // ---- 3. ARQUIBANCADAS CONTÍNUAS EM 2 ANÉIS (AZUL REAL & DOURADO DE TOLIV!) ----
    const addBowlTier = (inA, inC, outA, outC, rIn, rOut, yBot, h, mat) => {
      const sh = makeRoundedShape(-outA, outA, -outC, outC, rOut);
      sh.holes.push(makeRoundedPath(-inA, inA, -inC, inC, rIn));
      const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat);
      m.position.y = yBot;
      arena.add(m);
    };
    // Anel inferior escalonado (4 degraus azuis + faixa dourada de camarotes VIP!)
    addBowlTier(40, 27, 46, 33, 8, 12, 0.6, 2.2, standBlueMat);
    addBowlTier(45, 32, 52, 39, 11, 15, 2.8, 2.6, standBlueMat);
    addBowlTier(51, 38, 57, 44, 14, 18, 5.4, 2.8, standBlueMat);
    // Anel intermediário de camarotes envidraçados & faixa dourada
    addBowlTier(56, 43, 62, 49, 17, 21, 8.2, 2.4, standGoldMat);
    // Anel superior de arquibancadas (2 grandes degraus)
    addBowlTier(55, 42, 64, 51, 16, 23, 10.6, 4.2, standBlueMat);
    addBowlTier(62, 49, 69.5, 56, 21, 26, 14.8, 4.8, standBlueMat);

    // 2 Telões Jumbotron suspensos nas cabeceiras norte e sul sob a cobertura
    for (const sx of [-42, 42]) {
      const scr = new THREE.Mesh(new THREE.BoxGeometry(0.9, 4.6, 14.5), this._stadiumFloodMat);
      scr.position.set(sx, 17.5, 0);
      arena.add(scr);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.2, 15.2), darkSteelMat);
      frame.position.set(sx + (sx > 0 ? 0.45 : -0.45), 17.5, 0);
      arena.add(frame);
    }

    // ---- 4. FACHADA ESCANDINAVA CURVA (CONCRETO + VIDRO ILUMINADO + RIPADO DE MADEIRA NÓRDICA + ANÉIS DE AÇO!) ----
    // Base / saguão térreo de acesso em concreto e vidro quente iluminado (y = 0.5..6.0)
    addBowlTier(69, 55, 71.2, 57.2, 26, 27.5, 0.5, 5.4, concreteMat);
    // Parede contínua envidraçada iluminada atrás do ripado nórdico (y = 5.6..21.2)
    addBowlTier(69.5, 55.5, 70.6, 56.6, 26.5, 27.2, 5.6, 15.6, this._stadiumGlowMat);
    addBowlTier(70.5, 56.5, 71.3, 57.3, 27.1, 27.6, 5.6, 15.6, glassMat);

    // 3 Anéis horizontais metálicos escovados abraçando a fachada
    for (const bandY of [5.8, 13.4, 21.1]) {
      addBowlTier(70.6, 56.6, 72.5, 58.5, 27.2, 28.4, bandY, 0.85, brushedSteelMat);
    }

    // Ripado vertical escandinavo em madeira nórdica (InstancedMesh ao longo de todo o perímetro curvo!)
    const perimeterPts = makeRoundedShape(-72.1, 72.1, -58.1, 58.1, 28.2).getSpacedPoints(132);
    const slatGeo = new THREE.BoxGeometry(0.75, 15.2, 1.35);
    const slatInst = new THREE.InstancedMesh(slatGeo, nordicWoodMat, perimeterPts.length);
    const dum = new THREE.Object3D();
    for (let i = 0; i < perimeterPts.length; i++) {
      const p = perimeterPts[i];
      const pNext = perimeterPts[(i + 1) % perimeterPts.length];
      const dx = pNext.x - p.x, dz = -(pNext.y - p.y);
      dum.position.set(p.x, 13.5, -p.y);
      dum.rotation.set(0, -Math.atan2(dz, dx), 0);
      dum.scale.set(1, 1, 1);
      dum.updateMatrix();
      slatInst.setMatrixAt(i, dum.matrix);
    }
    slatInst.instanceMatrix.needsUpdate = true;
    arena.add(slatInst);

    // ---- 5. COBERTURA EM BALANÇO + HALO TRANSLÚCIDO + 2 GRANDES ARCOS METÁLICOS TRELIÇADOS + HOLOFOTES ----
    // Anel externo sólido metálico escovado (74.5 x 60.5 -> 52 x 39)
    addBowlTier(52, 39, 74.8, 60.8, 18, 29.5, 21.6, 1.55, brushedSteelMat);
    // Anel interno translúcido de policarbonato em balanço sobre o campo (52 x 39 -> 38 x 26)
    addBowlTier(38, 26, 52.5, 39.5, 12, 18.2, 22.1, 0.42, roofHaloMat);
    // Faixa contínua de holofotes LED na borda interna da cobertura (brilha forte no modo Noturno!)
    addBowlTier(37.6, 25.6, 38.6, 26.6, 11.8, 12.2, 21.6, 0.55, this._stadiumFloodMat);

    // Dois grandes arcos metálicos estruturais nórdicos vencendo os 148u de ponta a ponta!
    const archSegs = 18;
    const archSpan = 148;
    const archRise = 11.5;
    for (const az of [-28, 28]) {
      for (let k = 0; k < archSegs; k++) {
        const t0 = k / archSegs, t1 = (k + 1) / archSegs;
        const x0 = (t0 - 0.5) * archSpan, x1 = (t1 - 0.5) * archSpan;
        const y0 = 22.8 + Math.sin(t0 * Math.PI) * archRise;
        const y1 = 22.8 + Math.sin(t1 * Math.PI) * archRise;
        const dx = x1 - x0, dy = y1 - y0, sl = Math.hypot(dx, dy);
        const beam = new THREE.Mesh(new THREE.BoxGeometry(sl + 0.5, 1.35, 1.25), brushedSteelMat);
        beam.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, az);
        beam.rotation.z = Math.atan2(dy, dx);
        arena.add(beam);
        if (k > 0 && k < archSegs && k % 2 === 0) {
          const hDrop = y0 - 22.2;
          if (hDrop > 0.6) {
            const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.32, hDrop, 0.32), darkSteelMat);
            hanger.position.set(x0, 22.2 + hDrop * 0.5, az);
            arena.add(hanger);
          }
        }
      }
    }

    // 4 Pavilhões de bilheteria e 6 mastros com bandeiras azul/dourado de Toliv na esplanada
    const tolivBlueMat = new THREE.MeshBasicMaterial({ color: 0x0c4a6e, side: THREE.DoubleSide });
    const tolivGoldMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide });
    for (const [fx, fz] of [[-80, -34], [-80, -18], [-80, 18], [-80, 34], [80, -24], [80, 24]]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 11, 6), brushedSteelMat);
      pole.position.set(fx, 5.8, fz);
      arena.add(pole);
      const fl = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.2), tolivBlueMat);
      fl.position.set(fx + 1.8, 9.8, fz);
      arena.add(fl);
      const flC = new THREE.Mesh(new THREE.PlaneGeometry(3.64, 0.42), tolivGoldMat);
      flC.position.set(fx + 1.8, 9.8, fz + 0.04);
      arena.add(flC);
    }

    // ---- 6. ILHAS ARBORIZADAS, POSTES E ~150 CARROS + 10 ÔNIBUS NO ESTACIONAMENTO (INSTANCED MESH!) ----
    for (const rOff of [-31, 7, 45]) {
      const isl = new THREE.Mesh(new THREE.BoxGeometry(132, 0.45, 4.4), lawnIslandMat);
      isl.position.set(-176, 0.45, rOff);
      arena.add(isl);
      for (let tx = -234; tx <= -118; tx += 22) {
        const wt = sg.toWorld(tx, rOff);
        this._stadiumTrees.push({ x: wt[0], z: wt[1], scale: 0.78 + ((Math.abs(tx) % 5) * 0.07) });
      }
      for (let lx = -226; lx <= -126; lx += 34) {
        const wl = sg.toWorld(lx, rOff);
        this._stadiumLamps.push({ x: wl[0], y: 0.55, z: wl[1] });
      }
    }
    // Postes ao redor da esplanada do estádio
    for (const [lx, lz] of [[-82, -52], [-82, 0], [-82, 52], [0, -68], [0, 68], [82, -50], [82, 50]]) {
      const wl = sg.toWorld(lx, lz);
      this._stadiumLamps.push({ x: wl[0], y: 0.55, z: wl[1] });
    }

    // Carros nórdicos estacionados em fileiras organizadas (InstancedMesh = apenas 2 draw calls!)
    const carCoords = [];
    let cSeed = 88421;
    const cRand = () => { cSeed = (cSeed * 1664525 + 1013904223) >>> 0; return cSeed / 4294967296; };
    const carRows = [-54, -42, -16, -4, 22, 34, 54];
    for (const rz of carRows) {
      for (let cx = -246; cx <= -106; cx += 6.2) {
        if (cRand() < 0.58) {
          carCoords.push({ x: cx + (cRand() - 0.5) * 0.5, z: rz + (cRand() - 0.5) * 0.5, dir: cRand() < 0.5 ? 0 : Math.PI });
        }
      }
    }
    if (carCoords.length > 0) {
      const carPalette = [
        new THREE.Color(0xdbe2ea), // Prata nórdico
        new THREE.Color(0x334155), // Cinza grafite
        new THREE.Color(0x1e3a5f), // Azul marinho
        new THREE.Color(0xf8fafc), // Branco pérola
        new THREE.Color(0x7f1d1d), // Vinho escuro
        new THREE.Color(0x2e4c3d)  // Verde pinho
      ];
      const cBodyGeo = new THREE.BoxGeometry(2.1, 0.85, 4.2);
      const cTopGeo = new THREE.BoxGeometry(1.75, 0.62, 2.25);
      const cBodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.35 });
      const cTopMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.2, metalness: 0.45 });
      const bodyInst = new THREE.InstancedMesh(cBodyGeo, cBodyMat, carCoords.length);
      const topInst = new THREE.InstancedMesh(cTopGeo, cTopMat, carCoords.length);
      for (let i = 0; i < carCoords.length; i++) {
        const cc = carCoords[i];
        dum.position.set(cc.x, 0.82, cc.z);
        dum.rotation.set(0, cc.dir, 0);
        dum.scale.set(1, 1, 1);
        dum.updateMatrix();
        bodyInst.setMatrixAt(i, dum.matrix);
        bodyInst.setColorAt(i, carPalette[i % carPalette.length]);

        dum.position.set(cc.x, 1.48, cc.z - (cc.dir === 0 ? 0.2 : -0.2));
        dum.updateMatrix();
        topInst.setMatrixAt(i, dum.matrix);
      }
      bodyInst.instanceMatrix.needsUpdate = true;
      if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
      topInst.instanceMatrix.needsUpdate = true;
      arena.add(bodyInst);
      arena.add(topInst);
    }

    // 10 Ônibus fretados de torcedores e delegações no bolsão norte
    const busMatA = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35 });
    const busMatB = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.38 });
    for (let bi = 0; bi < 10; bi++) {
      const bx = -58 + bi * 13;
      const bus = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.8, 11.2), bi % 2 === 0 ? busMatA : busMatB);
      bus.position.set(bx, 1.8, -95);
      arena.add(bus);
    }

    this._stadiumGroup.add(arena);
    this.scene.add(this._stadiumGroup);
  }

  /**
   * Constrói o AEROPORTO INTERNACIONAL DE EMELLE (EME — Emelle Internationella Flygplats) no lado oeste de Västermalm:
   * - Pista 09/27 (2,46 km) com pintura ICAO real + luzes de pista/cabeceira noturnas + taxiways com linha guia amarela
   * - Terminal Internacional Escandinavo (Arlanda/Landvetter): cobertura metálica ondulada com forro em madeira nórdica,
   *   fachada envidraçada iluminada, Pir A & Pir B com 8 pontes de embarque (fingers) e 6 aviões comerciais estacionados
   * - Torre de Controle Escandinava de 86 m com cabine panorâmica 360° e radome de radar
   * - 3 Hangares de Manutenção arqueados (Toliv Technics) com portas abertas e jatos em revisão
   * - 4 Galpões de Logística & Carga Aérea (Emelle Cargo City) com docas, carretas, 2 cargueiros, 6 tanques de combustível e bombeiros
   * - Edifício-garagem P-Hus + amplo estacionamento + rodovias expressas ligando a Road[2] e Road[5] + 1 jato comercial animado!
   */
  _buildAirport3D() {
    this._airportGeo = EmelleGeo.buildAirportGeometry();
    if (!this._airportGeo) return;
    const ag = this._airportGeo;

    this._airportGroup = new THREE.Group();
    this._airportLamps = [];
    this._airportTrees = [];

    // 1. Textura procedural ICAO da Pista 09/27 (1024 x 128)
    const rwCanvas = document.createElement('canvas');
    rwCanvas.width = 1024;
    rwCanvas.height = 128;
    const rctx = rwCanvas.getContext('2d');
    rctx.fillStyle = '#363c46';
    rctx.fillRect(0, 0, 1024, 128);
    // Marcas sutis de borracha na zona de toque
    const grdL = rctx.createLinearGradient(80, 0, 260, 0);
    grdL.addColorStop(0, 'rgba(15,18,24,0.0)');
    grdL.addColorStop(0.45, 'rgba(15,18,24,0.42)');
    grdL.addColorStop(1, 'rgba(15,18,24,0.0)');
    rctx.fillStyle = grdL;
    rctx.fillRect(80, 22, 180, 84);
    const grdR = rctx.createLinearGradient(764, 0, 944, 0);
    grdR.addColorStop(0, 'rgba(15,18,24,0.0)');
    grdR.addColorStop(0.55, 'rgba(15,18,24,0.42)');
    grdR.addColorStop(1, 'rgba(15,18,24,0.0)');
    rctx.fillStyle = grdR;
    rctx.fillRect(764, 22, 180, 84);

    // Linhas laterais contínuas + eixo central tracejado
    rctx.fillStyle = 'rgba(248,250,252,0.92)';
    rctx.fillRect(6, 7, 1012, 3);
    rctx.fillRect(6, 118, 1012, 3);
    for (let x = 110; x < 900; x += 44) rctx.fillRect(x, 61, 24, 5);
    // Cabeceiras (piano keys) + blocos de mira (aiming points) + números 09 e 27
    for (const endX of [14, 976]) {
      for (let y = 16; y <= 104; y += 11) rctx.fillRect(endX, y, 34, 6);
    }
    for (const aimX of [136, 848]) {
      rctx.fillRect(aimX, 24, 40, 14);
      rctx.fillRect(aimX, 90, 40, 14);
    }
    rctx.font = 'bold 34px sans-serif';
    rctx.textAlign = 'center';
    rctx.textBaseline = 'middle';
    rctx.save(); rctx.translate(78, 64); rctx.rotate(Math.PI / 2); rctx.fillText('09', 0, 0); rctx.restore();
    rctx.save(); rctx.translate(946, 64); rctx.rotate(-Math.PI / 2); rctx.fillText('27', 0, 0); rctx.restore();

    const runwayTex = new THREE.CanvasTexture(rwCanvas);
    runwayTex.anisotropy = 4;

    // 2. Textura procedural do estacionamento do aeroporto
    const pkCanvas = document.createElement('canvas');
    pkCanvas.width = 256; pkCanvas.height = 256;
    const pctx = pkCanvas.getContext('2d');
    pctx.fillStyle = '#505660'; pctx.fillRect(0, 0, 256, 256);
    pctx.strokeStyle = 'rgba(241,245,249,0.68)'; pctx.lineWidth = 1.6;
    for (let r = 0; r < 4; r++) {
      const ym = r * 64 + 32;
      pctx.beginPath(); pctx.moveTo(8, ym); pctx.lineTo(248, ym); pctx.stroke();
      for (let x = 12; x <= 244; x += 16) {
        pctx.beginPath(); pctx.moveTo(x, ym - 18); pctx.lineTo(x, ym + 18); pctx.stroke();
      }
    }
    const pkTex = new THREE.CanvasTexture(pkCanvas);
    pkTex.wrapS = pkTex.wrapT = THREE.RepeatWrapping;
    pkTex.repeat.set(3.2, 2.0);

    // Materiais nórdicos
    const grassFieldMat = new THREE.MeshLambertMaterial({ color: 0x6f9656 });
    const apronMat = new THREE.MeshLambertMaterial({ color: 0xd0ccc2, map: this._quayDeckTex });
    const taxiMat = new THREE.MeshLambertMaterial({ color: 0x606670 });
    const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const brushedSilverMat = new THREE.MeshStandardMaterial({ color: 0xd4dae0, metalness: 0.62, roughness: 0.28 });
    const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x2a3442, metalness: 0.58, roughness: 0.36 });
    const nordicWoodMat = new THREE.MeshStandardMaterial({ color: 0xc2935c, roughness: 0.62, metalness: 0.05 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0xcbc6bc, roughness: 0.72 });
    const warehouseMat = new THREE.MeshStandardMaterial({ color: 0x7a8694, roughness: 0.58, metalness: 0.25 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.14, metalness: 0.45, transparent: true, opacity: 0.66 });
    const skylightMat = new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: 0.18, metalness: 0.25, transparent: true, opacity: 0.64 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.36 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.48 });

    this._airportWarmGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7, emissive: new THREE.Color(0xfbbf24), emissiveIntensity: 0.48, roughness: 0.35
    });
    this._airportRunwayLightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, emissive: new THREE.Color(0xfef9c3), emissiveIntensity: 0.9
    });
    this._airportTaxiLightMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8, emissive: new THREE.Color(0x0ea5e9), emissiveIntensity: 0.85
    });
    this._airportBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xef4444, emissive: new THREE.Color(0xef4444), emissiveIntensity: 1.6
    });

    // Grupo local centrado em ag.center (-3250, -40)
    const ap = new THREE.Group();
    ap.position.set(ag.center[0], 0, ag.center[1]);

    // ---- 1. GRAMADO OPERACIONAL, PISTA 09/27, TAXIWAYS, PÁTIOS E RODOVIAS DE ACESSO ----
    const fieldMesh = new THREE.Mesh(new THREE.BoxGeometry(1640, 0.22, 630), grassFieldMat);
    fieldMesh.position.set(0, 0.05, -10);
    ap.add(fieldMesh);

    const runwayMesh = new THREE.Mesh(new THREE.PlaneGeometry(1540, 34), new THREE.MeshLambertMaterial({ map: runwayTex }));
    runwayMesh.rotation.x = -Math.PI / 2;
    runwayMesh.position.set(0, 0.32, -255);
    ap.add(runwayMesh);

    // Taxiway paralela A + 5 saídas + linha guia amarela
    const twMain = new THREE.Mesh(new THREE.BoxGeometry(1540, 0.26, 16), taxiMat);
    twMain.position.set(0, 0.16, -170);
    ap.add(twMain);
    const twYellow = new THREE.Mesh(new THREE.BoxGeometry(1520, 0.05, 0.55), yellowLineMat);
    twYellow.position.set(0, 0.31, -170);
    ap.add(twYellow);
    for (const cx of [-749, -351, -21, 349, 749]) {
      const conn = new THREE.Mesh(new THREE.BoxGeometry(18, 0.26, 72), taxiMat);
      conn.position.set(cx, 0.16, -206);
      ap.add(conn);
      const cy = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.05, 70), yellowLineMat);
      cy.position.set(cx, 0.31, -206);
      ap.add(cy);
    }

    // Pátios de concreto (Terminal + Hangares + Carga)
    const addFlatSlab = (x0, x1, z0, z1, y, h, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h, z1 - z0), mat);
      m.position.set((x0 + x1) * 0.5, y, (z0 + z1) * 0.5);
      ap.add(m);
    };
    addFlatSlab(-240, 220, -164, 58, 0.18, 0.28, apronMat);
    addFlatSlab(-630, -240, -164, 48, 0.18, 0.28, apronMat);
    addFlatSlab(220, 620, -164, 40, 0.18, 0.28, apronMat);
    addFlatSlab(-22, 168, 162, 268, 0.18, 0.28, new THREE.MeshLambertMaterial({ color: 0xc2c6cc, map: pkTex }));
    addFlatSlab(245, 520, 100, 230, 0.17, 0.26, taxiMat);
    addFlatSlab(538, 636, 48, 128, 0.22, 0.34, concreteMat);

    // Rodovias expressas ligando o aeroporto a Road[2] (Västermalm) e Road[5] (Noroeste)
    const apRoadsGeo = this._buildRibbonGeometry([ag.accessSouthRoad, ag.accessCargoNorthRoad, ag.perimeterRoadLine], 12.0, 0.48, 0, true);
    this._airportGroup.add(new THREE.Mesh(apRoadsGeo, this.roadsMat));

    // Balizamento luminoso da Pista 09/27 (luzes brancas de borda) + luzes azuis da Taxiway A (InstancedMesh!)
    const dum = new THREE.Object3D();
    const bulbGeo = new THREE.SphereGeometry(0.45, 6, 5);
    const rwLightPts = [];
    for (let lx = -760; lx <= 760; lx += 38) {
      rwLightPts.push([lx, -273.5], [lx, -236.5]);
    }
    const rwLInst = new THREE.InstancedMesh(bulbGeo, this._airportRunwayLightMat, rwLightPts.length);
    for (let i = 0; i < rwLightPts.length; i++) {
      dum.position.set(rwLightPts[i][0], 0.72, rwLightPts[i][1]);
      dum.rotation.set(0, 0, 0); dum.scale.set(1, 1, 1); dum.updateMatrix();
      rwLInst.setMatrixAt(i, dum.matrix);
    }
    rwLInst.instanceMatrix.needsUpdate = true;
    ap.add(rwLInst);

    const twLightPts = [];
    for (let lx = -750; lx <= 750; lx += 44) twLightPts.push([lx, -179.2], [lx, -160.8]);
    const twLInst = new THREE.InstancedMesh(bulbGeo, this._airportTaxiLightMat, twLightPts.length);
    for (let i = 0; i < twLightPts.length; i++) {
      dum.position.set(twLightPts[i][0], 0.65, twLightPts[i][1]);
      dum.updateMatrix();
      twLInst.setMatrixAt(i, dum.matrix);
    }
    twLInst.instanceMatrix.needsUpdate = true;
    ap.add(twLInst);

    // ---- 2. TERMINAL INTERNACIONAL ESCANDINAVO (ARLANDA / LANDVETTER) + PIR A & PIR B + 8 FINGERS ----
    // Saguão principal (x: -165..55 => w=220, z: 58..126 => d=68)
    const termX = -55, termZ = 92;
    const tCore = new THREE.Mesh(new THREE.BoxGeometry(210, 14.5, 60), this._airportWarmGlowMat);
    tCore.position.set(termX, 7.6, termZ); ap.add(tCore);
    const tGlass = new THREE.Mesh(new THREE.BoxGeometry(218, 15.6, 66), glassMat);
    tGlass.position.set(termX, 8.1, termZ); ap.add(tGlass);
    // Montantes metálicos verticais na fachada envidraçada
    for (let mx = -160; mx <= 50; mx += 10) {
      for (const mz of [58.8, 125.2]) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.45, 15.6, 0.45), darkSteelMat);
        m.position.set(mx, 8.1, mz); ap.add(m);
      }
    }
    // Grande cobertura nórdica curva em balanço (alumínio escovado em cima + forro quente de madeira nórdica embaixo!)
    const roofW = 232, roofD = 76;
    const roofWoodSoffit = new THREE.Mesh(new THREE.BoxGeometry(roofW, 0.55, roofD), nordicWoodMat);
    roofWoodSoffit.position.set(termX, 16.0, termZ); ap.add(roofWoodSoffit);
    const roofTop = new THREE.Mesh(new THREE.BoxGeometry(roofW + 2, 1.45, roofD + 2), brushedSilverMat);
    roofTop.position.set(termX, 16.95, termZ); ap.add(roofTop);
    // Onda escultural / claraboia longitudinal no topo do terminal
    const roofWave = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, roofW - 14, 14, 1, false, 0, Math.PI), brushedSilverMat);
    roofWave.rotation.z = Math.PI / 2;
    roofWave.scale.set(0.32, 1, 1.45);
    roofWave.position.set(termX, 17.5, termZ); ap.add(roofWave);
    const skySpine = new THREE.Mesh(new THREE.BoxGeometry(roofW - 24, 0.65, 12), skylightMat);
    skySpine.position.set(termX, 20.9, termZ); ap.add(skySpine);

    // Marquise externa de embarque/desembarque (lado sul, voltada para a via expressa e P-Hus)
    const dropCan = new THREE.Mesh(new THREE.BoxGeometry(190, 0.85, 14), nordicWoodMat);
    dropCan.position.set(termX, 6.4, 132); ap.add(dropCan);
    const dropTop = new THREE.Mesh(new THREE.BoxGeometry(192, 0.45, 15), brushedSilverMat);
    dropTop.position.set(termX, 7.0, 132); ap.add(dropTop);
    for (let dx = -140; dx <= 30; dx += 24) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 6.2, 8), brushedSilverMat);
      col.position.set(dx, 3.2, 137); ap.add(col);
    }

    // Pir A (x = -128) & Pir B (x = +16) — píeres envidraçados com 8 pontes de embarque (fingers)!
    for (const px of [-128, 16]) {
      const pCore = new THREE.Mesh(new THREE.BoxGeometry(22, 9.2, 134), this._airportWarmGlowMat);
      pCore.position.set(px, 5.2, -7); ap.add(pCore);
      const pGlass = new THREE.Mesh(new THREE.BoxGeometry(27, 10.2, 138), glassMat);
      pGlass.position.set(px, 5.6, -7); ap.add(pGlass);
      const pRoof = new THREE.Mesh(new THREE.BoxGeometry(30, 1.1, 142), brushedSilverMat);
      pRoof.position.set(px, 11.2, -7); ap.add(pRoof);
      const pWood = new THREE.Mesh(new THREE.BoxGeometry(29.2, 0.35, 141), nordicWoodMat);
      pWood.position.set(px, 10.5, -7); ap.add(pWood);

      // 4 Fingers (pontes de embarque articuladas) saindo de cada píer (2 de cada lado!)
      for (const side of [-1, 1]) {
        for (const gz of [-52, -8]) {
          const bridge = new THREE.Mesh(new THREE.BoxGeometry(17, 2.5, 2.8), brushedSilverMat);
          bridge.position.set(px + side * 21, 5.2, gz); ap.add(bridge);
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 5.0, 6), darkSteelMat);
          leg.position.set(px + side * 27, 2.6, gz); ap.add(leg);
        }
      }
    }

    // ---- 3. TORRE DE CONTROLE ESCANDINAVA (FLYGLEDARTORNET — 54u / ~86 m!) ----
    const twX = 148, twZ = 36;
    const twBase = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 9.2, 10, 14), concreteMat);
    twBase.position.set(twX, 5.2, twZ); ap.add(twBase);
    const twShaft = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 5.8, 34, 14), whiteMat);
    twShaft.position.set(twX, 27.0, twZ); ap.add(twShaft);
    // Colarinho metálico + cabine panorâmica 360° inclinada (inverted frustum envidraçado + brilho interno)
    const twCollar = new THREE.Mesh(new THREE.CylinderGeometry(9.6, 5.2, 4.2, 16), brushedSilverMat);
    twCollar.position.set(twX, 45.2, twZ); ap.add(twCollar);
    const twCabCore = new THREE.Mesh(new THREE.CylinderGeometry(8.8, 7.6, 4.4, 16), this._airportWarmGlowMat);
    twCabCore.position.set(twX, 49.4, twZ); ap.add(twCabCore);
    const twCabGlass = new THREE.Mesh(new THREE.CylinderGeometry(10.2, 8.6, 4.8, 16), glassMat);
    twCabGlass.position.set(twX, 49.5, twZ); ap.add(twCabGlass);
    const twRoof = new THREE.Mesh(new THREE.CylinderGeometry(11.4, 10.6, 1.4, 16), brushedSilverMat);
    twRoof.position.set(twX, 52.5, twZ); ap.add(twRoof);
    const radome = new THREE.Mesh(new THREE.SphereGeometry(3.2, 12, 10), whiteMat);
    radome.position.set(twX, 56.0, twZ); ap.add(radome);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.85, 8, 6), this._airportBeaconMat);
    beacon.position.set(twX, 60.4, twZ); ap.add(beacon);

    // ---- 4. HELPER DE AERONAVES COMERCIAIS & CARGUEIROS (TOLIV AIR / NORDIC WINGS / TOLIV CARGO) ----
    const buildAirliner = (tailCol, accentCol, scale = 1.0) => {
      const g = new THREE.Group();
      const tailMat = new THREE.MeshStandardMaterial({ color: tailCol, roughness: 0.35, metalness: 0.2 });
      const accMat = new THREE.MeshStandardMaterial({ color: accentCol, roughness: 0.38 });
      // Fuselagem cilíndrica branca + nariz cônico + cone traseiro
      const fus = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 24, 12), whiteMat);
      fus.rotation.z = Math.PI / 2; fus.position.set(0, 3.8, 0); g.add(fus);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(2.0, 10, 8), whiteMat);
      nose.scale.set(2.1, 0.95, 0.95); nose.position.set(12.2, 3.7, 0); g.add(nose);
      const tailCone = new THREE.Mesh(new THREE.ConeGeometry(2.0, 7.5, 10), tailMat);
      tailCone.rotation.z = Math.PI / 2; tailCone.position.set(-15.5, 4.0, 0); g.add(tailCone);
      // Faixa da companhia aérea
      const band = new THREE.Mesh(new THREE.BoxGeometry(22, 0.65, 4.08), accMat);
      band.position.set(0, 3.6, 0); g.add(band);
      // Asas enflechadas + winglets + 2 turbinas sob as asas!
      for (const s of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.45, 14.5), brushedSilverMat);
        wing.position.set(0.5, 3.0, s * 8.2);
        wing.rotation.y = -s * 0.34;
        g.add(wing);
        const winglet = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.2, 0.25), tailMat);
        winglet.position.set(-1.8, 4.1, s * 15.0);
        g.add(winglet);
        const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.85, 3.6, 10), darkSteelMat);
        eng.rotation.z = Math.PI / 2; eng.position.set(2.2, 2.1, s * 5.8); g.add(eng);
        // Estabilizador horizontal
        const hStab = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.32, 5.2), brushedSilverMat);
        hStab.position.set(-15.2, 4.2, s * 3.0); hStab.rotation.y = -s * 0.3; g.add(hStab);
      }
      // Leme vertical colorido
      const vFin = new THREE.Mesh(new THREE.BoxGeometry(5.2, 6.2, 0.42), tailMat);
      vFin.position.set(-14.6, 7.4, 0); vFin.rotation.z = 0.28; g.add(vFin);
      g.scale.setScalar(scale);
      return g;
    };

    // 6 Aviões comerciais estacionados nos fingers dos Píeres A e B!
    const gatePlanes = [
      { x: -168, z: -52, rot: 0, tail: 0x0c4a6e, acc: 0xfacc15, sc: 1.05 },        // Toliv Air Widebody
      { x: -168, z: -8,  rot: 0, tail: 0x991b1b, acc: 0xe2e8f0, sc: 0.92 },        // Nordic Wings
      { x: -88,  z: -52, rot: Math.PI, tail: 0x1e3a8a, acc: 0x38bdf8, sc: 0.96 },  // Skandic Express
      { x: -24,  z: -8,  rot: 0, tail: 0x0c4a6e, acc: 0xfacc15, sc: 0.98 },        // Toliv Air
      { x: 56,   z: -52, rot: Math.PI, tail: 0x0c4a6e, acc: 0xfacc15, sc: 1.15 },  // Toliv Air Internacional
      { x: 56,   z: -8,  rot: Math.PI, tail: 0x1e3a8a, acc: 0x38bdf8, sc: 0.94 }   // Skandic Express
    ];
    for (const gp of gatePlanes) {
      const pl = buildAirliner(gp.tail, gp.acc, gp.sc);
      pl.position.set(gp.x, 0.32, gp.z);
      pl.rotation.y = gp.rot;
      ap.add(pl);
    }

    // ---- 5. 3 HANGARES DE MANUTENÇÃO ARQUEADOS (TOLIV TECHNICS — PÁTIO OESTE!) ----
    for (let hi = 0; hi < ag.hangars.length; hi++) {
      const h = ag.hangars[hi];
      const hg = new THREE.Group();
      hg.position.set(h.x, 0, h.z);
      const wallH = h.h * 0.66;
      // Paredes laterais + fundo (frente norte -Z aberta para entrada das aeronaves!)
      const backW = new THREE.Mesh(new THREE.BoxGeometry(h.w, wallH, 1.5), warehouseMat);
      backW.position.set(0, wallH * 0.5 + 0.3, h.d * 0.5 - 0.75); hg.add(backW);
      for (const s of [-1, 1]) {
        const sw = new THREE.Mesh(new THREE.BoxGeometry(1.5, wallH, h.d), warehouseMat);
        sw.position.set(s * (h.w * 0.5 - 0.75), wallH * 0.5 + 0.3, 0); hg.add(sw);
      }
      // Verga superior em madeira nórdica + grandes portas deslizantes parcialmente abertas
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(h.w + 1, 3.2, 1.8), nordicWoodMat);
      fascia.position.set(0, wallH - 1.2, -h.d * 0.5 + 0.8); hg.add(fascia);
      for (const s of [-1, 1]) {
        const door = new THREE.Mesh(new THREE.BoxGeometry(h.w * 0.24, wallH - 2.6, 1.0), darkSteelMat);
        door.position.set(s * (h.w * 0.37), (wallH - 2.6) * 0.5 + 0.3, -h.d * 0.5 + 0.6); hg.add(door);
      }
      // Iluminação quente interna do hangar
      const glow = new THREE.Mesh(new THREE.BoxGeometry(h.w - 8, 0.35, h.d - 8), this._airportWarmGlowMat);
      glow.position.set(0, wallH - 0.8, 0); hg.add(glow);
      // Cobertura arqueada cilíndrica em aço escovado (clássico hangar aeronáutico escandinavo!)
      const vault = new THREE.Mesh(new THREE.CylinderGeometry(h.w * 0.51, h.w * 0.51, h.d + 2, 16, 1, false, 0, Math.PI), brushedSilverMat);
      vault.rotation.x = Math.PI / 2;
      vault.scale.set(1, 1, 0.28);
      vault.position.set(0, wallH + 0.2, 0); hg.add(vault);
      ap.add(hg);
    }
    // 2 Jatos em manutenção no pátio dos hangares (1 saindo do Hangar 1 + 1 no pátio técnico!)
    const hPlane1 = buildAirliner(0x0c4a6e, 0xfacc15, 0.96);
    hPlane1.position.set(-555, 0.32, 32); hPlane1.rotation.y = Math.PI / 2; ap.add(hPlane1);
    const hPlane2 = buildAirliner(0x991b1b, 0xe2e8f0, 0.90);
    hPlane2.position.set(-438, 0.32, -32); hPlane2.rotation.y = 0.65; ap.add(hPlane2);

    // ---- 6. 4 GALPÕES DE LOGÍSTICA & CARGA AÉREA (EMELLE CARGO CITY) + CARGUEIROS + TANQUES + BOMBEIROS ----
    for (const w of ag.warehouses) {
      const wg = new THREE.Group();
      wg.position.set(w.x, 0, w.z);
      const box = new THREE.Mesh(new THREE.BoxGeometry(w.w, w.h, w.d), warehouseMat);
      box.position.y = w.h * 0.5 + 0.25; wg.add(box);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(w.w + 0.8, 1.4, w.d + 0.8), brushedSilverMat);
      trim.position.y = w.h + 0.3; wg.add(trim);
      // 3 Claraboias industriais no telhado + fileira de docas de carga (portões escuros voltados para o pátio de carretas!)
      for (const sx of [-28, 0, 28]) {
        const sk = new THREE.Mesh(new THREE.BoxGeometry(16, 1.3, w.d - 6), skylightMat);
        sk.position.set(sx, w.h + 1.1, 0); wg.add(sk);
      }
      const dockSide = w.z < 110 ? 1 : -1;
      for (let dx = -38; dx <= 38; dx += 11) {
        const dock = new THREE.Mesh(new THREE.BoxGeometry(5.2, 4.4, 0.6), darkSteelMat);
        dock.position.set(dx, 2.5, dockSide * (w.d * 0.5 + 0.1)); wg.add(dock);
      }
      ap.add(wg);
    }

    // 2 Grandes Cargueiros estacionados no pátio de carga (Toliv Cargo & NordPost Air)
    const cargo1 = buildAirliner(0xca8a04, 0x1e293b, 1.18);
    cargo1.position.set(335, 0.32, -44); cargo1.rotation.y = Math.PI / 2; ap.add(cargo1);
    const cargo2 = buildAirliner(0x1d4ed8, 0xfacc15, 1.12);
    cargo2.position.set(470, 0.32, -44); cargo2.rotation.y = Math.PI / 2; ap.add(cargo2);

    // 14 Carretas / caminhões de logística estacionados nas docas da Cargo City (proporcionais ao fator 0.72x!)
    const truckGeo = new THREE.BoxGeometry(2.2, 2.7, 9.8);
    const cabGeo = new THREE.BoxGeometry(2.1, 2.3, 2.6);
    const tInst = new THREE.InstancedMesh(truckGeo, whiteMat, 14);
    const cInst = new THREE.InstancedMesh(cabGeo, darkSteelMat, 14);
    for (let ti = 0; ti < 14; ti++) {
      const row = ti < 7 ? 0 : 1;
      const tx = 278 + (ti % 7) * 34;
      const tz = row === 0 ? 112 : 129;
      dum.position.set(tx, 1.7, tz); dum.rotation.set(0, 0, 0); dum.scale.set(1, 1, 1); dum.updateMatrix();
      tInst.setMatrixAt(ti, dum.matrix);
      dum.position.set(tx, 1.5, tz + (row === 0 ? 6.4 : -6.4)); dum.updateMatrix();
      cInst.setMatrixAt(ti, dum.matrix);
    }
    tInst.instanceMatrix.needsUpdate = true; cInst.instanceMatrix.needsUpdate = true;
    ap.add(tInst); ap.add(cInst);

    // Parque de Combustível (Fuel Farm — 6 tanques cilíndricos brancos + bacia de contenção)
    for (let rx = 0; rx < 3; rx++) {
      for (let rz = 0; rz < 2; rz++) {
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 10.5, 11.5, 18), whiteMat);
        tank.position.set(560 + rx * 28, 6.1, 72 + rz * 32); ap.add(tank);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(10.8, 10.8, 0.6, 18), brushedSilverMat);
        cap.position.set(560 + rx * 28, 12.0, 72 + rz * 32); ap.add(cap);
      }
    }

    // Quartel de Bombeiros do Aeroporto (Flygplatsbrandkår — vermelho com 3 caminhões amarelos!)
    const fireB = new THREE.Mesh(new THREE.BoxGeometry(50, 9.2, 32), redMat);
    fireB.position.set(207, 4.9, -122); ap.add(fireB);
    const fireRoof = new THREE.Mesh(new THREE.BoxGeometry(52, 0.9, 34), brushedSilverMat);
    fireRoof.position.set(207, 9.9, -122); ap.add(fireRoof);
    const yellowTruckMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.35 });
    for (let fi = 0; fi < 3; fi++) {
      const ft = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.2, 9.5), yellowTruckMat);
      ft.position.set(192 + fi * 14, 1.9, -144); ap.add(ft);
    }

    // ---- 7. EDIFÍCIO-GARAGEM P-HUS (4 ANDARES COM RIPADO DE MADEIRA) + ESTACIONAMENTO + ÁRVORES & POSTES ----
    const garBody = new THREE.Mesh(new THREE.BoxGeometry(110, 12.2, 62), concreteMat);
    garBody.position.set(-90, 6.4, 193); ap.add(garBody);
    for (const fy of [3.2, 6.2, 9.2, 12.2]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(111.5, 0.9, 63.5), nordicWoodMat);
      band.position.set(-90, fy, 193); ap.add(band);
    }
    // ~90 carros estacionados no estacionamento aberto do aeroporto (InstancedMesh!)
    const apCars = [];
    let aSeed = 31907;
    const aRand = () => { aSeed = (aSeed * 1664525 + 1013904223) >>> 0; return aSeed / 4294967296; };
    for (const rz of [174, 186, 206, 218, 238, 250]) {
      for (let cx = -12; cx <= 156; cx += 7.2) {
        if (aRand() < 0.62) apCars.push({ x: cx, z: rz, dir: aRand() < 0.5 ? 0 : Math.PI });
      }
    }
    if (apCars.length > 0) {
      const cPal = [new THREE.Color(0xdbe2ea), new THREE.Color(0x334155), new THREE.Color(0x1e3a5f), new THREE.Color(0xf8fafc), new THREE.Color(0x7f1d1d)];
      const cbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(2.1, 0.85, 4.2), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }), apCars.length);
      for (let i = 0; i < apCars.length; i++) {
        dum.position.set(apCars[i].x, 0.72, apCars[i].z); dum.rotation.set(0, apCars[i].dir, 0); dum.scale.set(1, 1, 1); dum.updateMatrix();
        cbInst.setMatrixAt(i, dum.matrix); cbInst.setColorAt(i, cPal[i % cPal.length]);
      }
      cbInst.instanceMatrix.needsUpdate = true;
      if (cbInst.instanceColor) cbInst.instanceColor.needsUpdate = true;
      ap.add(cbInst);
    }
    // Árvores e postes ao longo da alameda do terminal e estacionamento
    for (let lx = -160; lx <= 160; lx += 32) {
      const wp = ag.toWorld(lx, 152);
      this._airportLamps.push({ x: wp[0], y: 0.55, z: wp[1] });
      if (Math.abs(lx + 55) > 22) {
        const wt = ag.toWorld(lx, 155);
        this._airportTrees.push({ x: wt[0], z: wt[1], scale: 0.82 });
      }
    }

    // ---- 8. 1 JATO COMERCIAL ANIMADO (TOLIV AIR) DECOLANDO E POUSANDO EM CICLO SUAVE NA PISTA 09/27! ----
    this._airportFlyingJet = buildAirliner(0x0c4a6e, 0xfacc15, 1.05);
    this._airportJetPhase = 0;
    ap.add(this._airportFlyingJet);
    ap.scale.setScalar(ag.scale || 0.72);
    this._airportLocalGroup = ap;

    this._airportGroup.add(ap);
    this.scene.add(this._airportGroup);
    this._updateAirportPlanes(0.016);
  }

  _updateAirportPlanes(dt) {
    if (!this._airportFlyingJet) return;
    const stepDt = Math.min(0.05, Math.max(0.001, dt));
    // Ciclo realista de 36s: aceleração na Pista 09/27 -> rotação & subida -> circuito ao longe -> aproximação final & pouso!
    this._airportJetPhase = (this._airportJetPhase + stepDt / 36.0) % 1.0;
    const p = this._airportJetPhase;
    const jet = this._airportFlyingJet;
    jet.rotation.order = 'YXZ';

    if (p < 0.28) {
      // Corrida de decolagem (x: -720 -> +120) com aceleração quadrática
      const t = p / 0.28;
      const x = -720 + 840 * (t * t);
      jet.position.set(x, 0.34, -255);
      jet.rotation.set(0, 0, t > 0.85 ? ((t - 0.85) / 0.15) * 0.22 : 0);
    } else if (p < 0.52) {
      // Subida graciosa rumo ao leste sobre a periferia oeste (x: +120 -> +1250, y: 0.34 -> 260)
      const t = (p - 0.28) / 0.24;
      const x = 120 + 1150 * t;
      const y = 0.34 + 260 * Math.pow(t, 1.35);
      jet.position.set(x, y, -255 - t * 90);
      jet.rotation.set(0, 0.08 * t, 0.22 * (1 - t * 0.35));
    } else if (p < 0.72) {
      // Circuito panorâmico largo ao norte para alinhar de volta à cabeceira 09
      const t = (p - 0.52) / 0.20;
      const ang = t * Math.PI;
      const x = -150 + Math.cos(ang) * 1420;
      const z = -345 - Math.sin(ang) * 760;
      const y = 260 - 70 * t;
      jet.position.set(x, y, z);
      jet.rotation.set(0, Math.atan2(-Math.cos(ang) * 760, -Math.sin(ang) * 1420), -0.04);
    } else if (p < 0.90) {
      // Rampa de aproximação final alinhada na Pista 09 (x: -1570 -> -580, y: 190 -> 0.34)
      const t = (p - 0.72) / 0.18;
      const x = -1570 + 990 * t;
      const y = 0.34 + 190 * Math.pow(1 - t, 1.25);
      jet.position.set(x, y, -255);
      jet.rotation.set(0, 0, t > 0.88 ? 0.06 : -0.09);
    } else {
      // Toque e desaceleração na pista antes de reposicionar para próxima decolagem
      const t = (p - 0.90) / 0.10;
      const ease = 1 - Math.pow(1 - t, 2);
      const x = -580 + 480 * ease;
      jet.position.set(x, 0.34, -255);
      jet.rotation.set(0, 0, 0);
    }
  }

  /**
   * Constrói os 5 complexos industriais periféricos de Emelle em 3D (100 fábricas & centros logísticos suecos):
   * - Pátios pavimentados, avenidas largas para carretas, ramal ferroviário de carga em Rälsporten + vagões
   * - Superestruturas fabris reais sobre os 100 edifícios (#24488..#24587): telhados dente-de-serra (sågtak),
   *   painéis solares (solceller), silos metálicos, chaminés gêmeas com faixas aeronáuticas (Kraftvärmeverk),
   *   lanternins de tijolo, docas de caminhão, carretas estacionadas e pilhas de contêineres!
   */
  _buildIndustrialParks3D(world) {
    this._industrialParksGeo = EmelleGeo.buildIndustrialParksGeometry();
    const ipg = this._industrialParksGeo;
    if (!ipg || !ipg.parks || !ipg.parks.length) return;

    if (this._industrialParksGroup) {
      this.scene.remove(this._industrialParksGroup);
    }
    this._industrialParksGroup = new THREE.Group();
    const g = this._industrialParksGroup;

    // Materiais industriais nórdicos
    const padMat = new THREE.MeshLambertMaterial({ color: 0xb9b6ae });
    const yardMat = new THREE.MeshLambertMaterial({ color: 0x8f9296 });
    const sawMetalMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.65, metalness: 0.25 });
    const skylightMat = new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: 0.2, metalness: 0.35 });
    const solarMat = new THREE.MeshStandardMaterial({ color: 0x172554, roughness: 0.25, metalness: 0.45 });
    const hvacMat = new THREE.MeshLambertMaterial({ color: 0xdbe0e6 });
    const siloMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.55 });
    const chimneyMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.5, metalness: 0.3 });
    const chimneyRedMat = new THREE.MeshLambertMaterial({ color: 0xdc2626 });
    const chimneyWhiteMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
    const brickChimneyMat = new THREE.MeshLambertMaterial({ color: 0x8d3e30 });
    const dockDarkMat = new THREE.MeshLambertMaterial({ color: 0x1e293b });
    const cabMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const trailerMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const containerMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const ballastMat = new THREE.MeshLambertMaterial({ color: 0x6b655c });
    const steelRailMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.7 });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.6 });
    const lampBulbMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });

    const allPadRings = [];
    const allYardRings = [];
    const allRoadLines = [];
    const allRailSpurs = [];

    for (const pk of ipg.parks) {
      allPadRings.push(pk.padPoly);
      for (const yd of pk.containerYards) allYardRings.push(yd.poly);
      for (const r of pk.internalRoads) allRoadLines.push(r);
      for (const r of pk.accessRoads) allRoadLines.push(r);
      for (const sp of pk.railSpurs) allRailSpurs.push(sp);
    }

    // 1. Pátios industriais pavimentados + pátios de contêineres + avenidas internas e acessos rodoviários
    if (allPadRings.length) {
      g.add(this._buildPolygonMesh(allPadRings, 0.34, padMat, 36));
    }
    if (allYardRings.length) {
      g.add(this._buildPolygonMesh(allYardRings, 0.42, yardMat, 22));
    }
    if (allRoadLines.length) {
      const indRoadGeo = this._buildRibbonGeometry(allRoadLines, 10.6, 0.47, 0, true);
      if (indRoadGeo) {
        const indRoadMat = new THREE.MeshLambertMaterial({ color: 0x525760, map: this._roadTex });
        g.add(new THREE.Mesh(indRoadGeo, indRoadMat));
      }
    }
    if (allRailSpurs.length) {
      const balGeo = this._buildRibbonGeometry(allRailSpurs, 5.4, 0.44, 0.25, false);
      if (balGeo) g.add(new THREE.Mesh(balGeo, ballastMat));
      const trGeo = this._buildRibbonGeometry(allRailSpurs, 1.8, 0.72, 0.14, false);
      if (trGeo) g.add(new THREE.Mesh(trGeo, steelRailMat));
    }

    // 2. Superestruturas arquitetônicas sobre os 100 edifícios industriais periféricos (b_24487 .. b_24586)
    const parkById = Object.create(null);
    for (const pk of ipg.parks) parkById[pk.id] = pk;

    const sawtoothInstances = [];
    const skylightInstances = [];
    const solarInstances = [];
    const hvacInstances = [];
    const siloInstances = [];
    const dockInstances = [];
    const trucks = [];
    const containers = [];
    const lampPoles = [];

    let cSeed = 774123;
    const cRand = () => { cSeed = (cSeed * 1664525 + 1013904223) >>> 0; return cSeed / 4294967296; };
    const contColors = [0x1d4ed8, 0xb91c1c, 0x0f766e, 0xd97706, 0x334155, 0x0369a1];
    const truckColors = [0xf8fafc, 0xe2e8f0, 0x1d4ed8, 0xea580c, 0x0f766e];

    for (const pk of ipg.parks) {
      const rotY = -pk.ang;
      for (const yd of pk.containerYards) {
        const cols = Math.max(2, Math.floor(yd.w / 8.5));
        const rows = Math.max(1, Math.floor(yd.d / 4.2));
        const ca = Math.cos(pk.ang), sa = Math.sin(pk.ang);
        for (let ci = 0; ci < cols; ci++) {
          for (let ri = 0; ri < rows; ri++) {
            if (cRand() < 0.25) continue;
            const lx = -yd.w * 0.42 + ci * 7.8;
            const ly = -yd.d * 0.36 + ri * 3.8;
            const wx = yd.center[0] + lx * ca - ly * sa;
            const wz = yd.center[1] + lx * sa + ly * ca;
            const tiers = 1 + Math.floor(cRand() * 3);
            for (let t = 0; t < tiers; t++) {
              containers.push({
                x: wx, y: 0.45 + 0.78 + t * 1.54, z: wz,
                rotY, color: contColors[Math.floor(cRand() * contColors.length)]
              });
            }
          }
        }
      }
      for (const r of pk.internalRoads) {
        if (r.length < 2) continue;
        const a = r[0], b = r[r.length - 1];
        const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(2, Math.floor(dist / 85));
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          const px = a[0] + (b[0] - a[0]) * t;
          const pz = a[1] + (b[1] - a[1]) * t;
          const dx = (b[0] - a[0]) / (dist || 1), dz = (b[1] - a[1]) / (dist || 1);
          lampPoles.push({ x: px - dz * 5.8, z: pz + dx * 5.8 });
        }
      }
      if (pk.id === 'ralsporten') {
        for (let vi = 0; vi < 9; vi++) {
          containers.push({
            x: 3375 + vi * 14, y: 1.5, z: -1978,
            rotY: 0, color: vi % 2 === 0 ? 0x1e3a8a : 0x991b1b, sx: 11.2, sy: 1.8, sz: 1.9
          });
        }
      }
    }

    const registered = (world && world.buildings) ? world.buildings : {};
    for (const geo of this.renderer2d.buildings) {
      const bData = registered[geo.id];
      if (!bData || !bData.industrialStyle) continue;
      const style = bData.industrialStyle;
      const pk = parkById[bData.industrialPark] || { ang: 0 };
      const ang = pk.ang || 0;
      const rotY = -ang;
      const ca = Math.cos(ang), sa = Math.sin(ang);

      let minLx = Infinity, maxLx = -Infinity, minLy = Infinity, maxLy = -Infinity;
      const cx0 = geo.centroid[0], cz0 = geo.centroid[1];
      for (const p of geo.ring) {
        const dx = p[0] - cx0, dz = p[1] - cz0;
        const lx = dx * ca + dz * sa;
        const ly = -dx * sa + dz * ca;
        if (lx < minLx) minLx = lx;
        if (lx > maxLx) maxLx = lx;
        if (ly < minLy) minLy = ly;
        if (ly > maxLy) maxLy = ly;
      }
      const bw = Math.max(18, maxLx - minLx);
      const bd = Math.max(16, maxLy - minLy);
      const midLx = (minLx + maxLx) * 0.5;
      const midLy = (minLy + maxLy) * 0.5;
      const bx = cx0 + midLx * ca - midLy * sa;
      const bz = cz0 + midLx * sa + midLy * ca;
      const topY = this._buildingHeights[geo.id] || 11.5;

      const localToW = (lx, ly) => [
        bx + lx * ca - ly * sa,
        bz + lx * sa + ly * ca
      ];

      if (style === 'sawtooth') {
        const bays = Math.max(3, Math.min(6, Math.floor(bw / 9.5)));
        const bayW = (bw * 0.86) / bays;
        const ridgeD = bd * 0.72;
        for (let bi = 0; bi < bays; bi++) {
          const lx = -bw * 0.43 + (bi + 0.5) * bayW;
          const wp = localToW(lx, -bd * 0.04);
          sawtoothInstances.push({ x: wp[0], y: topY + 1.0, z: wp[1], sx: bayW * 0.88, sy: 2.0, sz: ridgeD, rotY });
          const sp = localToW(lx + bayW * 0.28, -bd * 0.04);
          skylightInstances.push({ x: sp[0], y: topY + 1.05, z: sp[1], sx: 0.35, sy: 1.6, sz: ridgeD * 0.94, rotY });
        }
        const hp = localToW(bw * 0.34, bd * 0.30);
        hvacInstances.push({ x: hp[0], y: topY + 0.8, z: hp[1], sx: 3.6, sy: 1.6, sz: 3.0, rotY });
      } else if (style === 'logistics') {
        const sCols = Math.max(3, Math.min(6, Math.floor(bw / 10)));
        const sRows = Math.max(2, Math.min(3, Math.floor(bd / 10)));
        for (let sc = 0; sc < sCols; sc++) {
          for (let sr = 0; sr < sRows; sr++) {
            const lx = -bw * 0.38 + (sc / Math.max(1, sCols - 1)) * (bw * 0.76);
            const ly = -bd * 0.32 + (sr / Math.max(1, sRows - 1)) * (bd * 0.62);
            const wp = localToW(lx, ly);
            solarInstances.push({ x: wp[0], y: topY + 0.32, z: wp[1], sx: 5.5, sy: 0.2, sz: 3.2, rotY });
          }
        }
        const hp = localToW(-bw * 0.32, bd * 0.26);
        hvacInstances.push({ x: hp[0], y: topY + 0.8, z: hp[1], sx: 3.8, sy: 1.5, sz: 2.8, rotY });

        const dockN = Math.max(3, Math.min(6, Math.floor(bw / 8.5)));
        for (let di = 0; di < dockN; di++) {
          const lx = -bw * 0.38 + (di / Math.max(1, dockN - 1)) * (bw * 0.76);
          const dp = localToW(lx, bd * 0.5 + 0.2);
          dockInstances.push({ x: dp[0], y: 1.6, z: dp[1], sx: 2.2, sy: 2.4, sz: 0.5, rotY });
          if (cRand() < 0.52) {
            const tp = localToW(lx, bd * 0.5 + 4.1);
            const cp = localToW(lx, bd * 0.5 + 8.3);
            trucks.push({
              tx: tp[0], tz: tp[1], cx: cp[0], cz: cp[1],
              rotY, color: truckColors[Math.floor(cRand() * truckColors.length)]
            });
          }
        }
      } else if (style === 'heavy_silo') {
        const siloN = bw > 54 ? 4 : 3;
        for (let si = 0; si < siloN; si++) {
          const lx = -bw * 0.30 + si * 6.0;
          const ly = -bd * 0.20;
          const wp = localToW(lx, ly);
          const sH = topY + 4.5 + (si % 2) * 1.0;
          siloInstances.push({ x: wp[0], z: wp[1], r: 2.4, h: sH });
        }
        const hp = localToW(bw * 0.28, bd * 0.12);
        hvacInstances.push({ x: hp[0], y: topY + 1.1, z: hp[1], sx: 5.2, sy: 2.2, sz: 3.8, rotY });
      } else if (style === 'chp_plant') {
        const stackOffsets = [[-bw * 0.26, -bd * 0.14, 34], [-bw * 0.10, -bd * 0.14, 29]];
        for (const [slx, sly, sh] of stackOffsets) {
          const wp = localToW(slx, sly);
          const stack = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.8, sh, 12), chimneyMat);
          stack.position.set(wp[0], sh * 0.5 + 0.5, wp[1]);
          g.add(stack);
          const band1 = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.32, 3.2, 12), chimneyRedMat);
          band1.position.set(wp[0], sh - 3.6, wp[1]);
          g.add(band1);
          const band2 = new THREE.Mesh(new THREE.CylinderGeometry(1.16, 1.22, 2.8, 12), chimneyWhiteMat);
          band2.position.set(wp[0], sh - 6.6, wp[1]);
          g.add(band2);
          const band3 = new THREE.Mesh(new THREE.CylinderGeometry(1.30, 1.38, 3.0, 12), chimneyRedMat);
          band3.position.set(wp[0], sh - 9.5, wp[1]);
          g.add(band3);
        }
        const hp = localToW(bw * 0.22, 0);
        hvacInstances.push({ x: hp[0], y: topY + 1.5, z: hp[1], sx: 8.5, sy: 3.0, sz: 6.0, rotY });
      } else if (style === 'cleantech_modern') {
        const hp = localToW(-bw * 0.16, -bd * 0.08);
        hvacInstances.push({ x: hp[0], y: topY + 1.1, z: hp[1], sx: bw * 0.28, sy: 2.2, sz: bd * 0.34, rotY });
        const sk = localToW(bw * 0.18, -bd * 0.08);
        skylightInstances.push({ x: sk[0], y: topY + 0.7, z: sk[1], sx: bw * 0.24, sy: 1.2, sz: bd * 0.26, rotY });
        for (let sc = 0; sc < 3; sc++) {
          const sp = localToW(-bw * 0.28 + sc * (bw * 0.28), bd * 0.24);
          solarInstances.push({ x: sp[0], y: topY + 0.30, z: sp[1], sx: 5.2, sy: 0.2, sz: 3.0, rotY });
        }
      } else if (style === 'brick_mill') {
        const mp = localToW(0, 0);
        sawtoothInstances.push({ x: mp[0], y: topY + 1.0, z: mp[1], sx: bw * 0.68, sy: 2.0, sz: bd * 0.28, rotY });
        const cp = localToW(-bw * 0.34, -bd * 0.28);
        const bChim = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.3, 19, 10), brickChimneyMat);
        bChim.position.set(cp[0], 10.0, cp[1]);
        g.add(bChim);
      }
    }

    const dum = new THREE.Object3D();
    const buildBoxInst = (list, mat, baseGeo) => {
      if (!list.length) return;
      const inst = new THREE.InstancedMesh(baseGeo || new THREE.BoxGeometry(1, 1, 1), mat, list.length);
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        dum.position.set(it.x, it.y, it.z);
        dum.rotation.set(it.rx || 0, it.rotY || 0, it.rz || 0);
        dum.scale.set(it.sx || 1, it.sy || 1, it.sz || 1);
        dum.updateMatrix();
        inst.setMatrixAt(i, dum.matrix);
        if (it.color !== undefined) inst.setColorAt(i, new THREE.Color(it.color));
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      g.add(inst);
    };

    buildBoxInst(sawtoothInstances, sawMetalMat);
    buildBoxInst(skylightInstances, skylightMat);
    buildBoxInst(solarInstances, solarMat);
    buildBoxInst(hvacInstances, hvacMat);
    buildBoxInst(dockInstances, dockDarkMat);

    if (siloInstances.length) {
      const sBody = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 12), siloMat, siloInstances.length);
      const sCap = new THREE.InstancedMesh(new THREE.ConeGeometry(1.04, 1, 12), siloMat, siloInstances.length);
      for (let i = 0; i < siloInstances.length; i++) {
        const s = siloInstances[i];
        dum.rotation.set(0, 0, 0);
        dum.position.set(s.x, s.h * 0.5 + 0.4, s.z);
        dum.scale.set(s.r, s.h, s.r);
        dum.updateMatrix();
        sBody.setMatrixAt(i, dum.matrix);
        dum.position.set(s.x, s.h + 1.8, s.z);
        dum.scale.set(s.r, 2.8, s.r);
        dum.updateMatrix();
        sCap.setMatrixAt(i, dum.matrix);
      }
      sBody.instanceMatrix.needsUpdate = true;
      sCap.instanceMatrix.needsUpdate = true;
      g.add(sBody);
      g.add(sCap);
    }

    if (trucks.length) {
      const trInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 2.0, 6.8), trailerMat, trucks.length);
      const cbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.55, 1.8, 1.9), cabMat, trucks.length);
      for (let i = 0; i < trucks.length; i++) {
        const t = trucks[i];
        dum.rotation.set(0, t.rotY, 0);
        dum.scale.set(1, 1, 1);
        dum.position.set(t.tx, 1.4, t.tz);
        dum.updateMatrix();
        trInst.setMatrixAt(i, dum.matrix);
        trInst.setColorAt(i, new THREE.Color(t.color));

        dum.position.set(t.cx, 1.3, t.cz);
        dum.updateMatrix();
        cbInst.setMatrixAt(i, dum.matrix);
        cbInst.setColorAt(i, new THREE.Color(i % 2 === 0 ? 0x1e293b : 0xdc2626));
      }
      trInst.instanceMatrix.needsUpdate = true;
      cbInst.instanceMatrix.needsUpdate = true;
      if (trInst.instanceColor) trInst.instanceColor.needsUpdate = true;
      if (cbInst.instanceColor) cbInst.instanceColor.needsUpdate = true;
      g.add(trInst);
      g.add(cbInst);
    }

    if (containers.length) {
      const cInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), containerMat, containers.length);
      for (let i = 0; i < containers.length; i++) {
        const c = containers[i];
        dum.position.set(c.x, c.y, c.z);
        dum.rotation.set(0, c.rotY, 0);
        dum.scale.set(c.sx || 6.4, c.sy || 1.5, c.sz || 1.55);
        dum.updateMatrix();
        cInst.setMatrixAt(i, dum.matrix);
        cInst.setColorAt(i, new THREE.Color(c.color));
      }
      cInst.instanceMatrix.needsUpdate = true;
      if (cInst.instanceColor) cInst.instanceColor.needsUpdate = true;
      g.add(cInst);
    }

    if (lampPoles.length) {
      const pInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.34, 11.5, 6), poleMat, lampPoles.length);
      const bInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.45, 0.9), lampBulbMat, lampPoles.length);
      for (let i = 0; i < lampPoles.length; i++) {
        const lp = lampPoles[i];
        dum.rotation.set(0, 0, 0);
        dum.scale.set(1, 1, 1);
        dum.position.set(lp.x, 6.2, lp.z);
        dum.updateMatrix();
        pInst.setMatrixAt(i, dum.matrix);
        dum.position.set(lp.x, 12.1, lp.z);
        dum.updateMatrix();
        bInst.setMatrixAt(i, dum.matrix);
      }
      pInst.instanceMatrix.needsUpdate = true;
      bInst.instanceMatrix.needsUpdate = true;
      g.add(pInst);
      g.add(bInst);
    }

    this.scene.add(g);
  }

  /**
   * Constrói o Complexo Portuário Internacional de Emelle (Emelle Internationella Hamn) em 3D Livre:
   * - Plataforma aterrada + 3 píeres profundos com muralhas verticais de concreto sobre a baía
   * - 5 Guindastes de Contêineres STS gigantes + 4 guindastes RTG de pátio + 2 guindastes RMG sobre trilhos
   * - ~440 contêineres empilhados + 12 grandes silos de grãos com esteira elevada + 10 tanques de combustível/biocombustível
   * - 5 navios oceânicos atracados (2 porta-contêineres, 1 graneleiro, 1 Ro-Ro de carros, 1 petroleiro)
   * - Estacionamento de caminhões (~42 carretas) + Pátio de carros (~120 veículos) + iluminação portuária
   * - Nova ferrovia HAMNBANAN conectada diretamente à Räls System (Road[1]) + pátio de 4 trilhos + trem cargueiro animado!
   */
  _buildDeepPort3D() {
    this._deepPortGeo = EmelleGeo.buildDeepPortGeometry();
    const dp = this._deepPortGeo;
    if (!dp) return;

    if (this._deepPortGroup) {
      this.scene.remove(this._deepPortGroup);
    }
    this._deepPortGroup = new THREE.Group();
    const g = this._deepPortGroup;
    const wy = this._waterY ?? -3.8;

    // Materiais portuários nórdicos
    const deckMat = new THREE.MeshLambertMaterial({ color: 0xbcbab2 });
    const wallMat = new THREE.MeshLambertMaterial({ color: 0x6b6f76 });
    const yardMat = new THREE.MeshLambertMaterial({ color: 0x9fa3a8 });
    const asphaltMat = new THREE.MeshLambertMaterial({ color: 0x4b515b });
    const roadMat = new THREE.MeshLambertMaterial({ color: 0x525760, map: this._roadTex });
    const bundMat = new THREE.MeshLambertMaterial({ color: 0x878b91 });
    const safetyYellowMat = new THREE.MeshLambertMaterial({ color: 0xeab308 });
    const craneBlueMat = new THREE.MeshStandardMaterial({ color: 0x0369a1, roughness: 0.45, metalness: 0.35 });
    const craneOrangeMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.42, metalness: 0.3 });
    const rtgYellowMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.45, metalness: 0.3 });
    const whiteSteelMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.35 });
    const siloConcreteMat = new THREE.MeshStandardMaterial({ color: 0xd8d5cc, roughness: 0.65, metalness: 0.1 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.6 });
    const ballastMat = new THREE.MeshLambertMaterial({ color: 0x6b655c });
    const containerMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const vehicleMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.4, metalness: 0.6 });
    const floodMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });

    // Helper para extrudar um píer/cais de concreto com muralha vertical até o fundo da baía (wy - 0.8 .. yTop)
    const addQuayBlock = (poly, yTop = 0.52) => {
      g.add(this._buildPolygonMesh([poly], yTop, deckMat, 36));
      const yBot = wy - 0.8;
      const wPos = [], wNorm = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const len = Math.hypot(dx, dz) || 1;
        const nx = dz / len, nz = -dx / len;
        wPos.push(
          a[0], yBot, a[1],  a[0], yTop, a[1],  b[0], yTop, b[1],
          a[0], yBot, a[1],  b[0], yTop, b[1],  b[0], yBot, b[1]
        );
        for (let v = 0; v < 6; v++) wNorm.push(nx, 0, nz);
      }
      const wGeo = new THREE.BufferGeometry();
      wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));
      g.add(new THREE.Mesh(wGeo, wallMat));
    };

    // 1. Plataforma aterrada principal + 3 píeres profundos
    addQuayBlock(dp.mainQuayPoly, 0.52);
    addQuayBlock(dp.pierContainerPoly, 0.55);
    addQuayBlock(dp.pierBulkPoly, 0.55);
    addQuayBlock(dp.pierEnergyPoly, 0.55);

    // Pátios operacionais + estacionamentos de caminhões e carros
    g.add(this._buildPolygonMesh([dp.containerYardPoly, dp.grainSiloPadPoly, dp.railYardPadPoly], 0.56, yardMat, 24));
    g.add(this._buildPolygonMesh([dp.tankFarmBundPoly], 0.56, bundMat, 20));
    g.add(this._buildPolygonMesh([dp.truckParkingPoly, dp.carParkingPoly], 0.57, asphaltMat, 22));

    // Mureta de contenção ao redor do parque de combustíveis (Energidepå)
    const bundBorder = dp.tankFarmBundPoly.concat([dp.tankFarmBundPoly[0]]);
    const bundGeo = this._buildRibbonGeometry([bundBorder], 2.2, 0.56, 2.2, false);
    if (bundGeo) g.add(new THREE.Mesh(bundGeo, wallMat));

    // Rodovia Expressa Portuária (Hamnleden -> Road[6]) + avenidas internas
    const pRoadGeo = this._buildRibbonGeometry(dp.portRoads, 11.2, 0.59, 0, true);
    if (pRoadGeo) g.add(new THREE.Mesh(pRoadGeo, roadMat));

    // 2. NOVA FERROVIA DO PORTO — HAMNBANAN (brita + dormentes reais + 2 trilhos metálicos brilhantes!)
    const allRailLines = [dp.hamnbananMain, dp.hamnbananWestChord, ...dp.portYardTracks];
    const rBalGeo = this._buildRibbonGeometry(allRailLines, 5.8, 0.48, 0.24, false);
    if (rBalGeo) g.add(new THREE.Mesh(rBalGeo, ballastMat));

    // Malha detalhada de leito com dormentes (textura _tramBedTex) + par de trilhos de aço paralelos (±0.78u)
    const hBedPos = [], hBedNorm = [], hBedUv = [];
    const hRailPos = [], hRailNorm = [];
    const pushTrackQuad = (pArr, nArr, uArr, p1, p2, p3, p4, u0, u1, v0, v1) => {
      pArr.push(p1[0], p1[1], p1[2], p3[0], p3[1], p3[2], p2[0], p2[1], p2[2]);
      pArr.push(p1[0], p1[1], p1[2], p4[0], p4[1], p4[2], p3[0], p3[1], p3[2]);
      for (let k = 0; k < 6; k++) nArr.push(0, 1, 0);
      if (uArr) {
        uArr.push(u0, v0, u1, v1, u1, v0);
        uArr.push(u0, v0, u0, v1, u1, v1);
      }
    };
    for (const rawLine of allRailLines) {
      if (!rawLine || rawLine.length < 2) continue;
      let accS = 0;
      for (let i = 0; i < rawLine.length - 1; i++) {
        const a = rawLine[i], b = rawLine[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const segL = Math.hypot(dx, dz);
        if (segL < 0.2) continue;
        const nx = -dz / segL, nz = dx / segL;
        const v0 = accS / 12, v1 = (accS + segL) / 12;
        accS += segL;

        // Leito com dormentes (y = 0.74, largura 3.6u)
        const bw = 1.8;
        pushTrackQuad(
          hBedPos, hBedNorm, hBedUv,
          [a[0] + nx * bw, 0.74, a[1] + nz * bw],
          [a[0] - nx * bw, 0.74, a[1] - nz * bw],
          [b[0] - nx * bw, 0.74, b[1] - nz * bw],
          [b[0] + nx * bw, 0.74, b[1] + nz * bw],
          0.18, 0.82, v0, v1
        );

        // Dois trilhos paralelos de aço (bitola padrão ±0.78u, y = 0.85)
        const rw = 0.16;
        for (const ro of [-0.78, 0.78]) {
          pushTrackQuad(
            hRailPos, hRailNorm, null,
            [a[0] + nx * (ro + rw), 0.85, a[1] + nz * (ro + rw)],
            [a[0] + nx * (ro - rw), 0.85, a[1] + nz * (ro - rw)],
            [b[0] + nx * (ro - rw), 0.85, b[1] + nz * (ro - rw)],
            [b[0] + nx * (ro + rw), 0.85, b[1] + nz * (ro + rw)]
          );
        }
      }
    }
    if (hBedPos.length > 0) {
      const hbGeo = new THREE.BufferGeometry();
      hbGeo.setAttribute('position', new THREE.Float32BufferAttribute(hBedPos, 3));
      hbGeo.setAttribute('normal', new THREE.Float32BufferAttribute(hBedNorm, 3));
      hbGeo.setAttribute('uv', new THREE.Float32BufferAttribute(hBedUv, 2));
      const hbMat = new THREE.MeshLambertMaterial({ color: 0xbcb5a8, map: this._tramBedTex });
      g.add(new THREE.Mesh(hbGeo, hbMat));
    }
    if (hRailPos.length > 0) {
      const hrGeo = new THREE.BufferGeometry();
      hrGeo.setAttribute('position', new THREE.Float32BufferAttribute(hRailPos, 3));
      hrGeo.setAttribute('normal', new THREE.Float32BufferAttribute(hRailNorm, 3));
      const hrMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.72, roughness: 0.28 });
      g.add(new THREE.Mesh(hrGeo, hrMat));
    }

    // 3. 5 GUINDASTES DE CONTÊINERES STS PROPORCIONAIS À ESCALA NATIVA DA CIDADE!
    const addSTSCrane = (cx, cz, side) => {
      const cr = new THREE.Group();
      cr.position.set(cx, 0.56, cz);
      const legGeo = new THREE.BoxGeometry(1.0, 17, 1.0);
      for (const lx of [-4.6, 4.6]) {
        for (const lz of [-4.4, 4.4]) {
          const leg = new THREE.Mesh(legGeo, craneBlueMat);
          leg.position.set(lx, 8.5, lz);
          cr.add(leg);
        }
      }
      for (const lz of [-4.4, 4.4]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(10.2, 1.1, 1.1), craneBlueMat);
        beam.position.set(0, 6.2, lz);
        cr.add(beam);
      }
      const topFrame = new THREE.Mesh(new THREE.BoxGeometry(10.2, 7.8, 1.1), craneBlueMat);
      topFrame.position.set(0, 20.6, -side * 1.6);
      cr.add(topFrame);
      const boomLen = 42;
      const boom = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.5, boomLen), craneOrangeMat);
      boom.position.set(0, 16.8, side * 11);
      cr.add(boom);
      const mach = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.6, 7.2), whiteSteelMat);
      mach.position.set(0, 18.6, -side * 1.0);
      cr.add(mach);
      const stayLen = Math.hypot(8.5, 25);
      const stay = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, stayLen, 5), steelMat);
      stay.position.set(0, 20.8, side * 13);
      stay.rotation.x = side * Math.atan2(25, 8.5);
      cr.add(stay);
      const spr = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.7, 6.4), safetyYellowMat);
      spr.position.set(0, 10.5, side * 24);
      cr.add(spr);
      g.add(cr);
    };
    for (const c of dp.stsCranes) addSTSCrane(c.x, c.y, c.side);

    // 4. 4 GUINDASTES RTG DE PÁTIO + 2 RMG SOBRE O PÁTIO FERROVIÁRIO
    const addYardGantry = (gx, gz, spanX, spanZ, mat) => {
      const gr = new THREE.Group();
      gr.position.set(gx, 0.56, gz);
      const legGeo = new THREE.BoxGeometry(0.8, 10.5, 0.8);
      for (const lx of [-spanX * 0.5, spanX * 0.5]) {
        for (const lz of [-spanZ * 0.5, spanZ * 0.5]) {
          const l = new THREE.Mesh(legGeo, mat);
          l.position.set(lx, 5.25, lz);
          gr.add(l);
        }
      }
      const topB = new THREE.Mesh(new THREE.BoxGeometry(spanX + 2.0, 1.3, 2.4), mat);
      topB.position.set(0, 10.8, 0);
      gr.add(topB);
      g.add(gr);
    };
    for (const rtg of dp.rtgCranes) addYardGantry(rtg.x, rtg.y, 16, 7, rtgYellowMat);
    for (const rmg of dp.rmgRailCranes) addYardGantry(rmg.x, rmg.y, 44, 8, craneBlueMat);

    // 5. 12 SILOS DE GRÃOS (r=7.5u => Ø 15u) + ESTEIRA ELEVADA + CARREGADOR DE NAVIO NO PÍER 2!
    const siloBodyInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 18), siloConcreteMat, dp.grainSilos.length);
    const siloCapInst = new THREE.InstancedMesh(new THREE.ConeGeometry(1.03, 1, 18), steelMat, dp.grainSilos.length);
    const dum = new THREE.Object3D();
    for (let i = 0; i < dp.grainSilos.length; i++) {
      const s = dp.grainSilos[i];
      dum.rotation.set(0, 0, 0);
      dum.position.set(s.x, 0.56 + s.h * 0.5, s.y);
      dum.scale.set(s.r, s.h, s.r);
      dum.updateMatrix();
      siloBodyInst.setMatrixAt(i, dum.matrix);

      dum.position.set(s.x, 0.56 + s.h + 1.5, s.y);
      dum.scale.set(s.r, 3.0, s.r);
      dum.updateMatrix();
      siloCapInst.setMatrixAt(i, dum.matrix);
    }
    siloBodyInst.instanceMatrix.needsUpdate = true;
    siloCapInst.instanceMatrix.needsUpdate = true;
    g.add(siloBodyInst);
    g.add(siloCapInst);

    // Passarela superior unindo os silos + galeria metálica elevada de esteira levando grãos até o Píer 2!
    const galTop = new THREE.Mesh(new THREE.BoxGeometry(132, 2.5, 5.2), whiteSteelMat);
    galTop.position.set(2114, 19.2, 2196);
    g.add(galTop);
    const convLen = 2190 - 1900;
    const convGallery = new THREE.Mesh(new THREE.BoxGeometry(convLen, 2.4, 3.0), whiteSteelMat);
    convGallery.position.set((2190 + 1900) * 0.5, 10.5, 2196);
    g.add(convGallery);
    for (let tx = 1920; tx <= 2160; tx += 48) {
      const trestle = new THREE.Mesh(new THREE.BoxGeometry(1.4, 10, 2.8), steelMat);
      trestle.position.set(tx, 5.2, 2196);
      g.add(trestle);
    }
    const shipLoader = new THREE.Mesh(new THREE.BoxGeometry(6.5, 13, 6.5), craneOrangeMat);
    shipLoader.position.set(1914, 7.0, 2188);
    g.add(shipLoader);
    const loaderArm = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.8, 24), craneOrangeMat);
    loaderArm.position.set(1914, 12.0, 2175);
    g.add(loaderArm);

    // 6. 10 TANQUES DE COMBUSTÍVEL & BIOCOMBUSTÍVEL (r=12.5u) + DUTO ATÉ O PÍER 3!
    const tankBodyInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 22), whiteSteelMat, dp.fuelTanks.length);
    const tankBandInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.01, 1.01, 1, 22), craneBlueMat, dp.fuelTanks.length);
    for (let i = 0; i < dp.fuelTanks.length; i++) {
      const tk = dp.fuelTanks[i];
      dum.rotation.set(0, 0, 0);
      dum.position.set(tk.x, 0.56 + tk.h * 0.5, tk.y);
      dum.scale.set(tk.r, tk.h, tk.r);
      dum.updateMatrix();
      tankBodyInst.setMatrixAt(i, dum.matrix);

      dum.position.set(tk.x, 0.56 + tk.h - 1.2, tk.y);
      dum.scale.set(tk.r, 1.0, tk.r);
      dum.updateMatrix();
      tankBandInst.setMatrixAt(i, dum.matrix);
    }
    tankBodyInst.instanceMatrix.needsUpdate = true;
    tankBandInst.instanceMatrix.needsUpdate = true;
    g.add(tankBodyInst);
    g.add(tankBandInst);

    const pipeLen = 2230 - 1930;
    const pipeMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, pipeLen, 8), whiteSteelMat);
    pipeMesh.rotation.z = Math.PI / 2;
    pipeMesh.position.set((2230 + 1930) * 0.5, 3.0, 2348);
    g.add(pipeMesh);
    const manifold = new THREE.Mesh(new THREE.BoxGeometry(10, 3.5, 5.5), craneOrangeMat);
    manifold.position.set(1955, 2.2, 2348);
    g.add(manifold);

    // 7. PILHAS DE CONTÊINERES 40 PÉS EM ESCALA REAL NATIVA (6.4u x 1.5u x 1.5u — menor que uma casa urbana!)
    const contList = [];
    let pSeed = 992145;
    const pRand = () => { pSeed = (pSeed * 1664525 + 1013904223) >>> 0; return pSeed / 4294967296; };
    const contPalette = [0x1d4ed8, 0xdc2626, 0x0f766e, 0xd97706, 0x334155, 0x0369a1, 0x991b1b, 0x2563eb];
    for (let blkX = 0; blkX < 4; blkX++) {
      for (let blkY = 0; blkY < 8; blkY++) {
        const bx = 2044 + blkX * 48;
        const by = 1942 + blkY * 21;
        for (let subX = 0; subX < 5; subX++) {
          for (let subY = 0; subY < 3; subY++) {
            if (pRand() < 0.25) continue;
            const tiers = 1 + Math.floor(pRand() * 3.5);
            for (let t = 0; t < tiers; t++) {
              contList.push({
                x: bx + subX * 7.4,
                y: 0.58 + 0.78 + t * 1.54,
                z: by + subY * 3.4,
                sx: 6.4, sy: 1.5, sz: 1.55,
                col: contPalette[Math.floor(pRand() * contPalette.length)]
              });
            }
          }
        }
      }
    }
    // Vagões cargueiros estacionados nos trilhos 1 e 2 de Hamnbangården (escala real: 11u x 1.8u!)
    for (let vi = 0; vi < 12; vi++) {
      contList.push({ x: 2264, y: 1.7, z: 1985 + vi * 14, sx: 1.8, sy: 1.8, sz: 11.2, col: vi % 2 === 0 ? 0x1e3a8a : 0x0f766e });
      if (vi < 9) {
        contList.push({ x: 2275, y: 1.7, z: 2175 + vi * 14, sx: 1.8, sy: 1.8, sz: 11.2, col: 0x92400e });
      }
    }
    const cInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), containerMat, contList.length);
    for (let i = 0; i < contList.length; i++) {
      const c = contList[i];
      dum.rotation.set(0, 0, 0);
      dum.position.set(c.x, c.y, c.z);
      dum.scale.set(c.sx, c.sy, c.sz);
      dum.updateMatrix();
      cInst.setMatrixAt(i, dum.matrix);
      cInst.setColorAt(i, new THREE.Color(c.col));
    }
    cInst.instanceMatrix.needsUpdate = true;
    if (cInst.instanceColor) cInst.instanceColor.needsUpdate = true;
    g.add(cInst);

    // 8. 5 NAVIOS OCEÂNICOS ATRACADOS NOS 3 PÍERES (proporcionais aos píeres e contêineres!)
    const addOceanShip = (sh) => {
      const sg = new THREE.Group();
      sg.position.set(sh.x, wy, sh.y);
      const hullCol = sh.type === 'container' ? 0x1e3a5f : (sh.type === 'tanker' ? 0x7f1d1d : (sh.type === 'roro' ? 0x1d4ed8 : 0x334155));
      const hullMat = new THREE.MeshLambertMaterial({ color: hullCol });
      const redBootMat = new THREE.MeshLambertMaterial({ color: 0x991b1b });
      const hullH = sh.type === 'roro' ? 8.8 : 5.4;

      const boot = new THREE.Mesh(new THREE.BoxGeometry(sh.len * 0.90, 1.4, sh.beam), redBootMat);
      boot.position.set(-sh.len * 0.04, 0.7, 0);
      sg.add(boot);
      const hull = new THREE.Mesh(new THREE.BoxGeometry(sh.len * 0.86, hullH, sh.beam), hullMat);
      hull.position.set(-sh.len * 0.06, 1.4 + hullH * 0.5, 0);
      sg.add(hull);
      const bow = new THREE.Mesh(new THREE.CylinderGeometry(0.5, sh.beam * 0.52, sh.len * 0.18, 4), hullMat);
      bow.rotation.z = -Math.PI / 2;
      bow.rotation.x = Math.PI / 4;
      bow.scale.set(1, 1, hullH / sh.beam * 1.15);
      bow.position.set(sh.len * 0.44, 1.4 + hullH * 0.5, 0);
      sg.add(bow);

      const bridge = new THREE.Mesh(new THREE.BoxGeometry(sh.len * 0.08, 9.2, sh.beam * 0.84), whiteSteelMat);
      bridge.position.set(-sh.len * 0.34, 1.4 + hullH + 4.4, 0);
      sg.add(bridge);
      const funnel = new THREE.Mesh(new THREE.BoxGeometry(3.8, 4.2, 3.2), craneOrangeMat);
      funnel.position.set(-sh.len * 0.39, 1.4 + hullH + 10.2, 0);
      sg.add(funnel);

      if (sh.type === 'container') {
        const blkL = sh.len * 0.095;
        for (let b = 0; b < 6; b++) {
          const cCol = contPalette[(b * 3 + (sh.dir > 0 ? 0 : 2)) % contPalette.length];
          const stack = new THREE.Mesh(
            new THREE.BoxGeometry(blkL, 4.6 + (b % 2) * 1.5, sh.beam * 0.82),
            new THREE.MeshLambertMaterial({ color: cCol })
          );
          stack.position.set(-sh.len * 0.18 + b * (blkL + 2.0), 1.4 + hullH + 2.5, 0);
          sg.add(stack);
        }
      } else if (sh.type === 'bulk') {
        for (let h = 0; h < 5; h++) {
          const hatch = new THREE.Mesh(new THREE.BoxGeometry(12, 1.6, sh.beam * 0.68), new THREE.MeshLambertMaterial({ color: 0x7c2d12 }));
          hatch.position.set(-sh.len * 0.18 + h * 14, 1.4 + hullH + 0.8, 0);
          sg.add(hatch);
        }
      } else if (sh.type === 'tanker') {
        const deckPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, sh.len * 0.62, 6), whiteSteelMat);
        deckPipe.rotation.z = Math.PI / 2;
        deckPipe.position.set(sh.len * 0.05, 1.4 + hullH + 0.9, 0);
        sg.add(deckPipe);
      }
      g.add(sg);
    };
    for (const sh of dp.ships) addOceanShip(sh);

    // 9. ESTACIONAMENTO DE CAMINHÕES (escala real: 7.2u x 1.6u!) + ESTACIONAMENTO DE CARROS (2.6u x 1.3u!)
    const trkList = [];
    const truckPalette = [0xf8fafc, 0xe2e8f0, 0x1d4ed8, 0xea580c, 0x0f766e, 0xb91c1c];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 12; col++) {
        if (pRand() < 0.15) continue;
        trkList.push({
          x: 2332 + col * 11.2,
          z: 2212 + row * 24,
          col: truckPalette[Math.floor(pRand() * truckPalette.length)]
        });
      }
    }
    if (trkList.length) {
      const trInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 2.0, 6.8), vehicleMat, trkList.length);
      const cbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.55, 1.8, 2.0), vehicleMat, trkList.length);
      for (let i = 0; i < trkList.length; i++) {
        const t = trkList[i];
        dum.rotation.set(0, 0, 0); dum.scale.set(1, 1, 1);
        dum.position.set(t.x, 1.5, t.z);
        dum.updateMatrix();
        trInst.setMatrixAt(i, dum.matrix);
        trInst.setColorAt(i, new THREE.Color(t.col));
        dum.position.set(t.x, 1.4, t.z + 4.5);
        dum.updateMatrix();
        cbInst.setMatrixAt(i, dum.matrix);
        cbInst.setColorAt(i, new THREE.Color(i % 2 === 0 ? 0x1e293b : 0xdc2626));
      }
      trInst.instanceMatrix.needsUpdate = true;
      cbInst.instanceMatrix.needsUpdate = true;
      if (trInst.instanceColor) trInst.instanceColor.needsUpdate = true;
      if (cbInst.instanceColor) cbInst.instanceColor.needsUpdate = true;
      g.add(trInst);
      g.add(cbInst);
    }

    const carList = [];
    const carPalette = [0xf8fafc, 0x94a3b8, 0x1e293b, 0x1d4ed8, 0xb91c1c, 0x0f766e, 0xd97706];
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 22; col++) {
        if (pRand() < 0.14) continue;
        carList.push({
          x: 2330 + col * 6.0,
          z: 2296 + row * 11.2,
          col: carPalette[Math.floor(pRand() * carPalette.length)]
        });
      }
    }
    if (carList.length) {
      const carInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.3, 0.95, 2.6), vehicleMat, carList.length);
      for (let i = 0; i < carList.length; i++) {
        const c = carList[i];
        dum.rotation.set(0, 0, 0); dum.scale.set(1, 1, 1);
        dum.position.set(c.x, 1.05, c.z);
        dum.updateMatrix();
        carInst.setMatrixAt(i, dum.matrix);
        carInst.setColorAt(i, new THREE.Color(c.col));
      }
      carInst.instanceMatrix.needsUpdate = true;
      if (carInst.instanceColor) carInst.instanceColor.needsUpdate = true;
      g.add(carInst);
    }

    // 10. Torres altas de holofotes portuários (High-Mast Port Floodlights proporcionais)
    const masts = [
      [2040, 1938], [2140, 1938], [2240, 1938],
      [2040, 2112], [2140, 2112], [2240, 2112],
      [2328, 2205], [2460, 2205], [2328, 2360], [2460, 2360],
      [1845, 1980], [1995, 1980], [1880, 2216]
    ];
    const mPoleInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.50, 18, 6), poleMat, masts.length);
    const mLampInst = new THREE.InstancedMesh(new THREE.BoxGeometry(3.2, 0.85, 1.4), floodMat, masts.length);
    for (let i = 0; i < masts.length; i++) {
      dum.rotation.set(0, 0, 0); dum.scale.set(1, 1, 1);
      dum.position.set(masts[i][0], 9.5, masts[i][1]);
      dum.updateMatrix();
      mPoleInst.setMatrixAt(i, dum.matrix);
      dum.position.set(masts[i][0], 18.8, masts[i][1]);
      dum.updateMatrix();
      mLampInst.setMatrixAt(i, dum.matrix);
    }
    mPoleInst.instanceMatrix.needsUpdate = true;
    mLampInst.instanceMatrix.needsUpdate = true;
    g.add(mPoleInst);
    g.add(mLampInst);

    // 11. TREM CARGUEIRO ANIMADO NA LINHA HAMNBANAN (Locomotiva elétrica verde/laranja + 7 vagões de contêineres!)
    const hPts = dp.hamnbananMain;
    const hSamples = [];
    let accLen = 0;
    for (let i = 0; i < hPts.length - 1; i++) {
      const a = hPts[i], b = hPts[i + 1];
      const segL = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(segL / 22));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        hSamples.push({
          s: accLen + segL * t,
          x: a[0] + (b[0] - a[0]) * t,
          z: a[1] + (b[1] - a[1]) * t,
          tx: (b[0] - a[0]) / (segL || 1),
          tz: (b[1] - a[1]) / (segL || 1)
        });
      }
      accLen += segL;
    }
    const lastP = hPts[hPts.length - 1], prevP = hPts[hPts.length - 2];
    const lastL = Math.hypot(lastP[0] - prevP[0], lastP[1] - prevP[1]) || 1;
    hSamples.push({ s: accLen, x: lastP[0], z: lastP[1], tx: (lastP[0] - prevP[0]) / lastL, tz: (lastP[1] - prevP[1]) / lastL });
    this._portRailSamples = hSamples;
    this._portRailLen = accLen;

    const freightCars = [];
    // Locomotiva elétrica nórdica de carga (Räls System Gods)
    const loco = new THREE.Group();
    const locoBody = new THREE.Mesh(new THREE.BoxGeometry(9.6, 2.5, 2.1), new THREE.MeshLambertMaterial({ color: 0x0f766e }));
    locoBody.position.y = 1.9;
    loco.add(locoBody);
    const locoStripe = new THREE.Mesh(new THREE.BoxGeometry(9.7, 0.55, 2.2), craneOrangeMat);
    locoStripe.position.y = 1.5;
    loco.add(locoStripe);
    g.add(loco);
    freightCars.push(loco);

    // 7 vagões-prancha carregando contêineres coloridos em escala real!
    for (let wi = 0; wi < 7; wi++) {
      const wag = new THREE.Group();
      const deck = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.5, 1.9), steelMat);
      deck.position.y = 0.95;
      wag.add(deck);
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(6.8, 1.55, 1.6),
        new THREE.MeshLambertMaterial({ color: contPalette[wi % contPalette.length] })
      );
      box.position.y = 1.95;
      wag.add(box);
      g.add(wag);
      freightCars.push(wag);
    }
    this._portFreightTrain = {
      cars: freightCars,
      s: accLen - 420, // Começa já entrando no pátio do Porto para ser visto imediatamente!
      dir: -1,
      speed: 24,
      dwell: 0
    };
    this._updatePortFreightTrain(0.016);

    this.scene.add(g);
  }

  _samplePortRailAt(sTarget) {
    const arr = this._portRailSamples;
    if (!arr || !arr.length) return { x: 2505, z: 2200, tx: 0, tz: 1 };
    const s = Math.max(0, Math.min(this._portRailLen, sTarget));
    let lo = 0, hi = arr.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].s <= s) lo = mid; else hi = mid;
    }
    const a = arr[lo], b = arr[hi];
    const span = (b.s - a.s) || 1;
    const t = Math.max(0, Math.min(1, (s - a.s) / span));
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      tx: a.tx,
      tz: a.tz
    };
  }

  _updatePortFreightTrain(dt) {
    const tr = this._portFreightTrain;
    if (!tr || !this._portRailSamples) return;
    if (tr.dwell > 0) {
      tr.dwell -= dt;
    } else {
      tr.s += tr.dir * tr.speed * dt;
      if (tr.s <= 140) { tr.s = 140; tr.dir = 1; tr.dwell = 4.0; }
      if (tr.s >= this._portRailLen - 160) { tr.s = this._portRailLen - 160; tr.dir = -1; tr.dwell = 5.0; }
    }
    for (let i = 0; i < tr.cars.length; i++) {
      const sc = tr.s - tr.dir * i * 9.8;
      const sm = this._samplePortRailAt(sc);
      const cm = tr.cars[i];
      cm.position.set(sm.x, 0.65, sm.z);
      cm.rotation.y = -Math.atan2(sm.tz * tr.dir, sm.tx * tr.dir);
    }
  }

  /**
   * Constrói os 7 Grandes Marcos Metropolitanos e Costeiros de Emelle em 3D Livre + Animações ao Vivo:
   * 1. Hospital Universitário (passarelas de vidro, heliponto elevado + helicóptero, ambulâncias e estacionamento)
   * 2. Parque Metropolitano, Jardim Botânico (cúpula de vidro Palmhuset), Lago com ponte, Anfiteatro e Cemitério-Bosque
   * 3. Parque Eólico Offshore (16 turbinas brancas girando na baía) & Estação de Água/Saneamento (8 tanques circulares)
   * 4. Terminal Internacional de Cruzeiros & Balsas (Navio de Cruzeiro + Balsa Ro-Pax) + Marina Västra Gästhamnen (~36 veleiros)
   * 5. Polo Comercial Nordica Galleria (átrio escultural bronze + HEMMA azul/amarelo + estacionamento com telhados solares)
   * 6. Base da Guarda Costeira (Kustbevakningen — 3 patrulheiros, torre de radar, heliponto e helicóptero SAR)
   * 7. Vida Dinâmica na Baía (2 balsas, 2 rebocadores e 6 veleiros navegando suavemente!)
   */
  _buildCivicAndCoastalLandmarks3D() {
    this._civicLandmarksGeo = EmelleGeo.buildCivicAndCoastalLandmarksGeometry();
    const cl = this._civicLandmarksGeo;
    if (!cl) return;

    if (this._civicLandmarksGroup) {
      this.scene.remove(this._civicLandmarksGroup);
    }
    this._civicLandmarksGroup = new THREE.Group();
    const g = this._civicLandmarksGroup;
    const wy = this._waterY ?? -3.8;

    const concreteMat = new THREE.MeshLambertMaterial({ color: 0xc9c6be });
    const wallMat = new THREE.MeshLambertMaterial({ color: 0x6f737a });
    const asphaltMat = new THREE.MeshLambertMaterial({ color: 0x4b515b });
    const roadMat = new THREE.MeshLambertMaterial({ color: 0x525760, map: this._roadTex });
    const parkGrassMat = new THREE.MeshLambertMaterial({ color: 0x6e9c56 });
    const cemGrassMat = new THREE.MeshLambertMaterial({ color: 0x547d47 });
    const gravelMat = new THREE.MeshLambertMaterial({ color: 0xd9cfba });
    const woodMat = new THREE.MeshLambertMaterial({ color: 0x9c6e42 });
    const lakeWaterMat = new THREE.MeshStandardMaterial({ color: 0x2d7da1, roughness: 0.18, metalness: 0.25 });
    const basinWaterMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.22, metalness: 0.2 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.15 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xbae6fd, roughness: 0.12, metalness: 0.3, transparent: true, opacity: 0.72 });
    const bronzeGlassMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.18, metalness: 0.55 });
    const solarMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.25, metalness: 0.45 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.45, metalness: 0.55 });
    const yellowMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
    const redMat = new THREE.MeshLambertMaterial({ color: 0xdc2626 });
    const navyMat = new THREE.MeshLambertMaterial({ color: 0x1e3a8a });
    const skyBlueMat = new THREE.MeshLambertMaterial({ color: 0x0284c7 });
    const orangeMat = new THREE.MeshLambertMaterial({ color: 0xea580c });
    const vehicleMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const dum = new THREE.Object3D();

    const addQuayBlock = (poly, yTop = 0.54) => {
      g.add(this._buildPolygonMesh([poly], yTop, concreteMat, 30));
      const yBot = wy - 0.8;
      const wPos = [], wNorm = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const len = Math.hypot(dx, dz) || 1;
        const nx = dz / len, nz = -dx / len;
        wPos.push(
          a[0], yBot, a[1],  a[0], yTop, a[1],  b[0], yTop, b[1],
          a[0], yBot, a[1],  b[0], yTop, b[1],  b[0], yBot, b[1]
        );
        for (let v = 0; v < 6; v++) wNorm.push(nx, 0, nz);
      }
      const wGeo = new THREE.BufferGeometry();
      wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wNorm, 3));
      g.add(new THREE.Mesh(wGeo, wallMat));
    };

    const addHelicopter = (x, y, z, bodyMat, stripeMat) => {
      const hc = new THREE.Group();
      hc.position.set(x, y, z);
      const fuse = new THREE.Mesh(new THREE.BoxGeometry(4.8, 1.6, 1.8), bodyMat);
      fuse.position.y = 1.1; hc.add(fuse);
      const nose = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.3, 1.5), glassMat);
      nose.position.set(2.9, 1.0, 0); hc.add(nose);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.6, 0.55), stripeMat);
      tail.position.set(-4.1, 1.4, 0); hc.add(tail);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.6, 0.35), stripeMat);
      fin.position.set(-6.0, 2.0, 0); hc.add(fin);
      const rotor1 = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.12, 0.35), steelMat);
      rotor1.position.set(0.2, 2.4, 0); hc.add(rotor1);
      const rotor2 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.12, 8.4), steelMat);
      rotor2.position.set(0.2, 2.4, 0); hc.add(rotor2);
      g.add(hc);
    };

    const addHelipad = (hx, hy, hz, r = 8) => {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.7, 0.6, 20), asphaltMat);
      pad.position.set(hx, hy, hz); g.add(pad);
      const ring = new THREE.Mesh(new THREE.RingGeometry(r * 0.72, r * 0.85, 20), yellowMat);
      ring.rotation.x = -Math.PI / 2; ring.position.set(hx, hy + 0.34, hz); g.add(ring);
      const hL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.1, r * 0.85), whiteMat);
      hL.position.set(hx - r * 0.25, hy + 0.36, hz); g.add(hL);
      const hR = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.1, r * 0.85), whiteMat);
      hR.position.set(hx + r * 0.25, hy + 0.36, hz); g.add(hR);
      const hC = new THREE.Mesh(new THREE.BoxGeometry(r * 0.52, 0.1, 1.1), whiteMat);
      hC.position.set(hx, hy + 0.36, hz); g.add(hC);
    };

    const allCivicRoads = [
      ...cl.hospital.accessRoads, ...cl.park.accessRoads,
      ...cl.waterPlant.accessRoads, ...cl.cruiseMarina.accessRoads, ...cl.mall.accessRoads
    ];
    const cRoadGeo = this._buildRibbonGeometry(allCivicRoads, 8.4, 0.58, 0, true);
    if (cRoadGeo) g.add(new THREE.Mesh(cRoadGeo, roadMat));

    // ---- 1. HOSPITAL UNIVERSITÁRIO (EMELLE UNIVERSITETSSJUKHUS) ----
    const hosp = cl.hospital;
    g.add(this._buildPolygonMesh([hosp.campusPoly], 0.36, concreteMat, 26));
    g.add(this._buildPolygonMesh([hosp.gardenPoly], 0.44, parkGrassMat, 20));
    g.add(this._buildPolygonMesh([hosp.parkingPoly], 0.44, asphaltMat, 18));
    for (const ySky of [7.5, 11.8]) {
      const skyBridge = new THREE.Mesh(new THREE.BoxGeometry(22, 2.4, 6.2), glassMat);
      skyBridge.position.set(1136, ySky, -3030);
      g.add(skyBridge);
    }
    const hospTopY = (this._buildingHeights['b_24595'] || 17.5) + 0.5;
    addHelipad(hosp.helipadPos[0], hospTopY, hosp.helipadPos[1], 7.5);
    addHelicopter(hosp.helipadPos[0], hospTopY + 0.3, hosp.helipadPos[1], yellowMat, redMat);
    for (let ai = 0; ai < 5; ai++) {
      const amb = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.5, 3.8), yellowMat);
      amb.position.set(1056 + ai * 4.5, 1.1, -2986); g.add(amb);
      const ambTop = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.3, 3.85), redMat);
      ambTop.position.set(1056 + ai * 4.5, 1.8, -2986); g.add(ambTop);
    }

    // ---- 2. PARQUE METROPOLITANO, JARDIM BOTÂNICO & CEMITÉRIO-BOSQUE (SKOGSKYRKOGÅRDEN) ----
    const pk = cl.park;
    g.add(this._buildPolygonMesh([pk.parkPoly], 0.34, parkGrassMat, 26));
    g.add(this._buildPolygonMesh([pk.cemeteryPoly], 0.38, cemGrassMat, 22));
    g.add(this._buildPolygonMesh([pk.lakePoly], 0.48, lakeWaterMat, 16));
    const pPathGeo = this._buildRibbonGeometry(pk.paths, 4.0, 0.44, 0, false);
    if (pPathGeo) g.add(new THREE.Mesh(pPathGeo, gravelMat));
    const brMesh = new THREE.Mesh(new THREE.BoxGeometry(5.0, 1.0, 100), woodMat);
    brMesh.position.set(-805, 1.8, -3655); g.add(brMesh);
    const palmTop = this._buildingHeights['b_24598'] || 10;
    const palmDome = new THREE.Mesh(new THREE.SphereGeometry(11.5, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), glassMat);
    palmDome.scale.set(1.25, 0.72, 0.78);
    palmDome.position.set(-828, palmTop - 0.6, -3757); g.add(palmDome);
    for (let ti = 0; ti < 4; ti++) {
      const amph = new THREE.Mesh(
        new THREE.CylinderGeometry(20 - ti * 3.5, 21.5 - ti * 3.5, 1.2, 16, 1, false, Math.PI * 0.15, Math.PI * 0.7),
        concreteMat
      );
      amph.position.set(pk.amphitheaterPos[0], 0.6 + ti * 1.0, pk.amphitheaterPos[1]);
      g.add(amph);
    }
    const crossV = new THREE.Mesh(new THREE.BoxGeometry(1.0, 9.5, 1.0), wallMat);
    crossV.position.set(-585, 5.2, -3695); g.add(crossV);
    const crossH = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.9, 0.9), wallMat);
    crossH.position.set(-585, 7.6, -3695); g.add(crossH);

    let seed = 445566;
    const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const parkTrees = [];
    for (let i = 0; i < 110; i++) {
      const tx = -930 + rng() * 400;
      const tz = -3810 + rng() * 300;
      if (EmelleGeo.pointInPolygon([tx, tz], pk.lakePoly)) continue;
      if (tx > -855 && tx < -800 && tz > -3775 && tz < -3740) continue;
      if (tx > -715 && tx < -675 && tz > -3755 && tz < -3720) continue;
      if (tx > -605 && tx < -565 && tz > -3765 && tz < -3728) continue;
      if (Math.hypot(tx - pk.amphitheaterPos[0], tz - pk.amphitheaterPos[1]) < 26) continue;
      parkTrees.push({ x: tx, z: tz, sc: 0.75 + rng() * 0.65 });
    }
    if (parkTrees.length) {
      const trInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.35, 0.55, 4.2, 5), woodMat, parkTrees.length);
      const cnInst = new THREE.InstancedMesh(new THREE.ConeGeometry(3.2, 8.2, 6), new THREE.MeshLambertMaterial({ color: 0x2d5a34 }), parkTrees.length);
      for (let i = 0; i < parkTrees.length; i++) {
        const pt = parkTrees[i];
        dum.rotation.set(0, i * 1.1, 0); dum.scale.set(pt.sc, pt.sc, pt.sc);
        dum.position.set(pt.x, 2.1 * pt.sc, pt.z); dum.updateMatrix(); trInst.setMatrixAt(i, dum.matrix);
        dum.position.set(pt.x, 6.4 * pt.sc, pt.z); dum.updateMatrix(); cnInst.setMatrixAt(i, dum.matrix);
      }
      trInst.instanceMatrix.needsUpdate = true; cnInst.instanceMatrix.needsUpdate = true;
      g.add(trInst); g.add(cnInst);
    }

    // ---- 3A. PARQUE EÓLICO OFFSHORE (16 TURBINAS BRANCAS PROPORCIONAIS GIRANDO NA BAÍA!) ----
    this._windRotors = [];
    const turbineTowerGeo = new THREE.CylinderGeometry(1.2, 2.2, 52, 10);
    const monopileGeo = new THREE.CylinderGeometry(2.5, 2.8, 12, 10);
    const bladeGeo = new THREE.BoxGeometry(1.45, 26, 0.45);
    bladeGeo.translate(0, 13, 0);
    for (const wt of cl.windTurbines) {
      const wg = new THREE.Group();
      wg.position.set(wt.x, wy, wt.y);
      const mp = new THREE.Mesh(monopileGeo, yellowMat);
      mp.position.y = 5.5; wg.add(mp);
      const tw = new THREE.Mesh(turbineTowerGeo, whiteMat);
      tw.position.y = 36; wg.add(tw);
      const nac = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.4, 8.2), whiteMat);
      nac.position.set(0, 62, -0.8); wg.add(nac);
      const hub = new THREE.Group();
      hub.position.set(0, 62, 3.6);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(1.7, 8, 8), whiteMat);
      hub.add(nose);
      for (let b = 0; b < 3; b++) {
        const bl = new THREE.Mesh(bladeGeo, whiteMat);
        bl.rotation.z = b * (Math.PI * 2 / 3);
        hub.add(bl);
      }
      hub.rotation.z = wt.phase;
      wg.add(hub);
      g.add(wg);
      this._windRotors.push({ hub, speed: 0.58 + (wt.phase % 0.18) });
    }

    // ---- 3B. ESTAÇÃO DE TRATAMENTO DE ÁGUA & SANEAMENTO (8 TANQUES CIRCULARES Ø 22u) ----
    const wp = cl.waterPlant;
    g.add(this._buildPolygonMesh([wp.padPoly], 0.36, concreteMat, 22));
    for (const cf of wp.clarifiers) {
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(cf.r, cf.r + 0.8, 2.4, 20), concreteMat);
      rim.position.set(cf.x, 1.4, cf.y); g.add(rim);
      const waterDisk = new THREE.Mesh(new THREE.CylinderGeometry(cf.r - 1.4, cf.r - 1.4, 2.55, 20), basinWaterMat);
      waterDisk.position.set(cf.x, 1.45, cf.y); g.add(waterDisk);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(cf.r * 2.02, 0.8, 1.6), steelMat);
      bridge.position.set(cf.x, 2.9, cf.y); g.add(bridge);
    }

    // ---- 4. TERMINAL DE CRUZEIROS & BALSAS INTERNACIONAIS + MARINA VÄSTRA GÄSTHAMNEN ----
    const cm = cl.cruiseMarina;
    addQuayBlock(cm.quayPoly, 0.54);
    addQuayBlock(cm.cruisePierPoly, 0.56);
    addQuayBlock(cm.ferryPierPoly, 0.56);
    addQuayBlock(cm.breakwaterPoly, 0.45);
    g.add(this._buildPolygonMesh([cm.parkingPoly], 0.58, asphaltMat, 16));
    for (const mp of cm.marinaPiers) g.add(this._buildPolygonMesh([mp], wy + 0.9, woodMat, 10));

    for (const sh of cm.ships) {
      const sg = new THREE.Group();
      sg.position.set(sh.x, wy, sh.y);
      const hull = new THREE.Mesh(new THREE.BoxGeometry(sh.len * 0.88, 5.8, sh.beam), sh.type === 'cruise' ? whiteMat : redMat);
      hull.position.set(-sh.len * 0.04, 2.9, 0); sg.add(hull);
      const bow = new THREE.Mesh(new THREE.CylinderGeometry(0.5, sh.beam * 0.5, sh.len * 0.16, 4), sh.type === 'cruise' ? whiteMat : redMat);
      bow.rotation.z = -Math.PI / 2; bow.rotation.x = Math.PI / 4;
      bow.position.set(sh.len * 0.46, 2.9, 0); sg.add(bow);
      const decks = sh.type === 'cruise' ? 3 : 2;
      for (let d = 0; d < decks; d++) {
        const dk = new THREE.Mesh(new THREE.BoxGeometry(sh.len * (0.78 - d * 0.08), 3.1, sh.beam * (0.90 - d * 0.05)), whiteMat);
        dk.position.set(-sh.len * 0.03, 7.2 + d * 3.1, 0); sg.add(dk);
      }
      const funnel = new THREE.Mesh(new THREE.BoxGeometry(6.0, 5.0, 4.5), sh.type === 'cruise' ? skyBlueMat : redMat);
      funnel.position.set(-sh.len * 0.18, 7.5 + decks * 3.1 + 2.0, 0); sg.add(funnel);
      g.add(sg);
    }

    // Veleiros e Iates em escala real (6.5u x 2.2u) estritamente sobre a água na Marina!
    const yachts = [];
    for (const mp of cm.marinaPiers) {
      for (let sx = mp[0][0] + 10; sx < mp[1][0] - 6; sx += 11) {
        if (this._isInCoastWater(sx, mp[0][1] - 5.2)) yachts.push({ x: sx, z: mp[0][1] - 5.2 });
        if (this._isInCoastWater(sx + 5, mp[2][1] + 5.2)) yachts.push({ x: sx + 5, z: mp[2][1] + 5.2 });
      }
    }
    if (yachts.length) {
      const yHull = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 1.1, 6.4), whiteMat, yachts.length);
      const yMast = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.14, 8.5, 5), steelMat, yachts.length);
      for (let i = 0; i < yachts.length; i++) {
        dum.rotation.set(0, 0, 0); dum.scale.set(1, 1, 1);
        dum.position.set(yachts[i].x, wy + 0.65, yachts[i].z); dum.updateMatrix(); yHull.setMatrixAt(i, dum.matrix);
        dum.position.set(yachts[i].x, wy + 5.0, yachts[i].z); dum.updateMatrix(); yMast.setMatrixAt(i, dum.matrix);
      }
      yHull.instanceMatrix.needsUpdate = true; yMast.instanceMatrix.needsUpdate = true;
      g.add(yHull); g.add(yMast);
    }

    // ---- 5. POLO COMERCIAL NORDICA GALLERIA & HEMMA (COMPACTO + COBERTURAS SOLARES + CARROS 2.6u!) ----
    const ml = cl.mall;
    g.add(this._buildPolygonMesh([ml.padPoly], 0.36, concreteMat, 24));
    g.add(this._buildPolygonMesh([ml.parkingPoly], 0.44, asphaltMat, 18));
    for (const sc of ml.solarCanopies) {
      const cw = sc[1][0] - sc[0][0], cd = sc[2][1] - sc[0][1];
      const cx = (sc[0][0] + sc[1][0]) * 0.5, cz = (sc[0][1] + sc[2][1]) * 0.5;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.35, cd), solarMat);
      roof.position.set(cx, 3.4, cz); g.add(roof);
      for (let px = sc[0][0] + 18; px < sc[1][0]; px += 34) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.2, 0.55), steelMat);
        post.position.set(px, 1.6, cz); g.add(post);
      }
    }
    const atrium = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 11.5, 11.5, 16), bronzeGlassMat);
    atrium.position.set(-3026, 6.0, 1262); g.add(atrium);
    const hemmaSign = new THREE.Mesh(new THREE.BoxGeometry(56, 2.0, 1.4), navyMat);
    hemmaSign.position.set(-2939, 9.2, 1261); g.add(hemmaSign);
    const hemmaBar = new THREE.Mesh(new THREE.BoxGeometry(30, 0.9, 1.6), yellowMat);
    hemmaBar.position.set(-2939, 9.2, 1260.6); g.add(hemmaBar);

    const allCars = [];
    const carPal = [0xf8fafc, 0x94a3b8, 0x1e293b, 0x1d4ed8, 0xb91c1c, 0x0f766e, 0xd97706];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 24; c++) {
        if (rng() < 0.16) continue;
        allCars.push({ x: -3054 + c * 7.6, z: 1186 + r * 20, col: carPal[Math.floor(rng() * carPal.length)] });
      }
    }
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 11; c++) {
        if (rng() < 0.18) continue;
        allCars.push({ x: 1060 + c * 7.0, z: -2942 + r * 12, col: carPal[Math.floor(rng() * carPal.length)] });
      }
    }
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 11; c++) {
        if (rng() < 0.22) continue;
        allCars.push({ x: -2430 + c * 7.6, z: 1952 + r * 28, col: carPal[Math.floor(rng() * carPal.length)] });
      }
    }
    if (allCars.length) {
      const carInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.3, 0.95, 2.6), vehicleMat, allCars.length);
      for (let i = 0; i < allCars.length; i++) {
        dum.rotation.set(0, 0, 0); dum.scale.set(1, 1, 1);
        dum.position.set(allCars[i].x, 1.0, allCars[i].z); dum.updateMatrix();
        carInst.setMatrixAt(i, dum.matrix);
        carInst.setColorAt(i, new THREE.Color(allCars[i].col));
      }
      carInst.instanceMatrix.needsUpdate = true;
      if (carInst.instanceColor) carInst.instanceColor.needsUpdate = true;
      g.add(carInst);
    }

    // ---- 6. BASE DA GUARDA COSTEIRA (KUSTBEVAKNINGEN — COMPACTA & PROPORCIONAL!) ----
    const cg = cl.coastGuard;
    addQuayBlock(cg.quayPoly, 0.54);
    addQuayBlock(cg.patrolPierPoly, 0.56);
    addHelipad(cg.helipadPos[0], 0.65, cg.helipadPos[1], 8.0);
    addHelicopter(cg.helipadPos[0], 0.95, cg.helipadPos[1], whiteMat, navyMat);
    const radPole = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.5, 16, 8), steelMat);
    radPole.position.set(cg.radarPos[0], 8.5, cg.radarPos[1]); g.add(radPole);
    const radDome = new THREE.Mesh(new THREE.SphereGeometry(3.2, 14, 12), whiteMat);
    radDome.position.set(cg.radarPos[0], 18.2, cg.radarPos[1]); g.add(radDome);
    for (const ct of cg.cutters) {
      const isSar = ct.name.startsWith('SAR');
      const bg = new THREE.Group();
      bg.position.set(ct.x, wy, ct.y);
      const hull = new THREE.Mesh(new THREE.BoxGeometry(ct.len, 2.2, ct.beam), isSar ? orangeMat : whiteMat);
      hull.position.y = 1.2; bg.add(hull);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(ct.len * 0.28, 2.35, ct.beam + 0.15), navyMat);
      stripe.position.set(ct.len * 0.08, 1.2, 0); bg.add(stripe);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(ct.len * 0.34, 2.6, ct.beam * 0.72), whiteMat);
      cab.position.set(-ct.len * 0.06, 3.4, 0); bg.add(cab);
      g.add(bg);
    }

    // ---- 7. VIDA DINÂMICA ANIMADA NA BAÍA (PROPORCIONAL À ESCALA NATIVA!) ----
    this._bayTime = 0;
    this._bayVessels = [];

    for (let fi = 0; fi < cl.bayRoutes.ferries.length; fi++) {
      const fg = new THREE.Group();
      const fh = new THREE.Mesh(new THREE.BoxGeometry(22, 2.1, 6.5), whiteMat); fh.position.y = 1.1; fg.add(fh);
      const fs = new THREE.Mesh(new THREE.BoxGeometry(22.2, 0.7, 6.6), skyBlueMat); fs.position.y = 0.7; fg.add(fs);
      const fc = new THREE.Mesh(new THREE.BoxGeometry(12, 2.4, 5.2), glassMat); fc.position.y = 3.2; fg.add(fc);
      g.add(fg);
      this._bayVessels.push({ kind: 'route', mesh: fg, pts: cl.bayRoutes.ferries[fi], t: fi * 0.45, dir: 1, spd: 0.032 });
    }
    for (let ti = 0; ti < cl.bayRoutes.tugboats.length; ti++) {
      const tg = new THREE.Group();
      const th = new THREE.Mesh(new THREE.BoxGeometry(11, 1.8, 4.8), orangeMat); th.position.y = 0.9; tg.add(th);
      const tc = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.6, 3.8), whiteMat); tc.position.set(-1.0, 2.9, 0); tg.add(tc);
      g.add(tg);
      this._bayVessels.push({ kind: 'route', mesh: tg, pts: cl.bayRoutes.tugboats[ti], t: ti * 0.5, dir: 1, spd: 0.048 });
    }
    const sailGeo = new THREE.ConeGeometry(3.0, 9.5, 3);
    for (const sb of cl.bayRoutes.sailboats) {
      const sg = new THREE.Group();
      const sh = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.0, 2.3), whiteMat); sh.position.y = 0.5; sg.add(sh);
      const sl = new THREE.Mesh(sailGeo, whiteMat); sl.position.set(0, 5.6, 0); sl.scale.set(0.18, 1, 1.2); sg.add(sl);
      g.add(sg);
      this._bayVessels.push({ kind: 'orbit', mesh: sg, spec: sb });
    }
    this._updateBayAndWindAnimations(0.016);

    this.scene.add(g);
  }

  _updateBayAndWindAnimations(dt) {
    const wy = this._waterY ?? -3.8;
    // 1. Rotação suave das 16 turbinas eólicas offshore na baía
    if (this._windRotors && this._windRotors.length) {
      for (let i = 0; i < this._windRotors.length; i++) {
        this._windRotors[i].hub.rotation.z -= this._windRotors[i].speed * dt;
      }
    }
    // 2. Balsas, rebocadores e veleiros navegando suavemente pela baía!
    if (!this._bayVessels || !this._bayVessels.length) return;
    this._bayTime = (this._bayTime || 0) + dt;
    for (let i = 0; i < this._bayVessels.length; i++) {
      const v = this._bayVessels[i];
      if (v.kind === 'route') {
        v.t += v.dir * v.spd * dt;
        if (v.t >= 1) { v.t = 1; v.dir = -1; }
        if (v.t <= 0) { v.t = 0; v.dir = 1; }
        const pts = v.pts;
        const segF = v.t * (pts.length - 1);
        const si = Math.min(pts.length - 2, Math.floor(segF));
        const f = segF - si;
        const a = pts[si], b = pts[si + 1];
        const x = a[0] + (b[0] - a[0]) * f;
        const z = a[1] + (b[1] - a[1]) * f;
        const dx = (b[0] - a[0]) * v.dir, dz = (b[1] - a[1]) * v.dir;
        v.mesh.position.set(x, wy, z);
        v.mesh.rotation.y = -Math.atan2(dz, dx);
      } else if (v.kind === 'orbit') {
        const s = v.spec;
        const a = s.ph + this._bayTime * s.spd;
        const x = s.cx + Math.cos(a) * s.rx;
        const z = s.cy + Math.sin(a) * s.ry;
        const dx = -Math.sin(a) * s.rx * s.spd;
        const dz = Math.cos(a) * s.ry * s.spd;
        v.mesh.position.set(x, wy, z);
        v.mesh.rotation.y = -Math.atan2(dz, dx);
      }
    }
  }

  /**
   * Constrói a paisagem natural do Sul/Centro da Suécia envolvendo Emelle (eliminando o aspecto de maquete!):
   * 1. Cúpula de céu com degradê atmosférico nórdico (Dia / Urbano / Noturno)
   * 2. Cinturão verde contínuo de prados + colinas e serras suaves arborizadas nos horizontes Norte, Oeste e Leste
   *    (sempre respeitando rios, estradas, ferrovia, aeroporto, estádio e prédios!)
   * 3. Arquipélago nórdico na baía sul (Emelle Skärgård — 24 ilhas graníticas com pinheiros)
   * 4. ~6.200 pinheiros e abetos escandinavos em bosques orgânicos nas encostas, entorno e ilhas (3 draw calls!)
   */
  _buildNordicLandscape3D() {
    this._landscapeGeo = EmelleGeo.buildNordicLandscapeGeometry();
    if (!this._landscapeGeo) return;
    const lg = this._landscapeGeo;

    this._landscapeGroup = new THREE.Group();

    // ---- 1. CÚPULA DE CÉU COM DEGRADÊ ATMOSFÉRICO ----
    const skyGeo = new THREE.SphereGeometry(20500, 28, 16);
    const skyPos = skyGeo.attributes.position;
    const skyCols = new Float32Array(skyPos.count * 3);
    skyGeo.setAttribute('color', new THREE.BufferAttribute(skyCols, 3));
    this._skyGeo = skyGeo;
    const skyMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });
    this._skyDome = new THREE.Mesh(skyGeo, skyMat);
    this._skyDome.renderOrder = -20;
    this.scene.add(this._skyDome);

    // ---- 2. FUNÇÃO DE RELEVO SUAVE SUECO (PRADOS VERDES + COLINAS & SERRAS ARBORIZADAS) ----
    const allCorridors = [];
    if (this._baseRoadLines) for (const rl of this._baseRoadLines) allCorridors.push(rl);
    if (this._ralsGeo && this._ralsGeo.mainTrack) allCorridors.push(this._ralsGeo.mainTrack);
    if (this._airportGeo) {
      allCorridors.push(this._airportGeo.accessSouthRoad);
      allCorridors.push(this._airportGeo.accessCargoNorthRoad);
    }
    if (this._industrialParksGeo && this._industrialParksGeo.parks) {
      for (const pk of this._industrialParksGeo.parks) {
        for (const r of pk.accessRoads) allCorridors.push(r);
        for (const sp of pk.railSpurs) allCorridors.push(sp);
      }
    }
    if (this._deepPortGeo) {
      allCorridors.push(this._deepPortGeo.hamnbananMain);
      allCorridors.push(this._deepPortGeo.hamnbananWestChord);
      for (const pr of this._deepPortGeo.portRoads) allCorridors.push(pr);
    }
    if (this._civicLandmarksGeo) {
      const cl = this._civicLandmarksGeo;
      for (const r of cl.hospital.accessRoads) allCorridors.push(r);
      for (const r of cl.park.accessRoads) allCorridors.push(r);
      for (const r of cl.waterPlant.accessRoads) allCorridors.push(r);
      for (const r of cl.cruiseMarina.accessRoads) allCorridors.push(r);
      for (const r of cl.mall.accessRoads) allCorridors.push(r);
    }
    const rv = this._riverCoords;
    const bGrid = this.renderer2d._buildingGrid;
    const bCs = this.renderer2d._buildingCellSize || 120;

    // Distância rápida até o prédio mais próximo (busca em raio de ±2 células = ±240u)
    const fastDistToBuilding = (x, z) => {
      const gx = Math.floor(x / bCs), gz = Math.floor(z / bCs);
      let bestSq = 9999999;
      for (let ix = gx - 2; ix <= gx + 2; ix++) {
        for (let iz = gz - 2; iz <= gz + 2; iz++) {
          const cell = bGrid.get(ix + ',' + iz);
          if (!cell) continue;
          for (let ci = 0; ci < cell.length; ci++) {
            const c = cell[ci].centroid;
            const dx = x - c[0], dz = z - c[1];
            const d2 = dx * dx + dz * dz;
            if (d2 < bestSq) bestSq = d2;
          }
        }
      }
      return Math.sqrt(bestSq);
    };

    const fastDistToCorridors = (x, z) => {
      let best = 99999;
      for (let i = 0; i < allCorridors.length; i++) {
        const d = EmelleGeo.pointToPolylineDistance([x, z], allCorridors[i]);
        if (d < best) best = d;
        if (best < 45) return best;
      }
      return best;
    };

    const smoothstep = (e0, e1, v) => {
      const t = Math.max(0, Math.min(1, (v - e0) / (e1 - e0)));
      return t * t * (3 - 2 * t);
    };

    const ridges = lg.ridgeCenters;
    const sampleTerrain = (x, z) => {
      // Submerge limpo na baía sul e no oceano aberto (mantém prados verdes envolvendo também a península do Porto!)
      if (z > 3400 || this._isInCoastWater(x, z)) {
        return { y: -4.2, hillH: 0, isMeadow: false };
      }
      // Zona de exclusão plana exata sob grandes complexos (Aeroporto, Estádio, Emelle Station)
      if (this._airportGeo) {
        const ab = this._airportGeo.airfieldBounds;
        if (x >= ab.minX - 6 && x <= ab.maxX + 6 && z >= ab.minY - 6 && z <= ab.maxY + 6) {
          return { y: -0.45, hillH: 0, isMeadow: false };
        }
      }
      if (this._stadiumGeo) {
        const sg = this._stadiumGeo;
        if (Math.hypot(x - sg.clearCenterA[0], z - sg.clearCenterA[1]) < sg.clearRadiusA - 18 ||
            Math.hypot(x - sg.clearCenterB[0], z - sg.clearCenterB[1]) < sg.clearRadiusB - 14) {
          return { y: -0.45, hillH: 0, isMeadow: false };
        }
      }
      if (this._ralsGeo) {
        const esC = this._ralsGeo.emelleStation.center;
        if (Math.hypot(x - esC[0], z - esC[1]) < 195) {
          return { y: -0.45, hillH: 0, isMeadow: false };
        }
      }
      if (this._industrialParksGeo && this._industrialParksGeo.isInsideAnyPark(x, z, 16)) {
        return { y: -0.45, hillH: 0, isMeadow: false };
      }
      if (this._deepPortGeo && this._deepPortGeo.isInsidePort(x, z, 24)) {
        return { y: -0.45, hillH: 0, isMeadow: false };
      }
      if (this._civicLandmarksGeo && this._civicLandmarksGeo.isInsideAnyCivicLandmark(x, z, 20)) {
        return { y: -0.45, hillH: 0, isMeadow: false };
      }

      const dBld = fastDistToBuilding(x, z);
      // Dentro da malha urbana construída: mantém abaixo do earthMesh (paralelepípedos intactos!)
      if (dBld < 42) {
        return { y: -0.45, hillH: 0, isMeadow: false };
      }

      // Fator suave de transição entre cidade (0) e cinturão verde rural (1) — grama abraça rente a periferia!
      const meadowMask = smoothstep(42, 130, dBld);
      const baseMeadowY = -0.45 + 0.56 * meadowMask; // sobe limpo para y = +0.11 fora da cidade!

      // Calcula altura natural das colinas e serras suecas suaves (arredondadas, sem picos alpinos)
      let rawHill = 0;
      for (let i = 0; i < ridges.length; i++) {
        const rc = ridges[i];
        const dx = x - rc.x, dz = z - rc.z;
        const ca = Math.cos(-rc.ang), sa = Math.sin(-rc.ang);
        const lx = (dx * ca - dz * sa) / rc.rx;
        const lz = (dx * sa + dz * ca) / rc.rz;
        const r2 = lx * lx + lz * lz;
        if (r2 < 3.6) {
          rawHill += rc.h * Math.exp(-r2 * 1.48);
        }
      }
      // Ondulação orgânica sutil da paisagem sueca (suaves morros e vales)
      const undul =
        Math.sin(x * 0.00095 + z * 0.00065) * 9.5 +
        Math.cos(x * 0.0018 - z * 0.0014) * 5.2 +
        Math.sin(x * 0.0033 + z * 0.0029) * 2.4;

      // Suprime relevo perto da cidade, do mar, das rodovias/ferrovia e do vale do rio Emelle!
      let hillMask = smoothstep(210, 560, dBld);
      hillMask *= smoothstep(1340, 480, z); // Mantém o litoral sul baixo descendo até a baía!
      if (this._airportGeo) {
        const ab = this._airportGeo.airfieldBounds;
        const ax = Math.max(ab.minX - x, 0, x - ab.maxX);
        const az = Math.max(ab.minY - z, 0, z - ab.maxY);
        hillMask *= smoothstep(140, 520, Math.hypot(ax, az));
      }
      if (this._stadiumGeo) {
        const sg = this._stadiumGeo;
        hillMask *= smoothstep(180, 480, Math.hypot(x - sg.center[0], z - sg.center[1]));
      }
      if (this._ralsGeo) {
        const esC = this._ralsGeo.emelleStation.center;
        hillMask *= smoothstep(250, 560, Math.hypot(x - esC[0], z - esC[1]));
      }
      if (this._industrialParksGeo && this._industrialParksGeo.parks) {
        for (let pi = 0; pi < this._industrialParksGeo.parks.length; pi++) {
          const pk = this._industrialParksGeo.parks[pi];
          const ca = Math.cos(pk.ang), sa = Math.sin(pk.ang);
          const dx = x - pk.cx, dz = z - pk.cy;
          const lx = Math.abs(dx * ca + dz * sa) - pk.w * 0.5;
          const lz = Math.abs(-dx * sa + dz * ca) - pk.d * 0.5;
          const distPk = Math.hypot(Math.max(0, lx), Math.max(0, lz));
          hillMask *= smoothstep(90, 420, distPk);
        }
      }
      if (hillMask > 0.01) {
        const dCorr = fastDistToCorridors(x, z);
        hillMask *= smoothstep(95, 340, dCorr);
        if (rv && rv.length >= 2) {
          const dRv = EmelleGeo.pointToPolylineDistance([x, z], rv);
          hillMask *= smoothstep(125, 380, dRv);
        }
      }

      const hillH = Math.max(0, (rawHill + Math.max(0, undul * 0.65 + 3.5)) * hillMask);
      return { y: baseMeadowY + hillH, hillH, isMeadow: meadowMask > 0.55 };
    };
    this._sampleTerrain = sampleTerrain;

    // Grade não-uniforme: fina perto da cidade/aeroporto/estádio e mais ampla no horizonte (124 x 104 => super leve!)
    const makeWarpedAxis = (minV, maxV, count, focusCenter, focusSpread) => {
      const arr = [];
      for (let i = 0; i <= count; i++) {
        const u = (i / count) * 2 - 1; // -1..+1
        // Mistura distribuição linear + cúbica para concentrar resolução perto da cidade
        const w = 0.48 * u + 0.52 * u * u * u;
        const val = focusCenter + w * (maxV - minV) * 0.5;
        arr.push(Math.max(minV, Math.min(maxV, val)));
      }
      return arr;
    };
    const xs = makeWarpedAxis(-10800, 10800, 122, -200, 3500);
    const zs = makeWarpedAxis(-10400, 3600, 112, -1200, 2800);
    const nxG = xs.length, nzG = zs.length;

    const verts = new Float32Array(nxG * nzG * 3);
    const cols = new Float32Array(nxG * nzG * 3);
    const heights = new Float32Array(nxG * nzG);

    const cMeadowA = new THREE.Color(0x88a46b); // Prato/pasto sueco suave
    const cMeadowB = new THREE.Color(0x739359); // Verde bosque claro
    const cForestLow = new THREE.Color(0x4b7044); // Encosta florestada (pinheiros e bétulas)
    const cForestHigh = new THREE.Color(0x315438); // Serra densa de abetos escandinavos
    const cGranite = new THREE.Color(0x6d746d); // Afloramento suave de granito sueco
    const cDistant = new THREE.Color(0x3f5d54); // Horizonte florestado azulado-esverdeado
    const tmpC = new THREE.Color();

    for (let iz = 0; iz < nzG; iz++) {
      const z = zs[iz];
      for (let ix = 0; ix < nxG; ix++) {
        const x = xs[ix];
        const idx = iz * nxG + ix;
        const s = sampleTerrain(x, z);
        heights[idx] = s.y;
        verts[idx * 3] = x;
        verts[idx * 3 + 1] = s.y;
        verts[idx * 3 + 2] = z;

        // Coloração orgânica por altitude e textura natural (sul/centro da Suécia)
        const nVal = 0.5 + 0.5 * Math.sin(x * 0.0017 + z * 0.0013) * Math.cos(x * 0.0009 - z * 0.0021);
        const h = s.hillH;
        if (h < 10) {
          tmpC.copy(cMeadowA).lerp(cMeadowB, nVal);
        } else if (h < 68) {
          const t = (h - 10) / 58;
          tmpC.copy(cMeadowB).lerp(cForestLow, t);
        } else if (h < 165) {
          const t = (h - 68) / 97;
          tmpC.copy(cForestLow).lerp(cForestHigh, t);
          if (nVal > 0.72) tmpC.lerp(cGranite, (nVal - 0.72) * 1.15);
        } else {
          const t = Math.min(1, (h - 165) / 140);
          tmpC.copy(cForestHigh).lerp(cDistant, t * 0.85);
        }
        cols[idx * 3] = tmpC.r;
        cols[idx * 3 + 1] = tmpC.g;
        cols[idx * 3 + 2] = tmpC.b;
      }
    }

    const indices = [];
    for (let iz = 0; iz < nzG - 1; iz++) {
      for (let ix = 0; ix < nxG - 1; ix++) {
        const a = iz * nxG + ix;
        const b = a + 1;
        const c = a + nxG;
        const d = c + 1;
        // Descarta quads completamente submersos dentro da cidade ou do mar
        if (heights[a] < -0.3 && heights[b] < -0.3 && heights[c] < -0.3 && heights[d] < -0.3) continue;
        indices.push(a, c, b, b, c, d);
      }
    }

    const terrGeo = new THREE.BufferGeometry();
    terrGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    terrGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    terrGeo.setIndex(indices);
    terrGeo.computeVertexNormals();

    this._countrysideMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      color: 0xffffff,
      stencilWrite: true,
      stencilRef: 1,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp
    });
    const terrMesh = new THREE.Mesh(terrGeo, this._countrysideMat);
    terrMesh.renderOrder = -9;
    this._landscapeGroup.add(terrMesh);

    // ---- 3. BOSQUES DENSOS DE PINHEIROS E ABETOS ESCANDINAVOS (~6.000 CONÍFERAS NO ENTORNO E ENCOSTAS!) ----
    const pineTrees = [];
    let pSeed = 918273;
    const pRand = () => { pSeed = (pSeed * 1664525 + 1013904223) >>> 0; return pSeed / 4294967296; };
    const tryAddConifer = (x, z, scMul = 1.0) => {
      if (pineTrees.length >= 6400) return;
      const s = sampleTerrain(x, z);
      if (!s.isMeadow && s.hillH < 2.0) return;
      if (s.y < 0.02 || s.y > 220) return;
      if (fastDistToCorridors(x, z) < 26) return;
      if (rv && rv.length >= 2 && EmelleGeo.pointToPolylineDistance([x, z], rv) < 76) return;
      if (this._airportGeo) {
        const ab = this._airportGeo.airfieldBounds;
        if (x >= ab.minX - 35 && x <= ab.maxX + 35 && z >= ab.minY - 35 && z <= ab.maxY + 35) return;
      }
      if (this._stadiumGeo) {
        const sg = this._stadiumGeo;
        if (Math.hypot(x - sg.clearCenterA[0], z - sg.clearCenterA[1]) < sg.clearRadiusA + 14) return;
        if (Math.hypot(x - sg.clearCenterB[0], z - sg.clearCenterB[1]) < sg.clearRadiusB + 14) return;
      }
      if (this._ralsGeo && Math.hypot(x - this._ralsGeo.emelleStation.center[0], z - this._ralsGeo.emelleStation.center[1]) < 225) return;
      if (this._industrialParksGeo && this._industrialParksGeo.isInsideAnyPark(x, z, 22)) return;
      if (this._deepPortGeo && this._deepPortGeo.isInsidePort(x, z, 28)) return;
      if (this._civicLandmarksGeo && this._civicLandmarksGeo.isInsideAnyCivicLandmark(x, z, 24)) return;
      if (fastDistToBuilding(x, z) < 55) return;
      pineTrees.push({ x, y: s.y - 0.4, z, sc: (0.95 + pRand() * 0.95) * scMul, tone: Math.floor(pRand() * 4) });
    };

    // 4A. Bosques orgânicos densos no cinturão verde imediato (forestPatches)
    for (const fp of lg.forestPatches) {
      const count = 175;
      for (let i = 0; i < count; i++) {
        const r = Math.sqrt(pRand());
        const a = pRand() * Math.PI * 2;
        tryAddConifer(fp.x + Math.cos(a) * fp.rx * r, fp.z + Math.sin(a) * fp.rz * r, 1.05);
      }
    }
    // 4B. Florestamento suave sobre as encostas das colinas e serras suecas (3.000+ coníferas nas colinas!)
    for (let i = 0; i < 6500 && pineTrees.length < 6300; i++) {
      const ang = Math.PI + (pRand() * 1.18 - 0.09) * Math.PI; // Arco Oeste -> Norte -> Leste
      const rad = 2150 + pRand() * 4600;
      const tx = -150 + Math.cos(ang) * rad;
      const tz = -350 + Math.sin(ang) * rad;
      if (tz > 1150) continue;
      // Agrupa em bosques naturais via modulação senoidal (alternando clareiras de prados e mata densa!)
      const grove = Math.sin(tx * 0.0014 + tz * 0.0011) * Math.cos(tx * 0.0009 - tz * 0.0016);
      if (grove < -0.18) continue;
      tryAddConifer(tx, tz, rad > 4200 ? 1.55 : 1.15);
    }

    if (pineTrees.length > 0) {
      const pCount = pineTrees.length;
      const trGeo = new THREE.CylinderGeometry(0.45, 0.78, 5.0, 5);
      const trMat = new THREE.MeshLambertMaterial({ color: 0x564232 });
      const loConeGeo = new THREE.ConeGeometry(4.4, 9.5, 6);
      const hiConeGeo = new THREE.ConeGeometry(3.1, 8.2, 6);
      this._coniferMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      this._foliageMats.push(this._coniferMat);

      const trInst = new THREE.InstancedMesh(trGeo, trMat, pCount);
      const loInst = new THREE.InstancedMesh(loConeGeo, this._coniferMat, pCount);
      const hiInst = new THREE.InstancedMesh(hiConeGeo, this._coniferMat, pCount);
      const pinePalette = [
        new THREE.Color(0x274d33), // Abeto nórdico escuro
        new THREE.Color(0x35613c), // Pinheiro escocês
        new THREE.Color(0x457042), // Pinheiro musgo
        new THREE.Color(0x1f3f2b)  // Boreal profundo
      ];
      const dum = new THREE.Object3D();
      for (let i = 0; i < pCount; i++) {
        const pt = pineTrees[i];
        const sc = pt.sc;
        const rotY = (i * 2.13) % 6.28;
        dum.position.set(pt.x, pt.y + 2.4 * sc, pt.z);
        dum.rotation.set(0, rotY, 0);
        dum.scale.set(sc, sc, sc);
        dum.updateMatrix();
        trInst.setMatrixAt(i, dum.matrix);

        dum.position.set(pt.x, pt.y + 7.2 * sc, pt.z);
        dum.updateMatrix();
        loInst.setMatrixAt(i, dum.matrix);
        loInst.setColorAt(i, pinePalette[pt.tone % 4]);

        dum.position.set(pt.x, pt.y + 11.8 * sc, pt.z);
        dum.updateMatrix();
        hiInst.setMatrixAt(i, dum.matrix);
        hiInst.setColorAt(i, pinePalette[(pt.tone + 1) % 4]);
      }
      trInst.instanceMatrix.needsUpdate = true;
      loInst.instanceMatrix.needsUpdate = true;
      hiInst.instanceMatrix.needsUpdate = true;
      if (loInst.instanceColor) loInst.instanceColor.needsUpdate = true;
      if (hiInst.instanceColor) hiInst.instanceColor.needsUpdate = true;

      this._landscapeGroup.add(trInst);
      this._landscapeGroup.add(loInst);
      this._landscapeGroup.add(hiInst);
    }

    this.scene.add(this._landscapeGroup);
  }

  _updateSkyDomeColors(theme) {
    if (!this._skyGeo) return;
    const pos = this._skyGeo.attributes.position;
    const col = this._skyGeo.attributes.color;
    let cHoriz, cMid, cZenith;
    if (theme === 'night') {
      cHoriz = new THREE.Color(0x132238);
      cMid = new THREE.Color(0x0a1628);
      cZenith = new THREE.Color(0x040914);
    } else if (theme === 'maps') {
      cHoriz = new THREE.Color(0xdbeaf6);
      cMid = new THREE.Color(0x8ec0e8);
      cZenith = new THREE.Color(0x4c89c8);
    } else {
      cHoriz = new THREE.Color(0xd7e6ea);
      cMid = new THREE.Color(0x8ebbd0);
      cZenith = new THREE.Color(0x528ab4);
    }
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const ny = Math.max(0, Math.min(1, pos.getY(i) / 20500));
      if (ny < 0.25) {
        tmp.copy(cHoriz).lerp(cMid, ny / 0.25);
      } else {
        tmp.copy(cMid).lerp(cZenith, Math.pow((ny - 0.25) / 0.75, 0.85));
      }
      col.setXYZ(i, tmp.r, tmp.g, tmp.b);
    }
    col.needsUpdate = true;
  }

  /**
   * Verifica rapidamente (via grid espacial O(1)) se um ponto (x, z) está em terra livre
   * de edifícios (com margem), água costeira e rio.
   */
  _isClearLand(x, z, buildingClearance = 5.0, requireDistrict = false) {
    if (this._waterRings) {
      for (let i = 0; i < this._waterRings.length; i++) {
        const w = this._waterRings[i];
        if (x >= w.bounds.minX && x <= w.bounds.maxX && z >= w.bounds.minY && z <= w.bounds.maxY) {
          if (EmelleGeo.pointInPolygon([x, z], w.ring)) return false;
        }
      }
    }
    const rivers = this.renderer2d.riverPaths || [];
    for (let i = 0; i < rivers.length; i++) {
      const rv = rivers[i];
      if (EmelleGeo.pointToPolylineDistance([x, z], rv.points) < (rv.width || 126) * 0.5 + 8) {
        return false;
      }
    }
    // 2B. Evita conflito de árvores, praças e postes com o trilho e estações da Ringlinjen (R1)!
    const ringClearPts = this._ringCurvePts || this._ringWallPts;
    if (ringClearPts && ringClearPts.length >= 3) {
      const rw = ringClearPts;
      const rn = rw.length;
      const trackClear = Math.max(11.5, buildingClearance + 5.5);
      for (let k = 0; k < rn; k++) {
        const pA = rw[k];
        const pB = rw[(k + 1) % rn];
        if (EmelleGeo.pointToSegmentDistance([x, z], pA, pB) < trackClear) return false;
      }
    }
    // 2C. Evita conflito de árvores e praças com a linha-tronco Räls System e os complexos da Emelle Station / Riksplan!
    if (this._ralsGeo) {
      if (EmelleGeo.pointToPolylineDistance([x, z], this._ralsGeo.mainTrack) < Math.max(12, buildingClearance + 6)) {
        return false;
      }
      const esC = this._ralsGeo.emelleStation.center;
      if (Math.hypot(x - esC[0], z - esC[1]) < 215) return false;
      const rkC = this._ralsGeo.riksplan.center;
      if (Math.hypot(x - rkC[0], z - rkC[1]) < 34) return false;
    }
    // 2D. Evita árvores e praças aleatórias dentro da área do estádio Toliv Nationalarena e seu estacionamento!
    if (this._stadiumGeo) {
      const sg = this._stadiumGeo;
      if (Math.hypot(x - sg.clearCenterA[0], z - sg.clearCenterA[1]) < sg.clearRadiusA) return false;
      if (Math.hypot(x - sg.clearCenterB[0], z - sg.clearCenterB[1]) < sg.clearRadiusB) return false;
      if (EmelleGeo.pointToPolylineDistance([x, z], sg.accessRoadLine) < 12) return false;
    }
    // 2E. Evita árvores e praças aleatórias dentro do sítio do Aeroporto Internacional (EME) e suas rodovias de acesso!
    if (this._airportGeo) {
      const ab = this._airportGeo.airfieldBounds;
      if (x >= ab.minX - 24 && x <= ab.maxX + 24 && z >= ab.minY - 24 && z <= ab.maxY + 24) return false;
      if (EmelleGeo.pointToPolylineDistance([x, z], this._airportGeo.accessSouthRoad) < 14) return false;
      if (EmelleGeo.pointToPolylineDistance([x, z], this._airportGeo.accessCargoNorthRoad) < 14) return false;
    }
    // 2F. Evita árvores/praças aleatórias dentro dos 5 complexos industriais periféricos e do Porto Internacional!
    if (this._industrialParksGeo && this._industrialParksGeo.isInsideAnyPark(x, z, 18)) {
      return false;
    }
    if (this._deepPortGeo && this._deepPortGeo.isInsidePort(x, z, 24)) {
      return false;
    }
    if (this._civicLandmarksGeo && this._civicLandmarksGeo.isInsideAnyCivicLandmark(x, z, 20)) {
      return false;
    }
    if (requireDistrict) {
      if (!EmelleGeo.findDistrictAt([x, z], this.renderer2d.districts)) return false;
    } else if (this._earthRing) {
      if (!EmelleGeo.pointInPolygon([x, z], this._earthRing)) return false;
    }
    const cs = this.renderer2d._buildingCellSize || 120;
    const gx0 = Math.floor((x - buildingClearance) / cs);
    const gx1 = Math.floor((x + buildingClearance) / cs);
    const gy0 = Math.floor((z - buildingClearance) / cs);
    const gy1 = Math.floor((z + buildingClearance) / cs);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const cell = this.renderer2d._buildingGrid.get(gx + ',' + gy);
        if (!cell) continue;
        for (let ci = 0; ci < cell.length; ci++) {
          const b = cell[ci];
          if (x < b.bounds.minX - buildingClearance || x > b.bounds.maxX + buildingClearance ||
              z < b.bounds.minY - buildingClearance || z > b.bounds.maxY + buildingClearance) continue;
          if (EmelleGeo.pointInPolygon([x, z], b.ring)) return false;
          if (buildingClearance > 0.5) {
            for (let k = 0; k < b.ring.length; k++) {
              const pA = b.ring[k];
              const pB = b.ring[(k + 1) % b.ring.length];
              if (EmelleGeo.pointToSegmentDistance([x, z], pA, pB) < buildingClearance) return false;
            }
          }
        }
      }
    }
    return true;
  }

  /**
   * Humanização 3D da cidade:
   * - Todas as vias nomeadas pavimentadas em 3D com meio-fio
   * - Pátio Cerimonial do Palácio Real (jardins simétricos, fonte central, tílias e postes)
   * - Praças, parques de bairro, fontes e monumentos automáticos em clareiras urbanas
   * - Milhares de árvores nórdicas (InstancedMesh) em alamedas, pátios, margens e campos
   * - Postes escandinavos com globos dourados que acendem automaticamente no tema Noturno!
   */
  _buildUrbanLifeAndNature(world) {
    this._urbanLifeGroup = new THREE.Group();
    this._foliageMats = [];

    let seed = 424242;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const treePositions = [];
    const lampPositions = [];
    const treeCellSize = 14;
    const treeGrid = new Map();
    const canPlaceTree = (x, z, minSep = 11.5) => {
      const gx = Math.floor(x / treeCellSize), gz = Math.floor(z / treeCellSize);
      for (let ix = gx - 1; ix <= gx + 1; ix++) {
        for (let iz = gz - 1; iz <= gz + 1; iz++) {
          const arr = treeGrid.get(ix + ',' + iz);
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            if (Math.hypot(arr[i].x - x, arr[i].z - z) < minSep) return false;
          }
        }
      }
      return true;
    };
    const registerTree = (x, z, scale, toneIdx) => {
      const rec = { x, z, scale, toneIdx };
      treePositions.push(rec);
      const key = Math.floor(x / treeCellSize) + ',' + Math.floor(z / treeCellSize);
      let arr = treeGrid.get(key);
      if (!arr) { arr = []; treeGrid.set(key, arr); }
      arr.push(rec);
    };

    // Mescla as árvores e postes do calçadão da orla e margens do rio diretamente nos InstancedMeshes!
    if (this._wfTrees && this._wfTrees.length) {
      for (let wi = 0; wi < this._wfTrees.length; wi++) {
        const wt = this._wfTrees[wi];
        if (canPlaceTree(wt.x, wt.z, 11)) {
          registerTree(wt.x, wt.z, wt.scale, wi % 4);
        }
      }
    }
    if (this._stadiumTrees && this._stadiumTrees.length) {
      for (let si = 0; si < this._stadiumTrees.length; si++) {
        const st = this._stadiumTrees[si];
        registerTree(st.x, st.z, st.scale, si % 4);
      }
    }
    if (this._airportTrees && this._airportTrees.length) {
      for (let ai = 0; ai < this._airportTrees.length; ai++) {
        const at = this._airportTrees[ai];
        registerTree(at.x, at.z, at.scale, ai % 4);
      }
    }
    if (this._wfLamps && this._wfLamps.length) {
      for (let wi = 0; wi < this._wfLamps.length; wi++) {
        lampPositions.push(this._wfLamps[wi]);
      }
    }
    if (this._bridgeLamps && this._bridgeLamps.length) {
      for (let bi = 0; bi < this._bridgeLamps.length; bi++) {
        lampPositions.push(this._bridgeLamps[bi]);
      }
    }
    if (this._ralsLamps && this._ralsLamps.length) {
      for (let ri = 0; ri < this._ralsLamps.length; ri++) {
        lampPositions.push(this._ralsLamps[ri]);
      }
    }
    if (this._stadiumLamps && this._stadiumLamps.length) {
      for (let si = 0; si < this._stadiumLamps.length; si++) {
        lampPositions.push(this._stadiumLamps[si]);
      }
    }
    if (this._airportLamps && this._airportLamps.length) {
      for (let ai = 0; ai < this._airportLamps.length; ai++) {
        lampPositions.push(this._airportLamps[ai]);
      }
    }

    this._parkLawnMat = new THREE.MeshLambertMaterial({ color: 0x5f8c4d });
    const curbStoneMat = new THREE.MeshLambertMaterial({ color: 0xd8d3c8 });
    const plazaStoneMat = new THREE.MeshLambertMaterial({ color: 0xbcb5a8, map: this._cobbleTex });
    const fountainWaterMat = new THREE.MeshStandardMaterial({ color: 0x4aa3c8, roughness: 0.15, metalness: 0.25 });
    const monumentMat = new THREE.MeshStandardMaterial({ color: 0x52606d, roughness: 0.45, metalness: 0.35 });

    const addFountain = (x, z, radius = 5.5) => {
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.08, 1.3, 14), curbStoneMat);
      rim.position.set(x, 1.15, z);
      this._urbanLifeGroup.add(rim);
      const water = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.84, radius * 0.84, 0.3, 14), fountainWaterMat);
      water.position.set(x, 1.72, z);
      this._urbanLifeGroup.add(water);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.16, radius * 0.24, radius * 0.9, 10), curbStoneMat);
      col.position.set(x, 1.7 + radius * 0.45, z);
      this._urbanLifeGroup.add(col);
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.42, radius * 0.18, 0.75, 12), curbStoneMat);
      bowl.position.set(x, 1.8 + radius * 0.85, z);
      this._urbanLifeGroup.add(bowl);
    };

    const addObelisk = (x, z) => {
      const base = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.4, 5.5), curbStoneMat);
      base.position.set(x, 1.2, z);
      this._urbanLifeGroup.add(base);
      const ped = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.6, 3.2), curbStoneMat);
      ped.position.set(x, 3.1, z);
      this._urbanLifeGroup.add(ped);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.95, 7.2, 4), monumentMat);
      shaft.rotation.y = Math.PI / 4;
      shaft.position.set(x, 7.8, z);
      this._urbanLifeGroup.add(shaft);
    };

    // ---- 1. TODAS AS VIAS TRAÇADAS/NOMEADAS PAVIMENTADAS EM 3D + PONTES AUTOMÁTICAS SOBRE O RIO ----
    const customStreetsByWidth = { avenue: [], bridge: [], street: [], alley: [] };
    for (const st of (world.streets || [])) {
      const pts = (st.points && st.points.length >= 2) ? st.points : null;
      if (!pts) continue;
      if (st.type === 'avenue') customStreetsByWidth.avenue.push(pts);
      else if (st.type === 'bridge') customStreetsByWidth.bridge.push(pts);
      else if (st.type === 'alley') customStreetsByWidth.alley.push(pts);
      else customStreetsByWidth.street.push(pts);
    }

    const addStreetGroup = (lines, width) => {
      if (!lines.length) return;
      const geo = this._buildElevatedRoadsAndBridges(lines, width, 0.49, this._bridgesGroup, lampPositions);
      const m = new THREE.Mesh(geo, this.roadsMat);
      m.renderOrder = 5;
      this._urbanLifeGroup.add(m);
    };
    addStreetGroup(customStreetsByWidth.avenue, 11.0);
    addStreetGroup(customStreetsByWidth.bridge, 10.0);
    addStreetGroup(customStreetsByWidth.street, 7.8);
    addStreetGroup(customStreetsByWidth.alley, 5.2);

    const allBoulevards = [];
    // Helper: mede a distância livre real a partir de (cx, cz) em uma direção 'angle' até bater em prédio/água/rio
    const measureClearRay = (cx, cz, angle, maxR = 30) => {
      const dx = Math.cos(angle), dz = Math.sin(angle);
      let r = 4.5;
      while (r <= maxR) {
        if (!this._isClearLand(cx + dx * r, cz + dz * r, 3.6, false)) {
          return Math.max(0, r - 2.2);
        }
        r += 2.2;
      }
      return maxR;
    };

    // Helper: extruda qualquer polígono 2D (quadrado, retângulo, triângulo, orgânico) em placa 3D elevada!
    const addExtrudedSlab = (pts2d, yBase, height, mat) => {
      if (!pts2d || pts2d.length < 3) return;
      const sh = new THREE.Shape();
      for (let i = 0; i < pts2d.length; i++) {
        if (i === 0) sh.moveTo(pts2d[i][0], -pts2d[i][1]);
        else sh.lineTo(pts2d[i][0], -pts2d[i][1]);
      }
      sh.closePath();
      const g = new THREE.ExtrudeGeometry(sh, { depth: height, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat);
      m.position.y = yBase;
      this._urbanLifeGroup.add(m);
    };

    const makeRectPts = (cx, cz, hw, hh, ang) => {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      return [
        [cx + (-hw * ca - -hh * sa), cz + (-hw * sa + -hh * ca)],
        [cx + ( hw * ca - -hh * sa), cz + ( hw * sa + -hh * ca)],
        [cx + ( hw * ca -  hh * sa), cz + ( hw * sa +  hh * ca)],
        [cx + (-hw * ca -  hh * sa), cz + (-hw * sa +  hh * ca)]
      ];
    };

    const makeTriPts = (cx, cz, r, ang) => {
      const pts = [];
      for (let k = 0; k < 3; k++) {
        const a = ang + (k / 3) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
      }
      return pts;
    };

    const addBench = (x, z, ang) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.75, 0.9), new THREE.MeshLambertMaterial({ color: 0x7c5332 }));
      b.position.set(x, 1.25, z);
      b.rotation.y = -ang;
      this._urbanLifeGroup.add(b);
    };

    for (const br of (this.renderer2d.baseRoads || [])) allBoulevards.push({ pts: br.points, w: 11.5 });
    for (const pts of customStreetsByWidth.avenue) allBoulevards.push({ pts, w: 11.0 });
    for (const pts of customStreetsByWidth.street) allBoulevards.push({ pts, w: 7.8 });

    for (const rd of allBoulevards) {
      const pts = rd.pts;
      if (!pts || pts.length < 2) continue;
      const totalLen = EmelleGeo.polylineLength(pts);
      const step = 19; // arborização bem mais densa ao longo das alamedas e ruas!
      let idx = 0;
      for (let d = 10; d < totalLen - 8; d += step) {
        idx++;
        const s = EmelleGeo.samplePolyline(pts, d);
        if (!s) continue;
        const nx = -Math.sin(s.angle);
        const nz = Math.cos(s.angle);
        const off = rd.w * 0.55 + 3.4;
        for (const side of [-1, 1]) {
          const px = s.x + nx * off * side;
          const pz = s.y + nz * off * side;
          if (this._isClearLand(px, pz, 3.6, false)) {
            if (idx % 4 === 0 && lampPositions.length < 680) {
              lampPositions.push({ x: px, z: pz });
            } else if (canPlaceTree(px, pz, 9.5)) {
              registerTree(px, pz, 0.75 + rand() * 0.45, Math.floor(rand() * 5));
            }
          }
        }
      }
    }

    // ---- 2. PÁTIO CERIMONIAL DO PALÁCIO REAL (#3212 — DENTRO DAS MURALHAS DA CIDADELA!) ----
    const wallsFeat = (this.mapData.features || []).find(ft => ft.id === 'walls');
    const citadelRing = wallsFeat && wallsFeat.geometries && wallsFeat.geometries[1] && wallsFeat.geometries[1].coordinates[0];
    const palaceGeo = this.renderer2d.buildingsById['b_3211'];
    if (citadelRing && palaceGeo) {
      const cb = EmelleGeo.polygonBounds(citadelRing);
      const courtMesh = this._buildPolygonMesh([citadelRing], 0.52, plazaStoneMat, 14);
      this._urbanLifeGroup.add(courtMesh);

      let bestSpot = null;
      let bestClear = 0;
      const openSpots = [];
      for (let x = cb.minX + 16; x <= cb.maxX - 16; x += 13) {
        for (let z = cb.minY + 16; z <= cb.maxY - 16; z += 13) {
          if (!EmelleGeo.pointInPolygon([x, z], citadelRing)) continue;
          if (EmelleGeo.pointInPolygon([x, z], palaceGeo.ring)) continue;
          let minD = Infinity;
          for (let k = 0; k < palaceGeo.ring.length; k++) {
            const d = EmelleGeo.pointToSegmentDistance([x, z], palaceGeo.ring[k], palaceGeo.ring[(k + 1) % palaceGeo.ring.length]);
            if (d < minD) minD = d;
          }
          for (let k = 0; k < citadelRing.length; k++) {
            const d = EmelleGeo.pointToSegmentDistance([x, z], citadelRing[k], citadelRing[(k + 1) % citadelRing.length]);
            if (d < minD) minD = d;
          }
          if (minD >= 8.5) {
            openSpots.push({ x, z, clear: minD });
            if (minD > bestClear) { bestClear = minD; bestSpot = { x, z, clear: minD }; }
          }
        }
      }

      if (bestSpot) {
        // Jardim real retangular formal com canteiro gramado, meio-fio elevado e grande fonte central!
        const rPlaza = Math.min(24, bestSpot.clear * 0.85);
        addExtrudedSlab(makeRectPts(bestSpot.x, bestSpot.z, rPlaza + 1.0, rPlaza * 0.82 + 1.0, 0.14), 0.48, 0.24, curbStoneMat);
        addExtrudedSlab(makeRectPts(bestSpot.x, bestSpot.z, rPlaza, rPlaza * 0.82, 0.14), 0.50, 0.25, this._parkLawnMat);
        addFountain(bestSpot.x, bestSpot.z, Math.min(7.5, rPlaza * 0.36));

        for (let a = 0; a < 4; a++) {
          const ang = (a / 4) * Math.PI * 2 + Math.PI / 4;
          lampPositions.push({ x: bestSpot.x + Math.cos(ang) * (rPlaza + 2.5), z: bestSpot.z + Math.sin(ang) * (rPlaza + 2.5) });
        }
        for (let a = 0; a < 8; a++) {
          const ang = (a / 8) * Math.PI * 2;
          const tx = bestSpot.x + Math.cos(ang) * (rPlaza * 0.74);
          const tz = bestSpot.z + Math.sin(ang) * (rPlaza * 0.62);
          if (canPlaceTree(tx, tz, 8)) registerTree(tx, tz, 0.92, a % 3);
        }
      }

      for (const sp of openSpots) {
        if (bestSpot && Math.hypot(sp.x - bestSpot.x, sp.z - bestSpot.z) < 30) continue;
        if (sp.clear >= 12.5 && canPlaceTree(sp.x, sp.z, 18)) {
          addExtrudedSlab(makeRectPts(sp.x, sp.z, 6.8, 5.2, 0.14), 0.48, 0.22, curbStoneMat);
          addExtrudedSlab(makeRectPts(sp.x, sp.z, 6.0, 4.4, 0.14), 0.50, 0.23, this._parkLawnMat);
          registerTree(sp.x, sp.z, 0.95 + rand() * 0.25, Math.floor(rand() * 3));
        } else if (sp.clear >= 8.5 && canPlaceTree(sp.x, sp.z, 11.5)) {
          registerTree(sp.x, sp.z, 0.82 + rand() * 0.3, Math.floor(rand() * 4));
        }
      }
    }

    // ---- 3. 5 MODELOS ADAPTATIVOS DE PRAÇAS + ARBORIZAÇÃO DENSA NOS 15 DISTRITOS ----
    const placedPlazas = [];
    for (const d of (this.renderer2d.districts || [])) {
      const b = d.bounds;
      const step = 19; // varredura bem mais fina para preencher todos os vãos, pátios e alamedas!
      for (let x = b.minX + 12; x <= b.maxX - 12; x += step) {
        for (let z = b.minY + 12; z <= b.maxY - 12; z += step) {
          const jx = x + (rand() - 0.5) * 8;
          const jz = z + (rand() - 0.5) * 8;
          if (!EmelleGeo.pointInPolygon([jx, jz], d.ring)) continue;
          if (citadelRing && EmelleGeo.pointInPolygon([jx, jz], citadelRing)) continue;

          // Tenta encaixar uma PRAÇA adaptada ao formato real do vão livre (até 96 praças!)
          if (placedPlazas.length < 96 && this._isClearLand(jx, jz, 10.5, false)) {
            let farFromPlazas = true;
            for (let pi = 0; pi < placedPlazas.length; pi++) {
              if (Math.hypot(placedPlazas[pi].x - jx, placedPlazas[pi].z - jz) < 62) {
                farFromPlazas = false;
                break;
              }
            }
            if (farFromPlazas) {
              // Mede os raios livres reais em 8 direções para adaptar o modelo da praça ao vão!
              const rays = [];
              let minR = Infinity, maxR = 0;
              for (let ri = 0; ri < 8; ri++) {
                const rr = measureClearRay(jx, jz, (ri / 8) * Math.PI * 2, 26);
                rays.push(rr);
                if (rr < minR) minR = rr;
                if (rr > maxR) maxR = rr;
              }

              if (minR >= 8.2) {
                const pIdx = placedPlazas.length;
                placedPlazas.push({ x: jx, z: jz });

                // Eixo mais longo (pares opostos 0-4, 1-5, 2-6, 3-7)
                let bestAxis = 0, bestAxisSpan = 0, perpSpan = minR * 2;
                for (let ai = 0; ai < 4; ai++) {
                  const span = rays[ai] + rays[ai + 4];
                  if (span > bestAxisSpan) {
                    bestAxisSpan = span;
                    bestAxis = ai;
                    perpSpan = rays[(ai + 2) % 4] + rays[(ai + 2) % 4 + 4];
                  }
                }
                const axisAngle = (bestAxis / 8) * Math.PI * 2;
                const aspectRatio = bestAxisSpan / Math.max(10, perpSpan);

                // Escolhe o modelo ideal conforme o formato do vão + rotação equilibrada entre os 5 tipos!
                let shapeType;
                if (aspectRatio >= 1.38) {
                  shapeType = (pIdx % 3 === 0) ? 'organic' : 'rectangular';
                } else if (maxR / Math.max(6, minR) >= 1.55) {
                  shapeType = (pIdx % 2 === 0) ? 'organic' : 'triangular';
                } else {
                  const cycle = ['square', 'circular', 'triangular', 'organic', 'rectangular'];
                  shapeType = cycle[pIdx % cycle.length];
                }

                const isGreen = (pIdx % 4 !== 0);
                const mainMat = isGreen ? this._parkLawnMat : plazaStoneMat;
                const safeR = Math.min(18, minR * 0.84);

                if (shapeType === 'rectangular') {
                  // PRAÇA RETANGULAR alinhada ao eixo livre do vão!
                  const hw = Math.min(20, Math.min(rays[bestAxis], rays[bestAxis + 4]) * 0.82);
                  const hh = Math.min(14, Math.min(rays[(bestAxis + 2) % 4], rays[(bestAxis + 2) % 4 + 4]) * 0.80);
                  const curbPts = makeRectPts(jx, jz, hw + 0.9, hh + 0.9, axisAngle);
                  const innerPts = makeRectPts(jx, jz, hw, hh, axisAngle);
                  addExtrudedSlab(curbPts, 0.46, 0.44, curbStoneMat);
                  addExtrudedSlab(innerPts, 0.52, 0.42, mainMat);
                  // Caminho central de pedra cruzando o retângulo
                  if (isGreen && hw >= 10) {
                    addExtrudedSlab(makeRectPts(jx, jz, hw * 0.98, 1.9, axisAngle), 0.56, 0.40, plazaStoneMat);
                  }
                  if (hw >= 11 && hh >= 8) addFountain(jx, jz, Math.min(4.0, hh * 0.36));
                  else addObelisk(jx, jz);
                  // Fileiras simétricas de árvores nos 4 cantos/bordas
                  for (const sx of [-0.68, 0.68]) {
                    for (const sy of [-0.65, 0.65]) {
                      const ca = Math.cos(axisAngle), sa = Math.sin(axisAngle);
                      const tx = jx + (sx * hw * ca - sy * hh * sa);
                      const tz = jz + (sx * hw * sa + sy * hh * ca);
                      if (canPlaceTree(tx, tz, 6.5)) registerTree(tx, tz, 0.82 + rand() * 0.45, Math.floor(rand() * 5));
                    }
                  }
                  addBench(jx + Math.cos(axisAngle) * (hw * 0.35), jz + Math.sin(axisAngle) * (hw * 0.35), axisAngle);
                } else if (shapeType === 'square') {
                  // PRAÇA QUADRADA clássica (Torg nórdico) com 4 canteiros ou praça cívica!
                  const hs = Math.min(15, safeR * 0.86);
                  const rot = axisAngle;
                  addExtrudedSlab(makeRectPts(jx, jz, hs + 0.95, hs + 0.95, rot), 0.46, 0.44, curbStoneMat);
                  addExtrudedSlab(makeRectPts(jx, jz, hs, hs, rot), 0.52, 0.42, mainMat);
                  if (isGreen && hs >= 8.5) {
                    addExtrudedSlab(makeRectPts(jx, jz, hs * 0.98, 1.8, rot), 0.56, 0.40, plazaStoneMat);
                    addExtrudedSlab(makeRectPts(jx, jz, 1.8, hs * 0.98, rot), 0.56, 0.40, plazaStoneMat);
                  }
                  if (pIdx % 2 === 0) addFountain(jx, jz, Math.min(4.2, hs * 0.36));
                  else addObelisk(jx, jz);
                  const ca = Math.cos(rot), sa = Math.sin(rot);
                  for (const sx of [-0.68, 0.68]) {
                    for (const sy of [-0.68, 0.68]) {
                      const tx = jx + (sx * hs * ca - sy * hs * sa);
                      const tz = jz + (sx * hs * sa + sy * hs * ca);
                      if (canPlaceTree(tx, tz, 6.5)) registerTree(tx, tz, 0.85 + rand() * 0.45, Math.floor(rand() * 5));
                    }
                  }
                } else if (shapeType === 'triangular') {
                  // PRAÇA TRIANGULAR (Trekantstorg — jardins em V / esquinas angulares!)
                  const tr = Math.min(16, safeR * 1.05);
                  const rot = axisAngle + rand() * 0.6;
                  addExtrudedSlab(makeTriPts(jx, jz, tr + 1.1, rot), 0.46, 0.44, curbStoneMat);
                  addExtrudedSlab(makeTriPts(jx, jz, tr, rot), 0.52, 0.42, mainMat);
                  if (tr >= 11) addObelisk(jx, jz);
                  else registerTree(jx, jz, 1.18, 0); // grande árvore focal central
                  for (let k = 0; k < 3; k++) {
                    const a = rot + (k / 3) * Math.PI * 2;
                    const tx = jx + Math.cos(a) * (tr * 0.58);
                    const tz = jz + Math.sin(a) * (tr * 0.58);
                    if (canPlaceTree(tx, tz, 6.5)) registerTree(tx, tz, 0.8 + rand() * 0.4, Math.floor(rand() * 5));
                  }
                } else if (shapeType === 'organic') {
                  // PRAÇA ORGÂNICA (Parkstråk) — contorno curvo suave seguindo exatamente os 8 raios livres do vão!
                  const outerOrg = [];
                  const innerOrg = [];
                  for (let si = 0; si < 16; si++) {
                    const rA = rays[Math.floor(si / 2) % 8];
                    const rB = rays[(Math.floor(si / 2) + 1) % 8];
                    const rawR = (si % 2 === 0) ? rA : (rA + rB) * 0.5;
                    const smoothR = Math.min(21, Math.max(6.5, rawR * 0.78));
                    const ang = (si / 16) * Math.PI * 2;
                    outerOrg.push([jx + Math.cos(ang) * (smoothR + 0.9), jz + Math.sin(ang) * (smoothR + 0.9)]);
                    innerOrg.push([jx + Math.cos(ang) * smoothR, jz + Math.sin(ang) * smoothR]);
                  }
                  addExtrudedSlab(outerOrg, 0.46, 0.44, curbStoneMat);
                  addExtrudedSlab(innerOrg, 0.52, 0.42, this._parkLawnMat);
                  if (minR >= 11.5) addFountain(jx, jz, 3.6);
                  // Bosquete orgânico de 5–7 árvores seguindo o formato natural da clareira
                  const orgTrees = 6;
                  for (let ti = 0; ti < orgTrees; ti++) {
                    const ang = (ti / orgTrees) * Math.PI * 2 + rand() * 0.35;
                    const rDir = rays[Math.floor(((ang / (Math.PI * 2)) * 8 + 8) % 8)];
                    const distT = Math.min(14, rDir * (0.35 + rand() * 0.3));
                    const tx = jx + Math.cos(ang) * distT;
                    const tz = jz + Math.sin(ang) * distT;
                    if (canPlaceTree(tx, tz, 6.5)) registerTree(tx, tz, 0.85 + rand() * 0.55, Math.floor(rand() * 5));
                  }
                } else {
                  // PRAÇA CIRCULAR clássica com fonte central e coroa de tílias
                  const cr = Math.min(16, safeR * 0.92);
                  const curb = new THREE.Mesh(new THREE.CylinderGeometry(cr + 0.9, cr + 1.05, 0.44, 22), curbStoneMat);
                  curb.position.set(jx, 0.68, jz);
                  this._urbanLifeGroup.add(curb);
                  const disc = new THREE.Mesh(new THREE.CylinderGeometry(cr, cr, 0.42, 22), mainMat);
                  disc.position.set(jx, 0.73, jz);
                  this._urbanLifeGroup.add(disc);
                  if (pIdx % 2 === 0) addFountain(jx, jz, Math.min(4.2, cr * 0.35));
                  else addObelisk(jx, jz);
                  for (let ti = 0; ti < 5; ti++) {
                    const ang = (ti / 5) * Math.PI * 2 + rand() * 0.25;
                    const tx = jx + Math.cos(ang) * (cr * 0.74);
                    const tz = jz + Math.sin(ang) * (cr * 0.74);
                    if (canPlaceTree(tx, tz, 6.8)) registerTree(tx, tz, 0.85 + rand() * 0.45, Math.floor(rand() * 5));
                  }
                }

                if (lampPositions.length < 760) {
                  lampPositions.push({ x: jx + Math.cos(axisAngle) * (safeR + 1.2), z: jz + Math.sin(axisAngle) * (safeR + 1.2) });
                  lampPositions.push({ x: jx - Math.cos(axisAngle) * (safeR + 1.2), z: jz - Math.sin(axisAngle) * (safeR + 1.2) });
                }
                continue;
              }
            }
          }

          // Arborização densa em pátios internos, esquinas, canteiros e vielas!
          if (treePositions.length < 9400 && rand() < 0.78 && this._isClearLand(jx, jz, 3.8, false) && canPlaceTree(jx, jz, 8.6)) {
            registerTree(jx, jz, 0.68 + rand() * 0.62, Math.floor(rand() * 5));
          }
        }
      }
    }

    // ---- 4. BOSQUES E BÉTULAS AO LONGO DOS CAMPOS AGRÍCOLAS (ÖSTRA LANDSBYGDEN) ----
    if (this._fieldRings) {
      for (let i = 0; i < this._fieldRings.length && treePositions.length < 11200; i++) {
        const fr = this._fieldRings[i];
        if (!fr || fr.length < 3) continue;
        for (let k = 0; k < fr.length; k += Math.max(1, Math.floor(fr.length / 4))) {
          const p = fr[k];
          if (treePositions.length >= 11200) break;
          if (this._isClearLand(p[0], p[1], 5.0, false) && canPlaceTree(p[0], p[1], 14)) {
            registerTree(p[0], p[1], 0.85 + rand() * 0.65, Math.floor(rand() * 5));
          }
        }
      }
    }

    // ---- 5. INSTANCED MESH DAS ÁRVORES NÓRDICAS (3 DRAW CALLS PARA ATÉ 11.200 ÁRVORES!) ----
    if (treePositions.length > 0) {
      const count = treePositions.length;
      const trunkGeo = new THREE.CylinderGeometry(0.40, 0.66, 4.2, 5);
      const trunkMat = new THREE.MeshLambertMaterial({ color: 0x695240 });
      const canopyGeo1 = new THREE.DodecahedronGeometry(3.2, 0);
      const canopyGeo2 = new THREE.DodecahedronGeometry(2.25, 0);
      const canopyMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      this._foliageMats.push(canopyMat);

      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
      const canopyMesh1 = new THREE.InstancedMesh(canopyGeo1, canopyMat, count);
      const canopyMesh2 = new THREE.InstancedMesh(canopyGeo2, canopyMat, count);

      const treePalette = [
        new THREE.Color(0x4a7b40), // Tília nórdica clássica
        new THREE.Color(0x639347), // Bétula primavera
        new THREE.Color(0x366039), // Pinheiro / parque escuro
        new THREE.Color(0x749e4d), // Verde ensolarado
        new THREE.Color(0x959948)  // Bétula dourada suave
      ];

      const dummy = new THREE.Object3D();
      for (let i = 0; i < count; i++) {
        const t = treePositions[i];
        const sc = t.scale;
        const tallBirch = (i % 4 === 0); // 25% das árvores são bétulas mais esguias e altas!
        const wSc = tallBirch ? sc * 0.82 : sc * 1.08;
        const hSc = tallBirch ? sc * 1.24 : sc * 0.96;

        dummy.position.set(t.x, 0.7 + 2.0 * hSc, t.z);
        dummy.rotation.set(0, (i * 1.618) % 6.28, 0);
        dummy.scale.set(sc * 0.95, hSc, sc * 0.95);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(t.x, 0.7 + 5.1 * hSc, t.z);
        dummy.rotation.set((i % 5) * 0.2, (i * 2.3) % 6.28, 0);
        dummy.scale.set(wSc, hSc * 0.92, wSc);
        dummy.updateMatrix();
        canopyMesh1.setMatrixAt(i, dummy.matrix);
        canopyMesh1.setColorAt(i, treePalette[t.toneIdx % treePalette.length]);

        const ang = (i * 2.4) % 6.28;
        dummy.position.set(t.x + Math.cos(ang) * 1.15 * wSc, 0.7 + 6.9 * hSc, t.z + Math.sin(ang) * 1.15 * wSc);
        dummy.scale.set(wSc * 0.86, hSc * 0.88, wSc * 0.86);
        dummy.updateMatrix();
        canopyMesh2.setMatrixAt(i, dummy.matrix);
        canopyMesh2.setColorAt(i, treePalette[(t.toneIdx + 1) % treePalette.length]);
      }

      trunkMesh.instanceMatrix.needsUpdate = true;
      canopyMesh1.instanceMatrix.needsUpdate = true;
      canopyMesh2.instanceMatrix.needsUpdate = true;
      if (canopyMesh1.instanceColor) canopyMesh1.instanceColor.needsUpdate = true;
      if (canopyMesh2.instanceColor) canopyMesh2.instanceColor.needsUpdate = true;

      this._urbanLifeGroup.add(trunkMesh);
      this._urbanLifeGroup.add(canopyMesh1);
      this._urbanLifeGroup.add(canopyMesh2);
    }

    // ---- 6. INSTANCED MESH DOS POSTES ESCANDINAVOS (2 DRAW CALLS — ACENDEM À NOITE!) ----
    if (lampPositions.length > 0) {
      const lCount = lampPositions.length;
      const postGeo = new THREE.CylinderGeometry(0.16, 0.24, 5.8, 5);
      const postMat = new THREE.MeshLambertMaterial({ color: 0x26313e });
      const globeGeo = new THREE.SphereGeometry(0.62, 6, 6);
      this._lampGlobeMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
        roughness: 0.3
      });

      const postMesh = new THREE.InstancedMesh(postGeo, postMat, lCount);
      const globeMesh = new THREE.InstancedMesh(globeGeo, this._lampGlobeMat, lCount);
      const dummy = new THREE.Object3D();

      for (let i = 0; i < lCount; i++) {
        const lp = lampPositions[i];
        const baseLy = (lp.y !== undefined ? lp.y : 0.50);
        dummy.position.set(lp.x, baseLy + 2.9, lp.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        postMesh.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lp.x, baseLy + 6.0, lp.z);
        dummy.updateMatrix();
        globeMesh.setMatrixAt(i, dummy.matrix);
      }
      postMesh.instanceMatrix.needsUpdate = true;
      globeMesh.instanceMatrix.needsUpdate = true;
      this._urbanLifeGroup.add(postMesh);
      this._urbanLifeGroup.add(globeMesh);
    }

    this.scene.add(this._urbanLifeGroup);
  }

  setRoofMode(mode) {
    this.roofMode = mode === 'realistic' ? 'realistic' : 'type';
    if (this.buildingsRoofsMesh) {
      this.buildingsRoofsMesh.geometry.setAttribute(
        'color',
        this.roofMode === 'realistic' ? this._roofAttrReal : this._roofAttrType
      );
      this.buildingsRoofsMesh.geometry.attributes.color.needsUpdate = true;
    }
  }

  setTheme(theme) {
    this.theme = theme || 'parchment';
    if (!this.scene) return;

    const isNight = this.theme === 'night';
    if (isNight) {
      const bg = new THREE.Color(0x091324);
      this.scene.background = bg;
      this.scene.fog = new THREE.FogExp2(0x091324, 0.00015);
      this.hemiLight.color.setHex(0x3a5480);
      this.hemiLight.groundColor.setHex(0x101827);
      this.hemiLight.intensity = 0.56;
      this.sunLight.color.setHex(0x9ec5ff);
      this.sunLight.intensity = 0.44;
      this.earthMat.color.setHex(0x233046);
      this.fieldsMat.color.setHex(0x1f3533);
      this.waterMat.color.setHex(0x0c2345);
      this.roadsMat.color.setHex(0x3a4a63);
      if (this._corniceMat) this._corniceMat.color.setHex(0x475569);
      if (this._sidewalkMat) this._sidewalkMat.color.setHex(0x3a465c);
      if (this._parkLawnMat) this._parkLawnMat.color.setHex(0x213d2e);
      for (const fm of this._foliageMats) fm.color.setHex(0x526b6e);
      if (this._lampGlobeMat) {
        this._lampGlobeMat.color.setHex(0xfef08a);
        this._lampGlobeMat.emissive.setHex(0xffc947);
        this._lampGlobeMat.emissiveIntensity = 2.2;
      }
      if (this._tramWindowMat) {
        this._tramWindowMat.emissive.setHex(0xfde047);
        this._tramWindowMat.emissiveIntensity = 1.35;
      }
      if (this._stationGlowMat) {
        this._stationGlowMat.emissive.setHex(0xfef08a);
        this._stationGlowMat.emissiveIntensity = 1.75;
      }
      if (this._quayDeckMat) this._quayDeckMat.color.setHex(0x3a485e);
      if (this._boatCabinGlowMat) {
        this._boatCabinGlowMat.emissive.setHex(0xfde047);
        this._boatCabinGlowMat.emissiveIntensity = 1.4;
      }
    } else if (this.theme === 'maps') {
      const bg = new THREE.Color(0xc2dff5);
      this.scene.background = bg;
      this.scene.fog = new THREE.FogExp2(0xcce4f7, 0.000105);
      this.hemiLight.color.setHex(0xffffff);
      this.hemiLight.groundColor.setHex(0x9aa6b5);
      this.hemiLight.intensity = 0.56;
      this.sunLight.color.setHex(0xfffaf0);
      this.sunLight.intensity = 0.70;
      this.earthMat.color.setHex(0xc9cfd6);
      this.fieldsMat.color.setHex(0xa8c98e);
      this.waterMat.color.setHex(0x3d88cc);
      this.roadsMat.color.setHex(0xd2d8de);
      if (this._corniceMat) this._corniceMat.color.setHex(0xf1f5f9);
      if (this._sidewalkMat) this._sidewalkMat.color.setHex(0xd4d9df);
      if (this._parkLawnMat) this._parkLawnMat.color.setHex(0x639851);
      for (const fm of this._foliageMats) fm.color.setHex(0xffffff);
      if (this._lampGlobeMat) {
        this._lampGlobeMat.color.setHex(0xf8fafc);
        this._lampGlobeMat.emissive.setHex(0x000000);
        this._lampGlobeMat.emissiveIntensity = 0;
      }
      if (this._tramWindowMat) {
        this._tramWindowMat.emissive.setHex(0x000000);
        this._tramWindowMat.emissiveIntensity = 0;
      }
      if (this._stationGlowMat) {
        this._stationGlowMat.emissive.setHex(0x000000);
        this._stationGlowMat.emissiveIntensity = 0;
      }
      if (this._quayDeckMat) this._quayDeckMat.color.setHex(0xd4d9df);
      if (this._boatCabinGlowMat) {
        this._boatCabinGlowMat.emissive.setHex(0x000000);
        this._boatCabinGlowMat.emissiveIntensity = 0;
      }
    } else {
      const bg = new THREE.Color(0xbad6de);
      this.scene.background = bg;
      this.scene.fog = new THREE.FogExp2(0xcadce0, 0.000105);
      this.hemiLight.color.setHex(0xf5f9ff);
      this.hemiLight.groundColor.setHex(0x8e7c62);
      this.hemiLight.intensity = 0.54;
      this.sunLight.color.setHex(0xfff0d4);
      this.sunLight.intensity = 0.72;
      this.earthMat.color.setHex(0xc8bfa8);
      this.fieldsMat.color.setHex(0xb2b580);
      this.waterMat.color.setHex(0x3d7d91);
      this.roadsMat.color.setHex(0xc8c3ba);
      if (this._corniceMat) this._corniceMat.color.setHex(0xece6d8);
      if (this._sidewalkMat) this._sidewalkMat.color.setHex(0xd5cdc0);
      if (this._parkLawnMat) this._parkLawnMat.color.setHex(0x5f8c4d);
      for (const fm of this._foliageMats) fm.color.setHex(0xffffff);
      if (this._lampGlobeMat) {
        this._lampGlobeMat.color.setHex(0xf8fafc);
        this._lampGlobeMat.emissive.setHex(0x000000);
        this._lampGlobeMat.emissiveIntensity = 0;
      }
      if (this._tramWindowMat) {
        this._tramWindowMat.emissive.setHex(0x000000);
        this._tramWindowMat.emissiveIntensity = 0;
      }
      if (this._stationGlowMat) {
        this._stationGlowMat.emissive.setHex(0x000000);
        this._stationGlowMat.emissiveIntensity = 0;
      }
      if (this._quayDeckMat) this._quayDeckMat.color.setHex(0xd0cbc0);
      if (this._boatCabinGlowMat) {
        this._boatCabinGlowMat.emissive.setHex(0x000000);
        this._boatCabinGlowMat.emissiveIntensity = 0;
      }
    }

    if (this._ralsWarmGlowMat) {
      this._ralsWarmGlowMat.emissiveIntensity = isNight ? 1.45 : 0.50;
    }
    if (this._stadiumGlowMat) {
      this._stadiumGlowMat.emissiveIntensity = isNight ? 1.45 : 0.42;
    }
    if (this._stadiumFloodMat) {
      this._stadiumFloodMat.emissiveIntensity = isNight ? 2.1 : 0.65;
    }
    if (this._airportWarmGlowMat) {
      this._airportWarmGlowMat.emissiveIntensity = isNight ? 1.55 : 0.45;
    }
    if (this._airportRunwayLightMat) {
      this._airportRunwayLightMat.emissiveIntensity = isNight ? 2.4 : 0.65;
    }
    if (this._airportTaxiLightMat) {
      this._airportTaxiLightMat.emissiveIntensity = isNight ? 2.2 : 0.60;
    }
    if (this._countrysideMat) {
      this._countrysideMat.color.setHex(isNight ? 0x3b4d5a : 0xffffff);
    }
    this._updateSkyDomeColors(this.theme);

    for (const mat of this._wallMats) {
      if (isNight) {
        mat.emissive.setHex(0xffd27d);
        mat.emissiveIntensity = 1.25;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
  }

  /**
   * Camada de Rua Inteligente (LOD): projeta rótulos limpos e clicáveis direto do 3D sem sobreposição!
   * - Vista aérea (dist > 650): apenas grandes marcos de Emelle (máx. 7)
   * - Vista próxima / Nível da Rua (dist <= 650): estabelecimentos e marcos mais próximos (máx. 12)
   */
  _updateLodLabels(now) {
    if (!this._labelsLayer || !this.active) return;
    if (!this.showLabels) {
      this._hideAllLodLabels();
      return;
    }
    if (now - this._lastLodUpdateAt < 65) return;
    this._lastLodUpdateAt = now;

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const isAdmin = this.getIsAdmin();
    const reg = (this._worldRef && this._worldRef.buildings) || {};

    const kindIcon = {
      shop: '🛍️',
      services: '💼',
      mixed: '🏬',
      industry: '🏭',
      warehouse: '📦',
      civic: '🏛️',
      cultural: '🎭',
      religious: '⛪',
      for_sale: '🏷️',
      residence: '🏠'
    };

    const candidates = [];
    const isImm = this._immMode !== 'free' && !(this._immMode === 'street' && this._street.pickDrop);
    const aerialOnly = !isImm && this.distance > 640;

    if (aerialOnly) {
      for (let i = 0; i < this._notableCache.length; i++) {
        const item = this._notableCache[i];
        if (item.secret && !isAdmin) continue;
        const d2 = (item.x - this.target.x) ** 2 + (item.z - this.target.z) ** 2;
        candidates.push({
          id: item.id,
          label: item.name,
          icon: /Slottet|Palácio/i.test(item.name) ? '👑' : (/Station/i.test(item.name) ? '🚆' : (kindIcon[item.kind] || '🏛️')),
          x: item.x,
          y: item.yTop + 4.5,
          z: item.z,
          priority: d2,
          isNotable: true
        });
      }
    } else {
      const searchR = isImm ? 145 : Math.max(130, Math.min(460, this.distance * 0.92));
      const cs = this.renderer2d._buildingCellSize || 120;
      const gx0 = Math.floor((this.target.x - searchR) / cs);
      const gx1 = Math.floor((this.target.x + searchR) / cs);
      const gy0 = Math.floor((this.target.z - searchR) / cs);
      const gy1 = Math.floor((this.target.z + searchR) / cs);
      const seen = new Set();

      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gy = gy0; gy <= gy1; gy++) {
          const cell = this.renderer2d._buildingGrid.get(gx + ',' + gy);
          if (!cell) continue;
          for (let ci = 0; ci < cell.length; ci++) {
            const b = cell[ci];
            if (seen.has(b.id)) continue;
            seen.add(b.id);
            const bData = reg[b.id];
            if (!bData || !bData.name || (bData.secret && !isAdmin)) continue;
            const dx = b.centroid[0] - this.target.x;
            const dz = b.centroid[1] - this.target.z;
            const d2 = dx * dx + dz * dz;
            if (d2 > searchR * searchR) continue;
            const cleanNm = bData.name.replace(/\s*\(.*?\)\s*/g, '').trim();
            if (!cleanNm) continue;
            const shortNm = cleanNm.length > 26 ? cleanNm.slice(0, 25) + '…' : cleanNm;
            candidates.push({
              id: b.id,
              label: shortNm,
              icon: /Slottet|Palácio/i.test(cleanNm) ? '👑' : (/Station/i.test(cleanNm) ? '🚆' : (kindIcon[bData.kind] || '📍')),
              x: b.centroid[0],
              y: (this._buildingHeights[b.id] || 10) + 3.2,
              z: b.centroid[1],
              priority: bData.notable ? d2 * 0.12 : d2,
              isNotable: Boolean(bData.notable)
            });
          }
        }
      }
    }

    // Sempre inclui os 3 grandes marcos ferroviários da Räls System nos rótulos 3D flutuantes!
    if (this._ralsGeo) {
      const es = this._ralsGeo.emelleStation;
      const rk = this._ralsGeo.riksplan;
      const ralsMarks = [
        { id: '__poi:poi_emelle_station', label: 'Emelle Station (Räls System)', icon: '🚆', x: es.poiPos[0], y: 23.5, z: es.poiPos[1] },
        { id: '__poi:poi_rals_depot', label: 'Räls System — Vagnhall', icon: '🔧', x: es.depotPoiPos[0], y: 17.5, z: es.depotPoiPos[1] },
        { id: '__poi:poi_riksplan_station', label: 'Emelle Riksplan Station', icon: '🚉', x: rk.poiPos[0], y: 15.5, z: rk.poiPos[1] }
      ];
      for (const rm of ralsMarks) {
        const d2 = (rm.x - this.target.x) ** 2 + (rm.z - this.target.z) ** 2;
        if (aerialOnly || d2 < 650 * 650) {
          candidates.push({ ...rm, priority: d2 * 0.08, isNotable: true });
        }
      }
    }
    if (this._stadiumGeo) {
      const sg = this._stadiumGeo;
      const d2 = (sg.poiPos[0] - this.target.x) ** 2 + (sg.poiPos[1] - this.target.z) ** 2;
      if (aerialOnly || d2 < 750 * 750) {
        candidates.push({
          id: '__poi:poi_emelle_arena',
          label: 'Toliv Nationalarena',
          icon: '🏟️',
          x: sg.poiPos[0],
          y: 34.0,
          z: sg.poiPos[1],
          priority: d2 * 0.07,
          isNotable: true
        });
      }
    }
    if (this._airportGeo) {
      const ag = this._airportGeo;
      const airMarks = [
        { id: '__poi:poi_emelle_airport', label: 'Emelle Airport (EME)', icon: '✈️', x: ag.poiPos[0], y: 24.0, z: ag.poiPos[1] },
        { id: '__poi:poi_airport_hangars', label: 'Toliv Technics Hangars', icon: '🛠️', x: ag.hangarsPoiPos[0], y: 24.0, z: ag.hangarsPoiPos[1] },
        { id: '__poi:poi_airport_cargo', label: 'Emelle Cargo City', icon: '📦', x: ag.cargoPoiPos[0], y: 18.0, z: ag.cargoPoiPos[1] },
        { id: '__poi:poi_airport_tower', label: 'ATC Tower (EME)', icon: '🗼', x: ag.towerPoiPos[0], y: 62.0, z: ag.towerPoiPos[1] }
      ];
      for (const am of airMarks) {
        const d2 = (am.x - this.target.x) ** 2 + (am.z - this.target.z) ** 2;
        if (aerialOnly || d2 < 1100 * 1100) {
          candidates.push({ ...am, priority: d2 * 0.06, isNotable: true });
        }
      }
    }

    candidates.sort((a, b) => a.priority - b.priority);

    const maxLabels = isImm ? 5 : (aerialOnly ? 7 : (this.distance < 210 ? 12 : 9));
    const placedBoxes = [];
    let used = 0;

    for (let i = 0; i < candidates.length && used < maxLabels; i++) {
      const c = candidates[i];
      this._projVec.set(c.x, c.y, c.z).project(this.camera);
      if (this._projVec.z < -1 || this._projVec.z > 1) continue;
      const sx = (this._projVec.x * 0.5 + 0.5) * w;
      const sy = (-this._projVec.y * 0.5 + 0.5) * h;

      // Margem segura longe das barras de busca/HUD superior e inferior
      const botSafe = isImm ? 175 : 118;
      if (sx < 75 || sx > w - 75 || sy < 78 || sy > h - botSafe) continue;

      const estW = Math.min(200, Math.max(76, c.label.length * 6.5 + 34));
      const estH = 26;
      const box = { l: sx - estW * 0.5 - 6, r: sx + estW * 0.5 + 6, t: sy - estH - 6, b: sy + 6 };

      let overlaps = false;
      for (let pb = 0; pb < placedBoxes.length; pb++) {
        const o = placedBoxes[pb];
        if (box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      placedBoxes.push(box);

      let el = this._labelPool[used];
      if (!el) {
        el = document.createElement('button');
        el.type = 'button';
        el.className = 'v3d-label';
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const bId = el.getAttribute('data-bid');
          if (bId) this.onSelectBuilding(bId);
        });
        this._labelsLayer.appendChild(el);
        this._labelPool.push(el);
      }

      if (el.getAttribute('data-bid') !== c.id) {
        el.setAttribute('data-bid', c.id);
        el.textContent = `${c.icon} ${c.label}`;
      }
      el.classList.toggle('is-notable', c.isNotable);
      el.style.display = 'inline-flex';
      el.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -100%)`;
      used++;
    }

    for (let j = used; j < this._labelPool.length; j++) {
      this._labelPool[j].style.display = 'none';
    }
  }

  highlightBuilding(bId, world) {
    if (this._highlightMesh) {
      this.scene.remove(this._highlightMesh);
      this._highlightMesh.geometry.dispose();
      this._highlightMesh = null;
    }
    if (!bId || !this.scene) return;
    const geo = this.renderer2d.buildingsById[bId];
    if (!geo) return;

    const bData = world && world.buildings ? world.buildings[bId] : null;
    const mpu = (world && world.metersPerUnit) || 1.6;
    const floors = this.renderer2d._getBuildingFloors(bId, bData, geo);
    const h = Math.max(2.9, floors * (3.2 / mpu) * 1.45) + 1.8;

    const shape = new THREE.Shape();
    geo.ring.forEach((p, idx) => idx === 0 ? shape.moveTo(p[0], -p[1]) : shape.lineTo(p[0], -p[1]));
    shape.closePath();

    const extGeo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    extGeo.rotateX(-Math.PI / 2);
    const edges = new THREE.EdgesGeometry(extGeo);
    const lineMat = new THREE.LineBasicMaterial({ color: 0xfde047, linewidth: 2 });
    this._highlightMesh = new THREE.LineSegments(edges, lineMat);
    this._highlightMesh.position.y = 0.6;
    extGeo.dispose();
    this.scene.add(this._highlightMesh);
  }

  open(world, x, y, zoom2d, theme, roofMode) {
    this.theme = theme || 'parchment';
    if (roofMode) this.roofMode = roofMode === 'type' ? 'type' : 'realistic';
    this.container.classList.remove('hidden');
    if (this._labelsLayer) this._labelsLayer.classList.remove('hidden');

    if (!this.initialized) {
      this._initScene(world);
    } else if (this._dirtyWorld) {
      this._rebuildDynamicWorld(world);
    } else {
      this._worldRef = world;
    }
    this.setTheme(this.theme);
    this.setRoofMode(this.roofMode);

    this.target.x = x;
    this.target.z = y;
    this.distance = Math.max(160, Math.min(2600, 420 / Math.max(0.14, zoom2d)));
    this.pitch = 0.56;
    this.active = true;
    this._lastLodUpdateAt = 0;
    this.resize();
    this._updateCameraTransform();

    this._lastTime = performance.now();
    this._startLoop();
  }

  close() {
    if (this._immMode !== 'free') {
      this._resetImmersiveInternal();
    }
    this.active = false;
    this._flyAnim = null;
    this._keys.clear();
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._hideAllLodLabels();
    if (this._labelsLayer) this._labelsLayer.classList.add('hidden');
    this.container.classList.add('hidden');
    return { x: this.target.x, y: this.target.z };
  }

  flyTo(wx, wz, targetDist, targetPitch, targetYaw, durationMs = 750) {
    if (!this.active) return;
    if (this._immMode === 'ride') {
      this.exitImmersiveMode(true);
    } else if (this._immMode === 'street') {
      // Em modo Rua, buscar um prédio ou marco leva você direto para a calçada diante dele!
      const spot = this._findNearestWalkable(wx, wz);
      this._street.x = spot.x;
      this._street.z = spot.z;
      this._street.walkTarget = null;
      this._street.pickDrop = false;
      this._street.yaw = Math.atan2(-(wx - spot.x), -(wz - spot.z));
      this._street.pitch = 0.06;
      this.target.x = spot.x;
      this.target.z = spot.z;
      this._applyImmersiveCameraOptics(true);
      this._emitImmersiveState();
      return;
    }
    const sTx = this.target.x, sTz = this.target.z;
    const sDist = this.distance, sPitch = this.pitch, sYaw = this.yaw;
    const eDist = Math.max(this.minDistance, Math.min(this.maxDistance, targetDist ?? 260));
    const ePitch = Math.max(this.minPitch, Math.min(this.maxPitch, targetPitch ?? 0.42));
    const eYaw = targetYaw !== undefined ? targetYaw : sYaw;
    const t0 = performance.now();

    this._flyAnim = (now) => {
      const t = Math.min(1, (now - t0) / durationMs);
      const e = 1 - Math.pow(1 - t, 3);
      this.target.x = sTx + (wx - sTx) * e;
      this.target.z = sTz + (wz - sTz) * e;
      this.distance = sDist * Math.pow(eDist / sDist, e);
      this.pitch = sPitch + (ePitch - sPitch) * e;
      this.yaw = sYaw + (eYaw - sYaw) * e;
      if (t >= 1) this._flyAnim = null;
    };
  }

  setStreetLevelView() {
    this.startStreetMode(this._street.subMode || 'walk');
  }

  setAerialView() {
    if (this._immMode !== 'free') this.exitImmersiveMode(true);
    this.flyTo(this.target.x, this.target.z, Math.max(this.distance, 780), 0.78, this.yaw, 520);
  }

  resetNorth() {
    if (this._immMode === 'street') {
      this._street.yaw = 0;
      this._street.pitch = 0.03;
      return;
    }
    if (this._immMode === 'ride') {
      this._ride.lookYaw = 0;
      this._ride.lookPitch = -0.02;
      return;
    }
    this.flyTo(this.target.x, this.target.z, this.distance, 0.56, 0, 480);
  }

  rotateStep(deltaRad) {
    if (this._immMode === 'street') {
      this._street.yaw += deltaRad;
      return;
    }
    if (this._immMode === 'ride') {
      this._ride.lookYaw += deltaRad;
      return;
    }
    this.flyTo(this.target.x, this.target.z, this.distance, this.pitch, this.yaw + deltaRad, 320);
  }

  // ==================== NAVEGAÇÃO IMERSIVA: MODO A BORDO + EXPLORAR A RUA ====================

  _buildImmersiveCursors() {
    this._immRaycaster = new THREE.Raycaster();

    // Cursor flutuante no pavimento ("Street View" ring) para clicar e caminhar/pedalar
    const curGroup = new THREE.Group();
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.15, 1.55, 28),
      new THREE.MeshBasicMaterial({ color: 0x0ea5e9, transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthTest: false })
    );
    outerRing.rotation.x = -Math.PI / 2;
    const innerDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 16),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthTest: false })
    );
    innerDot.rotation.x = -Math.PI / 2;
    curGroup.add(outerRing, innerDot);
    curGroup.renderOrder = 35;
    curGroup.visible = false;
    this._walkCursorMesh = curGroup;
    this.scene.add(curGroup);

    // Marcador de destino ativo quando o jogador clica no chão para ir até lá
    const goalGroup = new THREE.Group();
    const gRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.45, 28),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthTest: false })
    );
    gRing.rotation.x = -Math.PI / 2;
    const gRing2 = new THREE.Mesh(
      new THREE.RingGeometry(1.85, 2.05, 28),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthTest: false })
    );
    gRing2.rotation.x = -Math.PI / 2;
    goalGroup.add(gRing, gRing2);
    goalGroup.renderOrder = 34;
    goalGroup.visible = false;
    this._walkGoalMesh = goalGroup;
    this.scene.add(goalGroup);
  }

  getImmersiveMode() {
    return this._immMode;
  }

  _applyImmersiveCameraOptics(isFirstPerson) {
    if (!this.camera) return;
    const targetNear = isFirstPerson ? 0.45 : 4.0;
    const targetFov = isFirstPerson ? 62 : 50;
    if (Math.abs(this.camera.near - targetNear) > 0.05 || Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.near = targetNear;
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
  }

  _resetImmersiveInternal() {
    this._immMode = 'free';
    this._street.walkTarget = null;
    this._street.pickDrop = false;
    if (this._walkCursorMesh) this._walkCursorMesh.visible = false;
    if (this._walkGoalMesh) this._walkGoalMesh.visible = false;
    this._applyImmersiveCameraOptics(false);
    this._emitImmersiveState();
  }

  _emitImmersiveState() {
    this.onImmersiveChange({
      mode: this._immMode,
      ride: { ...this._ride },
      street: {
        subMode: this._street.subMode,
        pickDrop: this._street.pickDrop
      }
    });
  }

  startRide(vehicle = 'tram', view = null) {
    if (!this.active) return;
    this._flyAnim = null;
    this._immMode = 'ride';
    this._ride.vehicle = vehicle || this._ride.vehicle || 'tram';
    if (view) this._ride.view = view;
    this._ride.paused = false;
    this._ride.lookYaw = this._ride.view === 'left' ? Math.PI * 0.48 : (this._ride.view === 'right' ? -Math.PI * 0.48 : 0);
    this._ride.lookPitch = this._ride.view === 'chase' ? -0.14 : -0.02;
    this._street.walkTarget = null;
    this._street.pickDrop = false;
    if (this._walkCursorMesh) this._walkCursorMesh.visible = false;
    if (this._walkGoalMesh) this._walkGoalMesh.visible = false;
    this._applyImmersiveCameraOptics(true);
    this._lastImmHudAt = 0;
    this._lastLodUpdateAt = 0;
    this._emitImmersiveState();
  }

  setRideView(view) {
    if (!['cab', 'left', 'right', 'chase'].includes(view)) return;
    this._ride.view = view;
    this._ride.lookYaw = view === 'left' ? Math.PI * 0.48 : (view === 'right' ? -Math.PI * 0.48 : 0);
    this._ride.lookPitch = view === 'chase' ? -0.15 : -0.02;
    this._emitImmersiveState();
  }

  setRideSpeed(mul) {
    this._ride.speedMul = Math.max(0.5, Math.min(4, Number(mul) || 1));
    this._ride.paused = false;
    this._emitImmersiveState();
  }

  toggleRidePause() {
    this._ride.paused = !this._ride.paused;
    this._emitImmersiveState();
  }

  startStreetMode(subMode = 'walk', wx = null, wz = null) {
    if (!this.active) return;
    this._flyAnim = null;
    let baseX = wx !== null ? wx : this.target.x;
    let baseZ = wz !== null ? wz : this.target.z;
    // Se sair direto do Modo A Bordo (bonde/trem), desce na calçada lateral fora dos trilhos!
    if (this._immMode === 'ride' && wx === null && wz === null) {
      const sideX = Math.cos(this.yaw);
      const sideZ = -Math.sin(this.yaw);
      baseX += sideX * 5.2;
      baseZ += sideZ * 5.2;
    }
    const spot = this._findNearestOpenStreet(baseX, baseZ, true);

    this._immMode = 'street';
    this._street.subMode = (subMode === 'bike') ? 'bike' : 'walk';
    this._street.x = spot.x;
    this._street.z = spot.z;
    this._street.walkTarget = null;
    this._street.pickDrop = false;
    this._street.bobPhase = 0;
    this._street.curSpeed = 0;
    // Se a câmera atual estaria olhando para uma parede próxima ou se realocou para uma rua aberta, alinha ao longo da via!
    const fwdClear = this._measureClearRay(spot.x, spot.z, -Math.sin(this.yaw), -Math.cos(this.yaw), 16);
    this._street.yaw = (spot.snapped || fwdClear < 11) && spot.suggestedYaw !== null ? spot.suggestedYaw : this.yaw;
    this._street.pitch = 0.03;
    this.target.x = spot.x;
    this.target.z = spot.z;

    if (this._walkGoalMesh) this._walkGoalMesh.visible = false;
    this._applyImmersiveCameraOptics(true);
    this._lastImmHudAt = 0;
    this._lastLodUpdateAt = 0;
    this._emitImmersiveState();
  }

  setStreetSubMode(subMode) {
    if (this._immMode !== 'street') {
      this.startStreetMode(subMode);
      return;
    }
    this._street.subMode = (subMode === 'bike') ? 'bike' : 'walk';
    this._emitImmersiveState();
  }

  setStreetPickDrop(enabled) {
    if (this._immMode !== 'street') return;
    this._street.pickDrop = Boolean(enabled);
    this._street.walkTarget = null;
    if (this._walkGoalMesh) this._walkGoalMesh.visible = false;
    if (this._street.pickDrop) {
      // Sobe suavemente para visão oblíqua de escolha de rua!
      this.target.x = this._street.x;
      this.target.z = this._street.z;
      this.distance = 245;
      this.pitch = 0.68;
      this.yaw = this._street.yaw;
      this._applyImmersiveCameraOptics(false);
    } else {
      this._applyImmersiveCameraOptics(true);
    }
    this._emitImmersiveState();
  }

  exitImmersiveMode(silentFly = false) {
    if (this._immMode === 'free') return;
    const cx = this.target.x;
    const cz = this.target.z;
    const curYaw = this._immMode === 'street' ? this._street.yaw : this.yaw;
    this._resetImmersiveInternal();
    this.target.x = cx;
    this.target.z = cz;
    this.yaw = curYaw;
    if (!silentFly) {
      this.distance = 95;
      this.pitch = 0.24;
      this.flyTo(cx, cz, 260, 0.48, curYaw, 480);
    }
    this._lastLodUpdateAt = 0;
  }

  _isInsideAnyBuildingBuffer(x, z, margin = 1.15) {
    const grid = this.renderer2d && this.renderer2d._buildingGrid;
    if (!grid) return false;
    const cs = this.renderer2d._buildingCellSize || 120;
    const gx = Math.floor(x / cs);
    const gy = Math.floor(z / cs);
    const checks = [[x, z], [x + margin, z], [x - margin, z], [x, z + margin], [x, z - margin]];

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const cell = grid.get((gx + dx) + ',' + (gy + dy));
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          const bb = b.bounds;
          if (x + margin < bb.minX || x - margin > bb.maxX || z + margin < bb.minY || z - margin > bb.maxY) continue;
          for (let ci = 0; ci < checks.length; ci++) {
            if (EmelleGeo.pointInPolygon(checks[ci], b.ring)) return true;
          }
        }
      }
    }
    return false;
  }

  _isOnBridgeCorridor(x, z) {
    if (this._baseRoadLines) {
      for (let i = 0; i < this._baseRoadLines.length; i++) {
        if (EmelleGeo.pointToPolylineDistance([x, z], this._baseRoadLines[i]) < 10.5) return true;
      }
    }
    if (this._ringWallPts && this._ringWallPts.length >= 2) {
      if (EmelleGeo.pointToPolylineDistance([x, z], this._ringWallPts) < 9.5) return true;
    }
    return false;
  }

  _canWalkAt(x, z) {
    if (x < -9000 || x > 9000 || z < -9000 || z > 5200) return false;
    if (this._isInsideAnyBuildingBuffer(x, z, 1.15)) return false;

    // Permite caminhar no Porto, Terminal de Cruzeiros, Marina e Guarda Costeira mesmo sobre o aterro costeiro
    const onPort = this._deepPortGeo && this._deepPortGeo.isInsidePort(x, z, 2);
    const onCivicQuay = this._civicLandmarksGeo && this._civicLandmarksGeo.isInsideAnyCivicLandmark(x, z, 2);

    if (!onPort && !onCivicQuay) {
      if (this._isInCoastWater(x, z)) {
        if (!this._isOnBridgeCorridor(x, z)) return false;
      }
      if (this._riverCoords && this._riverCoords.length >= 2) {
        const dRiv = EmelleGeo.pointToPolylineDistance([x, z], this._riverCoords);
        if (dRiv < (this._riverCarveWidth || 104) * 0.5 - 2.0) {
          if (!this._isOnBridgeCorridor(x, z)) return false;
        }
      }
    }
    return true;
  }

  _measureClearRay(x, z, dx, dz, maxDist = 28) {
    for (let d = 3.5; d <= maxDist; d += 3.5) {
      if (!this._canWalkAt(x + dx * d, z + dz * d)) return d - 3.5;
    }
    return maxDist;
  }

  /**
   * Avalia se um ponto está em uma via/praça aberta de verdade (e NÃO preso num pátio interno fechado!).
   * Pátios internos fechados (innergård) têm paredes em todas as direções em < 18u; ruas abertas têm
   * ao menos 2 raios livres >= 24u em direções distintas (ou vista ampla >= 34u).
   */
  _evaluateOpenness(x, z) {
    let openRays = 0;
    let bestDist = 0;
    let bestYaw = null;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const dx = Math.cos(ang), dz = Math.sin(ang);
      const clr = this._measureClearRay(x, z, dx, dz, 36);
      if (clr >= 22) openRays++;
      if (clr > bestDist) {
        bestDist = clr;
        bestYaw = Math.atan2(-dx, -dz);
      }
    }
    return {
      isOpen: openRays >= 2 || bestDist >= 32,
      openRays,
      bestDist,
      bestYaw
    };
  }

  _collectAllOpenStreetPolylines() {
    const lines = [];
    if (this._baseRoadLines) {
      for (const rl of this._baseRoadLines) lines.push({ pts: rl, sideOff: 0 });
    }
    if (this._worldRef && Array.isArray(this._worldRef.streets)) {
      for (const st of this._worldRef.streets) {
        if (st && st.points && st.points.length >= 2) lines.push({ pts: st.points, sideOff: 0 });
      }
    }
    if (this._ringWallPts && this._ringWallPts.length >= 2) {
      lines.push({ pts: this._ringWallPts, sideOff: 6.2 });
    }
    if (this._deepPortGeo && this._deepPortGeo.portRoads) {
      for (const pr of this._deepPortGeo.portRoads) lines.push({ pts: pr, sideOff: 0 });
    }
    if (this._airportGeo) {
      lines.push({ pts: this._airportGeo.accessSouthRoad, sideOff: 0 });
      lines.push({ pts: this._airportGeo.accessCargoNorthRoad, sideOff: 0 });
    }
    if (this._civicLandmarksGeo) {
      const cl = this._civicLandmarksGeo;
      for (const sec of [cl.hospital, cl.park, cl.waterPlant, cl.cruiseMarina, cl.mall]) {
        if (sec && Array.isArray(sec.accessRoads)) {
          for (const r of sec.accessRoads) lines.push({ pts: r, sideOff: 0 });
        }
      }
    }
    if (this._industrialParksGeo && Array.isArray(this._industrialParksGeo.parks)) {
      for (const pk of this._industrialParksGeo.parks) {
        if (pk && Array.isArray(pk.accessRoads)) {
          for (const r of pk.accessRoads) lines.push({ pts: r, sideOff: 0 });
        }
      }
    }
    return lines;
  }

  _findNearestOpenStreet(wx, wz, preferRoadSnap = true) {
    // 1. Se o próprio ponto já está em uma rua/praça/orla verdadeiramente aberta (não em pátio fechado), fica ali!
    if (this._canWalkAt(wx, wz)) {
      const op = this._evaluateOpenness(wx, wz);
      if (op.isOpen) {
        return { x: wx, z: wz, snapped: false, suggestedYaw: op.bestYaw };
      }
    }

    // 2. Procura o ponto mais próximo nas vias arteriais, ruas nomeadas e orla (Kajpromenaden)
    if (preferRoadSnap) {
      const streetLines = this._collectAllOpenStreetPolylines();
      let bestDist = 260;
      let bestCand = null;
      for (let li = 0; li < streetLines.length; li++) {
        const entry = streetLines[li];
        const pts = entry.pts;
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i], b = pts[i + 1];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const l2 = dx * dx + dz * dz;
          if (l2 < 1e-4) continue;
          const t = Math.max(0, Math.min(1, ((wx - a[0]) * dx + (wz - a[1]) * dz) / l2));
          const len = Math.sqrt(l2);
          const tx = dx / len, tz = dz / len;
          const nx = -tz, nz = tx;
          const px = a[0] + dx * t + nx * entry.sideOff;
          const pz = a[1] + dz * t + nz * entry.sideOff;
          const d = Math.hypot(wx - px, wz - pz);
          if (d < bestDist) {
            // Verifica se o ponto na rua é caminhável e aberto (tenta pequeno deslocamento lateral se preciso)
            const tryOffsets = [0, 3.2, -3.2, 6.0, -6.0];
            for (const off of tryOffsets) {
              const cx = px + nx * off, cz = pz + nz * off;
              if (this._canWalkAt(cx, cz) && this._evaluateOpenness(cx, cz).isOpen) {
                bestDist = d;
                bestCand = { x: cx, z: cz, snapped: true, suggestedYaw: Math.atan2(-tx, -tz) };
                break;
              }
            }
          }
        }
      }
      if (bestCand) return bestCand;
    }

    // 3. Busca em espiral exigindo espaço aberto com saída (ignora 100% os pátios internos fechados!)
    for (let r = 5; r <= 240; r += 5.5) {
      const steps = Math.max(12, Math.min(36, Math.round(r * 0.6)));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const tx = wx + Math.cos(a) * r;
        const tz = wz + Math.sin(a) * r;
        if (!this._canWalkAt(tx, tz)) continue;
        const op = this._evaluateOpenness(tx, tz);
        if (op.isOpen) {
          return { x: tx, z: tz, snapped: true, suggestedYaw: op.bestYaw };
        }
      }
    }

    // Fallback garantido na orla aberta histórica (Kajpromenaden)
    return { x: -240, z: 220, snapped: true, suggestedYaw: -Math.PI * 0.5 };
  }

  _findNearestWalkable(wx, wz) {
    return this._findNearestOpenStreet(wx, wz, true);
  }

  _getStreetGroundY(x, z) {
    let y = 0.55;
    // Elevação suave nas pontes sobre o Rio Emelle
    if (this._riverCoords && this._riverCoords.length >= 2) {
      const halfRiv = (this._riverCarveWidth || 104) * 0.5;
      const rampDist = halfRiv + 28;
      const dRiv = EmelleGeo.pointToPolylineDistance([x, z], this._riverCoords);
      if (dRiv < rampDist) {
        const u = Math.max(0, Math.min(1, 1 - dRiv / rampDist));
        const arch = Math.sin(u * Math.PI * 0.5);
        y = Math.max(y, 0.55 + arch * arch * 2.15);
      }
    }
    // Terreno suave nos prados e colinas fora da malha urbana
    if (this._sampleTerrain) {
      const tr = this._sampleTerrain(x, z);
      if (tr && tr.y > y) y = tr.y;
    }
    return y;
  }

  _updateStreetMovement(dt, now) {
    const st = this._street;
    if (st.pickDrop) {
      // Em modo "Escolher Rua", usa navegação aérea temporária até o jogador clicar na rua
      this._updateCameraTransformFree();
      return;
    }

    const sprint = this._keys.has('ShiftLeft') || this._keys.has('ShiftRight');
    const maxSpd = st.subMode === 'bike' ? (sprint ? 29.0 : 18.5) : (sprint ? 13.5 : 7.6);

    const fwdX = -Math.sin(st.yaw);
    const fwdZ = -Math.cos(st.yaw);
    const rightX = Math.cos(st.yaw);
    const rightZ = -Math.sin(st.yaw);

    let mx = 0, mz = 0;
    if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) { mx += fwdX; mz += fwdZ; }
    if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) { mx -= fwdX; mz -= fwdZ; }
    if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) { mx -= rightX; mz -= rightZ; }
    if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) { mx += rightX; mz += rightZ; }
    if (this._keys.has('KeyQ')) st.yaw += 1.75 * dt;
    if (this._keys.has('KeyE')) st.yaw -= 1.75 * dt;

    let moving = false;
    if (mx !== 0 || mz !== 0) {
      // Controle manual cancela auto-caminhada do clique no chão
      st.walkTarget = null;
      const len = Math.hypot(mx, mz) || 1;
      mx /= len; mz /= len;
      moving = true;
    } else if (st.walkTarget) {
      const dx = st.walkTarget[0] - st.x;
      const dz = st.walkTarget[1] - st.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1.8) {
        st.walkTarget = null;
      } else {
        mx = dx / dist;
        mz = dz / dist;
        moving = true;
        // Gira suavemente a visão na direção do ponto clicado
        const desiredYaw = Math.atan2(-mx, -mz);
        let diff = desiredYaw - st.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        st.yaw += diff * Math.min(1, dt * 4.2);
      }
    }

    const targetSpd = moving ? maxSpd : 0;
    st.curSpeed += (targetSpd - st.curSpeed) * Math.min(1, dt * (moving ? 7.5 : 10.0));

    if (st.curSpeed > 0.08 && moving) {
      const step = st.curSpeed * dt;
      const nx = st.x + mx * step;
      const nz = st.z + mz * step;
      if (this._canWalkAt(nx, nz)) {
        st.x = nx;
        st.z = nz;
      } else if (this._canWalkAt(nx, st.z)) {
        st.x = nx;
      } else if (this._canWalkAt(st.x, nz)) {
        st.z = nz;
      } else {
        st.walkTarget = null;
        st.curSpeed = 0;
      }
      if (st.subMode === 'walk') {
        st.bobPhase += dt * (sprint ? 12.5 : 8.5);
      }
    }

    // Atualiza marcador visual do destino clicado no chão
    if (this._walkGoalMesh) {
      if (st.walkTarget) {
        const gy = this._getStreetGroundY(st.walkTarget[0], st.walkTarget[1]) + 0.16;
        this._walkGoalMesh.position.set(st.walkTarget[0], gy, st.walkTarget[1]);
        const pulse = 1.0 + Math.sin(now * 0.006) * 0.12;
        this._walkGoalMesh.scale.set(pulse, 1, pulse);
        this._walkGoalMesh.visible = true;
      } else {
        this._walkGoalMesh.visible = false;
      }
    }

    const groundY = this._getStreetGroundY(st.x, st.z);
    const bob = (st.subMode === 'walk' && st.curSpeed > 0.6) ? Math.sin(st.bobPhase) * 0.075 : 0;
    const eyeH = (st.subMode === 'bike' ? 2.25 : 1.85) + bob;
    const eyeY = groundY + eyeH;

    st.pitch = Math.max(-0.58, Math.min(1.05, st.pitch));
    const cp = Math.cos(st.pitch);
    const lookX = st.x - Math.sin(st.yaw) * cp * 30;
    const lookY = eyeY + Math.sin(st.pitch) * 30;
    const lookZ = st.z - Math.cos(st.yaw) * cp * 30;

    this.target.x = st.x;
    this.target.z = st.z;
    this.yaw = st.yaw;
    this.camera.position.set(st.x, eyeY, st.z);
    this.camera.lookAt(lookX, lookY, lookZ);
    if (this._skyDome) this._skyDome.position.set(st.x, 0, st.z);
    this.onCameraMove(st.x, st.z, st.yaw, Math.max(0, st.pitch));
  }

  _getRideVehiclePose() {
    const vKey = this._ride.vehicle;
    const view = this._ride.view;
    const mpu = (this._worldRef && this._worldRef.metersPerUnit) || 1.6;

    // 1. Bonde Circular R1 (Ringlinjen)
    if (vKey === 'tram' && this._ringTrams && this._ringTrams.length) {
      const tr = this._ringTrams[0];
      const total = this._ringTotalLen || 1;
      const sampleS = view === 'cab' ? (tr.s + tr.dir * 8.4)
        : (view === 'chase' ? (tr.s - tr.dir * 16.5) : tr.s);
      const p = this._sampleRingAt(sampleS);
      const ftx = p.tx * tr.dir, ftz = p.tz * tr.dir;
      const rx = -ftz, rz = ftx;
      const lat = view === 'left' ? -1.42 : (view === 'right' ? 1.42 : 0);
      const yOff = view === 'chase' ? 7.6 : (view === 'cab' ? 2.45 : 2.30);

      // Próxima estação no sentido do bonde
      let nearDist = Infinity, nearIdx = 0;
      const stops = this._ringStopS || [];
      for (let i = 0; i < stops.length; i++) {
        let ahead = tr.dir === 1 ? (stops[i] - tr.s) : (tr.s - stops[i]);
        ahead = ((ahead % total) + total) % total;
        if (ahead < nearDist) { nearDist = ahead; nearIdx = i; }
      }
      const stopName = (this._ringStopNames && this._ringStopNames[nearIdx]) || `Estação #${nearIdx + 1}`;
      const statusText = tr.dwellLeft > 0 ? `Embarcando em ${stopName}` : `Próxima parada: ${stopName}`;
      return {
        x: p.x + p.nx * tr.trackOffset + rx * lat,
        y: p.y + yOff,
        z: p.z + p.nz * tr.trackOffset + rz * lat,
        ftx, ftz,
        slopeY: p.slopeY * tr.dir,
        lineName: 'R1 · Ringlinjen (Bonde Circular)',
        statusText,
        distMeters: Math.round(nearDist * mpu),
        speedKmh: Math.round(tr.speed * mpu * 3.6)
      };
    }

    // 2. Trem Metropolitano Räls System (TTK Pendeltåg)
    if (vKey === 'rals' && this._ralsTrains && this._ralsTrains.length) {
      const tr = this._ralsTrains[0];
      const halfTrain = (tr.carMeshes.length - 1) * 0.5 * 12.1;
      const sampleS = view === 'cab' ? (tr.s + tr.dir * (halfTrain + 6.4))
        : (view === 'chase' ? (tr.s - tr.dir * (halfTrain + 22)) : tr.s);
      const sm = this._sampleRalsAt(sampleS);
      const laneOff = tr.dir > 0 ? 1.7 : -1.7;
      const ftx = sm.tx * tr.dir, ftz = sm.tz * tr.dir;
      const rx = -ftz, rz = ftx;
      const lat = view === 'left' ? -2.0 : (view === 'right' ? 2.0 : 0);
      const yOff = view === 'chase' ? 11.5 : 3.2;

      const stopNames = ['Emelle Riksplan Station', 'Emelle Station (Central)'];
      const destName = tr.dir > 0 ? stopNames[1] : stopNames[0];
      const destS = tr.dir > 0 ? (tr.stops[tr.stops.length - 1] || tr.maxS) : (tr.stops[0] || tr.minS);
      const distU = Math.max(0, Math.abs(destS - tr.s));
      const statusText = tr.dwell > 0 ? `Parado na plataforma (${tr.s < 800 ? stopNames[0] : stopNames[1]})` : `Sentido: ${destName}`;
      return {
        x: sm.x + sm.nx * laneOff + rx * lat,
        y: sm.y + yOff,
        z: sm.z + sm.nz * laneOff + rz * lat,
        ftx, ftz,
        slopeY: 0,
        lineName: 'RS1 · Räls System (TTK Pendeltåg)',
        statusText,
        distMeters: Math.round(distU * mpu),
        speedKmh: Math.round((tr.curSpeed || 0) * mpu * 3.6)
      };
    }

    // 3. Trem de Carga Hamnbanan (Porto Internacional)
    if (vKey === 'freight' && this._portFreightTrain && this._portRailSamples) {
      const tr = this._portFreightTrain;
      const sampleS = view === 'cab' ? (tr.s + tr.dir * 5.4)
        : (view === 'chase' ? (tr.s - tr.dir * 26) : tr.s);
      const sm = this._samplePortRailAt(sampleS);
      const ftx = sm.tx * tr.dir, ftz = sm.tz * tr.dir;
      const rx = -ftz, rz = ftx;
      const lat = view === 'left' ? -1.65 : (view === 'right' ? 1.65 : 0);
      const yOff = view === 'chase' ? 12.0 : 3.4;

      const destName = tr.dir > 0 ? 'Emelle Internationella Hamn' : 'Entroncamento Räls System';
      const distU = tr.dir > 0 ? Math.max(0, (this._portRailLen - 160) - tr.s) : Math.max(0, tr.s - 140);
      const statusText = tr.dwell > 0 ? `Manobra de contêineres (${tr.dir > 0 ? 'Räls' : 'Porto'})` : `Destino: ${destName}`;
      return {
        x: sm.x + rx * lat,
        y: 0.65 + yOff,
        z: sm.z + rz * lat,
        ftx, ftz,
        slopeY: 0,
        lineName: 'H1 · Hamnbanan (Carga Portuária)',
        statusText,
        distMeters: Math.round(distU * mpu),
        speedKmh: tr.dwell > 0 ? 0 : Math.round(tr.speed * mpu * 3.6)
      };
    }

    // 4. Balsa da Baía de Emelle (B1 · Skärgårdsfärja)
    if (this._bayVessels && this._bayVessels.length) {
      const v = this._bayVessels[0];
      const wy = this._waterY ?? -2.35;
      const ang = -v.mesh.rotation.y;
      const ftx = Math.cos(ang), ftz = Math.sin(ang);
      const rx = -ftz, rz = ftx;
      const fwdOff = view === 'cab' ? 12.0 : (view === 'chase' ? -27.0 : 0);
      const lat = view === 'left' ? -3.8 : (view === 'right' ? 3.8 : 0);
      const yOff = view === 'chase' ? 12.5 : (view === 'cab' ? 4.8 : 4.1);
      const destName = v.dir > 0 ? 'Emelle Färje- & Kryssningsterminal' : 'Södra Hamnen · Cais Histórico';
      return {
        x: v.mesh.position.x + ftx * fwdOff + rx * lat,
        y: wy + yOff,
        z: v.mesh.position.z + ftz * fwdOff + rz * lat,
        ftx, ftz,
        slopeY: 0,
        lineName: 'B1 · Balsa da Baía de Emelle',
        statusText: `Navegando para ${destName}`,
        distMeters: Math.round((v.dir > 0 ? (1 - v.t) : v.t) * 2800),
        speedKmh: 28
      };
    }
    return null;
  }

  _updateRideCamera() {
    const pose = this._getRideVehiclePose();
    if (!pose) {
      this._updateCameraTransformFree();
      return null;
    }

    // Orientação base da frente do veículo + rotação livre da cabeça (arrastar com mouse)
    const baseYaw = Math.atan2(-pose.ftx, -pose.ftz);
    const totalYaw = baseYaw + this._ride.lookYaw;
    const pitch = Math.max(-0.55, Math.min(0.85, this._ride.lookPitch + (pose.slopeY || 0) * 0.45));
    const cp = Math.cos(pitch);

    const lookX = pose.x - Math.sin(totalYaw) * cp * 45;
    const lookY = pose.y + Math.sin(pitch) * 45;
    const lookZ = pose.z - Math.cos(totalYaw) * cp * 45;

    this.target.x = pose.x;
    this.target.z = pose.z;
    this.yaw = totalYaw;
    this.camera.position.set(pose.x, pose.y, pose.z);
    this.camera.lookAt(lookX, lookY, lookZ);
    if (this._skyDome) this._skyDome.position.set(pose.x, 0, pose.z);
    this.onCameraMove(pose.x, pose.z, totalYaw, Math.max(0, pitch));
    return pose;
  }

  _emitImmersiveHud(now, ridePose) {
    if (this._immMode === 'free') return;
    if (now - this._lastImmHudAt < 180) return;
    this._lastImmHudAt = now;

    if (this._immMode === 'ride' && ridePose) {
      this.onImmersiveHud({
        mode: 'ride',
        vehicle: this._ride.vehicle,
        view: this._ride.view,
        speedMul: this._ride.speedMul,
        paused: this._ride.paused,
        lineName: ridePose.lineName,
        statusText: ridePose.statusText,
        distMeters: ridePose.distMeters,
        speedKmh: ridePose.speedKmh
      });
    } else if (this._immMode === 'street') {
      const st = this._street;
      const mpu = (this._worldRef && this._worldRef.metersPerUnit) || 1.6;
      const dist = EmelleGeo.findDistrictAt([st.x, st.z], this.renderer2d.districts);
      let distName = 'Emelle';
      if (dist) {
        const regD = this._worldRef && this._worldRef.districts && this._worldRef.districts[dist.id];
        distName = (regD && regD.displayName) || dist.rawName || 'Emelle';
      } else if (this._deepPortGeo && this._deepPortGeo.isInsidePort(st.x, st.z, 25)) {
        distName = 'Emelle Internationella Hamn';
      } else if (this._airportGeo && st.x < -2100) {
        distName = 'Emelle Airport (EME)';
      }

      // Rua nomeada mais próxima (O(62) < 0.05ms!)
      let nearestStreet = '';
      let bestStreetDist = 42;
      const streets = (this._worldRef && this._worldRef.streets) || [];
      for (let i = 0; i < streets.length; i++) {
        const sObj = streets[i];
        if (!sObj || !sObj.name || !sObj.points || sObj.points.length < 2) continue;
        const d = EmelleGeo.pointToPolylineDistance([st.x, st.z], sObj.points);
        if (d < bestStreetDist) {
          bestStreetDist = d;
          nearestStreet = sObj.name;
        }
      }

      // Bússola em 8 pontos cardeais
      const deg = (((Math.round((-st.yaw * 180) / Math.PI)) % 360) + 360) % 360;
      const dirs = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
      const compass = dirs[Math.round(deg / 45) % 8];

      this.onImmersiveHud({
        mode: 'street',
        subMode: st.subMode,
        pickDrop: st.pickDrop,
        district: distName,
        street: nearestStreet,
        compass,
        deg,
        speedKmh: Math.round(st.curSpeed * mpu * 3.6)
      });
    }
  }

  _pickWalkablePlane(clientX, clientY) {
    if (!this._immRaycaster || !this.camera) return null;
    const rect = this.webgl.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._immRaycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.55);
    const pt = new THREE.Vector3();
    if (!this._immRaycaster.ray.intersectPlane(plane, pt)) return null;
    const maxDist = this._street.pickDrop ? 1600 : 240;
    if (Math.hypot(pt.x - this.target.x, pt.z - this.target.z) > maxDist) return null;
    return [pt.x, pt.z];
  }

  _updateWalkHoverCursor(clientX, clientY) {
    if (!this._walkCursorMesh) return;
    if (this._immMode !== 'street' || this._pointers.size > 0) {
      this._walkCursorMesh.visible = false;
      return;
    }
    const pt = this._pickWalkablePlane(clientX, clientY);
    if (!pt || !this._canWalkAt(pt[0], pt[1])) {
      this._walkCursorMesh.visible = false;
      return;
    }
    const gy = this._getStreetGroundY(pt[0], pt[1]) + 0.14;
    this._walkCursorMesh.position.set(pt[0], gy, pt[1]);
    const sc = this._street.pickDrop ? 2.4 : 1.0;
    this._walkCursorMesh.scale.set(sc, 1, sc);
    this._walkCursorMesh.visible = true;
  }

  resize() {
    if (!this.webgl || !this.camera) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.webgl.setSize(w, h);
    this._lastLodUpdateAt = 0;
  }

  _clampTarget() {
    this.target.x = Math.max(-10500, Math.min(10500, this.target.x));
    this.target.z = Math.max(-10000, Math.min(9500, this.target.z));
    this.pitch = Math.max(this.minPitch, Math.min(this.maxPitch, this.pitch));
    this.distance = Math.max(this.minDistance, Math.min(this.maxDistance, this.distance));
  }

  _updateCameraTransformFree() {
    this._clampTarget();
    const horiz = Math.cos(this.pitch) * this.distance;
    const vert = Math.sin(this.pitch) * this.distance;
    const cx = this.target.x + Math.sin(this.yaw) * horiz;
    const cz = this.target.z + Math.cos(this.yaw) * horiz;
    const cy = Math.max(5.5, vert + 2.5);

    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(this.target.x, 4, this.target.z);
    if (this._skyDome) this._skyDome.position.set(this.target.x, 0, this.target.z);
    this.onCameraMove(this.target.x, this.target.z, this.yaw, this.pitch);
  }

  _updateCameraTransform() {
    this._updateCameraTransformFree();
  }

  _startLoop() {
    const tick = (now) => {
      if (!this.active) return;
      const dt = Math.min(0.05, (now - this._lastTime) / 1000);
      this._lastTime = now;

      // Acelerador de tempo dos transportes apenas no modo A Bordo!
      const transitDt = (this._immMode === 'ride')
        ? (this._ride.paused ? 0 : Math.min(0.15, dt * this._ride.speedMul))
        : dt;

      if (this._immMode === 'free' || (this._immMode === 'street' && this._street.pickDrop)) {
        if (this._flyAnim) {
          this._flyAnim(now);
        } else if (this._keys.size > 0) {
          const moveSpeed = Math.max(90, this.distance * 0.95) * dt;
          const fwdX = -Math.sin(this.yaw);
          const fwdZ = -Math.cos(this.yaw);
          const rightX = Math.cos(this.yaw);
          const rightZ = -Math.sin(this.yaw);

          if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) {
            this.target.x += fwdX * moveSpeed;
            this.target.z += fwdZ * moveSpeed;
          }
          if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) {
            this.target.x -= fwdX * moveSpeed;
            this.target.z -= fwdZ * moveSpeed;
          }
          if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) {
            this.target.x -= rightX * moveSpeed;
            this.target.z -= rightZ * moveSpeed;
          }
          if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) {
            this.target.x += rightX * moveSpeed;
            this.target.z += rightZ * moveSpeed;
          }
          if (this._keys.has('KeyQ')) this.yaw += 1.45 * dt;
          if (this._keys.has('KeyE')) this.yaw -= 1.45 * dt;
          if (this._keys.has('KeyR')) this.pitch += 0.85 * dt;
          if (this._keys.has('KeyF')) this.pitch -= 0.85 * dt;
        }
      } else if (this._immMode === 'ride' && this._keys.size > 0) {
        if (this._keys.has('KeyQ') || this._keys.has('ArrowLeft')) this._ride.lookYaw += 1.65 * dt;
        if (this._keys.has('KeyE') || this._keys.has('ArrowRight')) this._ride.lookYaw -= 1.65 * dt;
        if (this._keys.has('ArrowUp')) this._ride.lookPitch = Math.min(0.85, this._ride.lookPitch + 0.9 * dt);
        if (this._keys.has('ArrowDown')) this._ride.lookPitch = Math.max(-0.55, this._ride.lookPitch - 0.9 * dt);
      }

      if (transitDt > 0) {
        this._updateRingTrams(transitDt);
        this._updateRalsTrains(transitDt);
      }
      this._updateAirportPlanes(dt);
      if (this._mooredBoats && this._mooredBoats.length) {
        const tWave = now * 0.0018;
        for (let bi = 0; bi < this._mooredBoats.length; bi++) {
          const b = this._mooredBoats[bi];
          b.mesh.position.y = b.baseY + Math.sin(tWave + b.phase) * 0.08;
          b.mesh.rotation.z = Math.sin(tWave * 0.85 + b.phase) * 0.025;
        }
      }

      let ridePose = null;
      if (this._immMode === 'ride') {
        ridePose = this._updateRideCamera();
      } else if (this._immMode === 'street') {
        this._updateStreetMovement(dt, now);
      } else {
        this._updateCameraTransformFree();
      }

      if (this._immMode !== 'free') {
        this._emitImmersiveHud(now, ridePose);
      }

      this.webgl.render(this.scene, this.camera);
      this._updateLodLabels(now);
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _pickGroundWorld(clientX, clientY) {
    const rect = this.webgl.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    const pickTargets = [this.buildingsRoofsMesh, ...this._wallMeshes].filter(Boolean);
    const hits = raycaster.intersectObjects(pickTargets, false);
    if (hits.length > 0) {
      return [hits[0].point.x, hits[0].point.z];
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const pt = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(plane, pt)) {
      return [pt.x, pt.z];
    }
    return null;
  }

  _bindEvents() {
    const dom = this.webgl.domElement;

    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    dom.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this._flyAnim = null;
      if (this._immMode === 'street' && !this._street.pickDrop) {
        // Roda do mouse dá um passo à frente/trás no modo Rua (como Google Street View!)
        const step = (e.deltaY < 0 ? 1 : -1) * (this._street.subMode === 'bike' ? 14 : 7.5);
        const nx = this._street.x - Math.sin(this._street.yaw) * step;
        const nz = this._street.z - Math.cos(this._street.yaw) * step;
        if (this._canWalkAt(nx, nz)) {
          this._street.x = nx;
          this._street.z = nz;
          this._street.walkTarget = null;
        }
        return;
      }
      if (this._immMode === 'ride') {
        // Roda do mouse ajusta sutilmente o zoom (FOV) da câmera a bordo!
        this.camera.fov = Math.max(40, Math.min(78, this.camera.fov + e.deltaY * 0.025));
        this.camera.updateProjectionMatrix();
        return;
      }
      const factor = Math.exp(e.deltaY * 0.0014);
      this.distance = Math.max(this.minDistance, Math.min(this.maxDistance, this.distance * factor));
    }, { passive: false });

    dom.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      dom.setPointerCapture(e.pointerId);
      const pos = { x: e.clientX, y: e.clientY };
      this._pointers.set(e.pointerId, pos);
      this._flyAnim = null;

      if (this._pointers.size === 1) {
        this._downPos = pos;
        this._lastPos = pos;
        this._dragMoved = false;
        const isFirstPersonLook = (this._immMode === 'ride') || (this._immMode === 'street' && !this._street.pickDrop);
        if (isFirstPersonLook) {
          this._dragMode = 'look';
        } else {
          this._dragMode = (e.button === 2 || e.button === 1 || e.shiftKey || e.altKey) ? 'orbit' : 'pan';
        }
      } else if (this._pointers.size === 2) {
        this._dragMoved = true;
        const pts = Array.from(this._pointers.values());
        this._lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this._lastPinchAngle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
        this._lastPinchMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      }
    });

    dom.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      if (!this._pointers.has(e.pointerId)) {
        if (this._immMode === 'street') {
          this._updateWalkHoverCursor(e.clientX, e.clientY);
        }
        return;
      }
      const pos = { x: e.clientX, y: e.clientY };
      this._pointers.set(e.pointerId, pos);

      if (this._pointers.size === 2) {
        const pts = Array.from(this._pointers.values());
        const newDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const newAngle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
        const newMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        if (this._lastPinchDist > 8 && (this._immMode === 'free' || this._street.pickDrop)) {
          this.distance *= (this._lastPinchDist / newDist);
          let dAng = newAngle - this._lastPinchAngle;
          if (dAng > Math.PI) dAng -= Math.PI * 2;
          if (dAng < -Math.PI) dAng += Math.PI * 2;
          this.yaw -= dAng;
          this.pitch -= (newMid.y - this._lastPinchMid.y) * 0.005;
        }
        this._lastPinchDist = newDist;
        this._lastPinchAngle = newAngle;
        this._lastPinchMid = newMid;
        return;
      }

      if (this._pointers.size === 1 && this._lastPos) {
        const dx = pos.x - this._lastPos.x;
        const dy = pos.y - this._lastPos.y;
        if (Math.hypot(pos.x - this._downPos.x, pos.y - this._downPos.y) > 5) {
          this._dragMoved = true;
        }

        if (this._dragMode === 'look') {
          if (this._immMode === 'ride') {
            this._ride.lookYaw -= dx * 0.0058;
            this._ride.lookPitch = Math.max(-0.55, Math.min(0.85, this._ride.lookPitch - dy * 0.0048));
          } else if (this._immMode === 'street') {
            this._street.yaw -= dx * 0.0058;
            this._street.pitch = Math.max(-0.58, Math.min(1.05, this._street.pitch - dy * 0.0048));
          }
        } else if (this._dragMode === 'orbit') {
          this.yaw -= dx * 0.0065;
          this.pitch += dy * 0.0055;
        } else {
          const panScale = this.distance * 0.00145;
          const rightX = Math.cos(this.yaw);
          const rightZ = -Math.sin(this.yaw);
          const fwdX = -Math.sin(this.yaw);
          const fwdZ = -Math.cos(this.yaw);
          this.target.x -= (dx * rightX - dy * fwdX) * panScale;
          this.target.z -= (dx * rightZ - dy * fwdZ) * panScale;
        }
        this._lastPos = pos;
      }
    });

    const handleUp = (e) => {
      const wasSingle = this._pointers.size === 1;
      const wasMoved = this._dragMoved;
      const btn = e.button;
      this._pointers.delete(e.pointerId);
      try { dom.releasePointerCapture(e.pointerId); } catch (_) {}

      if (this._pointers.size === 1) {
        this._lastPos = Array.from(this._pointers.values())[0];
      } else if (this._pointers.size === 0) {
        this._lastPos = null;
        if (this.active && wasSingle && !wasMoved && btn === 0 && e.type === 'pointerup') {
          // 1. Modo "Escolher Rua": clique direto no mapa cai naquela rua em primeira pessoa!
          if (this._immMode === 'street' && this._street.pickDrop) {
            const pt = this._pickWalkablePlane(e.clientX, e.clientY);
            if (pt) {
              const spot = this._findNearestWalkable(pt[0], pt[1]);
              this._street.x = spot.x;
              this._street.z = spot.z;
              this._street.pickDrop = false;
              this._street.walkTarget = null;
              this._street.pitch = 0.03;
              this.target.x = spot.x;
              this.target.z = spot.z;
              this._applyImmersiveCameraOptics(true);
              this._emitImmersiveState();
            }
            return;
          }

          // 2. Clique em prédio (abre ficha + fachada SVG em qualquer modo!)
          const worldPt = this._pickGroundWorld(e.clientX, e.clientY);
          const bGeo = worldPt ? this.renderer2d.findBuildingAt(worldPt) : null;
          if (bGeo) {
            this.onSelectBuilding(bGeo.id);
            return;
          }

          // 3. No modo Rua: clique no chão caminhável faz o personagem andar/pedalar até lá!
          if (this._immMode === 'street') {
            const walkPt = this._pickWalkablePlane(e.clientX, e.clientY);
            if (walkPt && this._canWalkAt(walkPt[0], walkPt[1])) {
              this._street.walkTarget = [walkPt[0], walkPt[1]];
            }
          }
        }
      }
    };

    dom.addEventListener('pointerup', handleUp);
    dom.addEventListener('pointercancel', handleUp);
    dom.addEventListener('pointerleave', () => {
      if (this._walkCursorMesh) this._walkCursorMesh.visible = false;
    });

    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      if (e.code === 'Escape' && this._immMode !== 'free') {
        this.exitImmersiveMode();
        return;
      }
      if (e.code === 'Space' && this._immMode === 'ride') {
        e.preventDefault();
        this.toggleRidePause();
        return;
      }
      this._keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this._keys.delete(e.code);
    });
    window.addEventListener('resize', () => {
      if (this.active) this.resize();
    });
  }
};
