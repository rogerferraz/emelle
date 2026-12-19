/**
 * camera.js — Controle de câmera estilo Google Maps com suporte completo a mouse, teclado e toque mobile (pinch-to-zoom).
 */
window.EmelleCamera = class EmelleCamera {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.x = options.x ?? -120;
    this.y = options.y ?? -160;
    this.zoom = options.zoom ?? 0.55;
    this.minZoom = options.minZoom ?? 0.12;
    this.maxZoom = options.maxZoom ?? 20;

    this.onChange = options.onChange || (() => {});
    this.onTap = options.onTap || (() => {});
    this.onHover = options.onHover || (() => {});
    this.onDragStart = options.onDragStart || (() => false);
    this.onDragMove = options.onDragMove || (() => false);
    this.onDragEnd = options.onDragEnd || (() => {});
    this.onContextMenu = options.onContextMenu || (() => {});

    // Estado de animação flyTo
    this._anim = null;

    // Estado de ponteiros ativos (suporta mouse + multi-touch via Pointer Events)
    this._pointers = new Map();
    this._isPanning = false;
    this._customDragging = false;
    this._dragMoved = false;
    this._downScreen = null;
    this._lastScreen = null;
    this._lastPinchDist = 0;
    this._lastPinchMid = null;
    this._lastTapTime = 0;
    this._lastTapPos = null;

    this._bindEvents();
  }

  getViewport() {
    const rect = this.canvas.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }

  screenToWorld(sx, sy) {
    const { width, height } = this.getViewport();
    return [
      (sx - width / 2) / this.zoom + this.x,
      (sy - height / 2) / this.zoom + this.y
    ];
  }

  worldToScreen(wx, wy) {
    const { width, height } = this.getViewport();
    return [
      (wx - this.x) * this.zoom + width / 2,
      (wy - this.y) * this.zoom + height / 2
    ];
  }

  getVisibleWorldBounds() {
    const { width, height } = this.getViewport();
    const tl = this.screenToWorld(0, 0);
    const br = this.screenToWorld(width, height);
    return { minX: tl[0], minY: tl[1], maxX: br[0], maxY: br[1] };
  }

  setZoomAt(newZoom, sx, sy) {
    this._cancelAnim();
    const clamped = Math.max(this.minZoom, Math.min(this.maxZoom, newZoom));
    if (clamped === this.zoom) return;
    const before = this.screenToWorld(sx, sy);
    this.zoom = clamped;
    const after = this.screenToWorld(sx, sy);
    this.x += before[0] - after[0];
    this.y += before[1] - after[1];
    this._clampBounds();
    this.onChange();
  }

  zoomBy(factor, sx, sy) {
    const { width, height } = this.getViewport();
    const cx = sx !== undefined ? sx : width / 2;
    const cy = sy !== undefined ? sy : height / 2;
    this.setZoomAt(this.zoom * factor, cx, cy);
  }

  panByScreen(dx, dy) {
    this._cancelAnim();
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
    this._clampBounds();
    this.onChange();
  }

  _clampBounds() {
    // Limites amplos em torno da região metropolitana de Emelle (450k)
    this.x = Math.max(-12500, Math.min(12500, this.x));
    this.y = Math.max(-12000, Math.min(11500, this.y));
  }

  flyTo(targetX, targetY, targetZoom, durationMs = 520) {
    this._cancelAnim();
    const startX = this.x;
    const startY = this.y;
    const startZoom = this.zoom;
    const endZoom = Math.max(this.minZoom, Math.min(this.maxZoom, targetZoom ?? this.zoom));
    const startTime = performance.now();

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      // easeOutCubic
      const e = 1 - Math.pow(1 - t, 3);
      this.x = startX + (targetX - startX) * e;
      this.y = startY + (targetY - startY) * e;
      // interpolação logarítmica para zoom cinematográfico
      this.zoom = startZoom * Math.pow(endZoom / startZoom, e);
      this._clampBounds();
      this.onChange();
      if (t < 1) {
        this._anim = requestAnimationFrame(step);
      } else {
        this._anim = null;
      }
    };
    this._anim = requestAnimationFrame(step);
  }

  fitBounds(bounds, paddingPx = 60, animate = true) {
    const { width, height } = this.getViewport();
    const bw = Math.max(1, bounds.maxX - bounds.minX);
    const bh = Math.max(1, bounds.maxY - bounds.minY);
    const zx = (width - paddingPx * 2) / bw;
    const zy = (height - paddingPx * 2) / bh;
    const z = Math.max(this.minZoom, Math.min(this.maxZoom, Math.min(zx, zy)));
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    if (animate) {
      this.flyTo(cx, cy, z, 480);
    } else {
      this.x = cx;
      this.y = cy;
      this.zoom = z;
      this.onChange();
    }
  }

  _cancelAnim() {
    if (this._anim) {
      cancelAnimationFrame(this._anim);
      this._anim = null;
    }
  }

  _localCoords(evt) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
  }

  _bindEvents() {
    const c = this.canvas;

    // Roda do mouse com suavidade (trackpad e mouse wheel)
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const pos = this._localCoords(e);
      const delta = e.deltaY;
      // Fator mais suave para pinch no trackpad (ctrlKey) ou mouse normal
      const intensity = e.ctrlKey ? 0.012 : 0.0016;
      const factor = Math.exp(-delta * intensity);
      this.setZoomAt(this.zoom * factor, pos.x, pos.y);
    }, { passive: false });

    // Prevenir gestos nativos do Safari/iOS
    c.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
    c.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });

    c.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return; // botão direito tratado em contextmenu
      c.setPointerCapture(e.pointerId);
      const pos = this._localCoords(e);
      this._pointers.set(e.pointerId, pos);

      if (this._pointers.size === 1) {
        this._cancelAnim();
        this._downScreen = pos;
        this._lastScreen = pos;
        this._dragMoved = false;

        // Pergunta ao app se ele quer assumir arraste customizado (ex: mover pin)
        const world = this.screenToWorld(pos.x, pos.y);
        if (this.onDragStart(world, pos, e)) {
          this._customDragging = true;
          this._isPanning = false;
        } else {
          this._customDragging = false;
          this._isPanning = true;
          c.classList.add('is-panning');
        }
      } else if (this._pointers.size === 2) {
        // Inicia pinch-to-zoom com 2 dedos
        this._customDragging = false;
        this._isPanning = false;
        this._dragMoved = true;
        c.classList.remove('is-panning');
        const pts = Array.from(this._pointers.values());
        this._lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this._lastPinchMid = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2
        };
      }
    });

    c.addEventListener('pointermove', (e) => {
      const pos = this._localCoords(e);
      const world = this.screenToWorld(pos.x, pos.y);

      if (!this._pointers.has(e.pointerId)) {
        this.onHover(world, pos, e);
        return;
      }

      this._pointers.set(e.pointerId, pos);

      if (this._pointers.size === 2) {
        const pts = Array.from(this._pointers.values());
        const newDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const newMid = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2
        };
        if (this._lastPinchDist > 4 && this._lastPinchMid) {
          // Pan pelo deslocamento do ponto médio dos dedos
          const mdx = newMid.x - this._lastPinchMid.x;
          const mdy = newMid.y - this._lastPinchMid.y;
          this.x -= mdx / this.zoom;
          this.y -= mdy / this.zoom;
          // Zoom ancorado no ponto médio atual
          const factor = newDist / this._lastPinchDist;
          this.setZoomAt(this.zoom * factor, newMid.x, newMid.y);
        }
        this._lastPinchDist = newDist;
        this._lastPinchMid = newMid;
        return;
      }

      if (this._pointers.size === 1) {
        const moved = Math.hypot(pos.x - this._downScreen.x, pos.y - this._downScreen.y);
        if (moved > 5) this._dragMoved = true;

        if (this._customDragging) {
          this.onDragMove(world, pos, e);
        } else if (this._isPanning && this._lastScreen) {
          const dx = pos.x - this._lastScreen.x;
          const dy = pos.y - this._lastScreen.y;
          this.panByScreen(dx, dy);
        }
        this._lastScreen = pos;
      }
    });

    const handleUp = (e) => {
      const pos = this._localCoords(e);
      const wasSingle = this._pointers.size === 1;
      const wasDragging = this._dragMoved;
      const wasCustom = this._customDragging;

      this._pointers.delete(e.pointerId);
      try { c.releasePointerCapture(e.pointerId); } catch (_) {}

      if (this._pointers.size === 1) {
        // Transição suave de 2 dedos de volta para 1 dedo
        const remaining = Array.from(this._pointers.values())[0];
        this._lastScreen = remaining;
        this._isPanning = true;
        this._dragMoved = true;
      } else if (this._pointers.size === 0) {
        this._isPanning = false;
        this._customDragging = false;
        this._lastPinchDist = 0;
        this._lastPinchMid = null;
        c.classList.remove('is-panning');

        if (wasCustom) {
          this.onDragEnd(this.screenToWorld(pos.x, pos.y), pos, e);
        } else if (wasSingle && !wasDragging && e.type === 'pointerup') {
          const now = performance.now();
          const isDouble = this._lastTapPos &&
            (now - this._lastTapTime < 300) &&
            Math.hypot(pos.x - this._lastTapPos.x, pos.y - this._lastTapPos.y) < 28;
          this._lastTapTime = now;
          this._lastTapPos = pos;

          const world = this.screenToWorld(pos.x, pos.y);
          const handled = this.onTap(world, pos, e, isDouble);
          if (!handled && isDouble) {
            // Zoom suave no duplo clique / duplo toque
            this.flyTo(world[0], world[1], Math.min(this.maxZoom, this.zoom * 2.1), 320);
          }
        }
      }
    };

    c.addEventListener('pointerup', handleUp);
    c.addEventListener('pointercancel', handleUp);

    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const pos = this._localCoords(e);
      const world = this.screenToWorld(pos.x, pos.y);
      this.onContextMenu(world, pos, e);
    });
  }
};
