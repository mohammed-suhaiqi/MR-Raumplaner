/*
 * MR-Raumplaner: Bedienpanel (nicht-diegetisch, zum Nutzer ausgerichtet)
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 *
 * Das Panel ist eine Fläche mit einer gezeichneten Textur. Beim Zeichnen meldet jedes Bedienelement seinen
 * Bereich an; der Strahl liefert den Punkt auf der Textur und damit genau ein Element.
 */

const PANEL = { width: 1000, height: 760, meters: 0.92, pixelRatio: 1.5 };
const FONT = 'system-ui, Roboto, "Segoe UI", sans-serif';
const TEXT = '#F4F6F8';
const MUTED = '#A3AFBB';

class Panel {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = PANEL.width * PANEL.pixelRatio;
    this.canvas.height = PANEL.height * PANEL.pixelRatio;
    this.context = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.regions = [];
    this.hovered = new Set();

    this.width = PANEL.meters;
    this.height = (PANEL.meters * PANEL.height) / PANEL.width;
    // depthTest aus: Möbel dürfen das Menü nie verdecken
    const overlay = { transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
    this.surface = new THREE.Mesh(
      new THREE.PlaneGeometry(this.width, this.height),
      new THREE.MeshBasicMaterial({ ...overlay, map: this.texture })
    );
    this.surface.renderOrder = 10;
    // Griff unter dem Panel zum Verschieben, wie bei den Fenstern der Quest
    this.handle = new THREE.Mesh(
      new THREE.ShapeGeometry(Panel.pill(0.26, 0.016)),
      new THREE.MeshBasicMaterial({ ...overlay, color: '#FFF', opacity: 0.6 })
    );
    this.handle.renderOrder = 10;
    this.handle.position.y = -this.height / 2 - 0.035;
    this.object = new THREE.Group().add(this.surface, this.handle);

    this.goal = new THREE.Vector3();
    this.gliding = false;
    this.lostFor = 0;
    this.centred = false;
  }

  static pill(width, height) {
    const radius = height / 2;
    const shape = new THREE.Shape();
    shape.absarc(width / 2 - radius, 0, radius, -Math.PI / 2, Math.PI / 2);
    shape.absarc(-width / 2 + radius, 0, radius, Math.PI / 2, (3 * Math.PI) / 2);
    return shape;
  }

  // --- Position im Raum ---------------------------------------------------------------------------

  place(camera, delta, held) {
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const { position } = this.object;
    const halfView = Math.atan(1 / camera.projectionMatrix.elements[0]);

    // Schmales Display (Smartphone hochkant): am unteren Bildrand mitführen
    if (halfView < 0.5) {
      const scale = (2 * Math.tan(halfView) * 0.94) / this.width;
      const bottom = -1 / camera.projectionMatrix.elements[5];
      this.object.scale.setScalar(scale);
      position.set(0, bottom + (this.height * scale) / 2 + 0.03, -1);
      position.applyQuaternion(camera.getWorldQuaternion(this.object.quaternion)).add(eye);
      this.handle.visible = false;
      this.centred = false;
      return;
    }
    this.object.scale.setScalar(1);
    this.handle.visible = true;

    const heading = Math.atan2(forward.x, forward.z);
    const bearing = Math.atan2(position.x - eye.x, position.z - eye.z);
    const angle = Math.abs(THREE.MathUtils.euclideanModulo(bearing - heading + Math.PI, 2 * Math.PI) - Math.PI);
    const distance = Math.hypot(position.x - eye.x, position.z - eye.z);
    const lost = angle > halfView + 0.1 || distance > 2.6 || distance < 0.45;
    this.lostFor = lost && !held ? this.lostFor + delta : 0;

    if (!this.centred || this.lostFor > 1200) {
      const side = heading + 0.42;
      this.goal.set(eye.x + Math.sin(side) * 1.3, eye.y - 0.2, eye.z + Math.cos(side) * 1.3);
      if (!this.centred) position.copy(this.goal);
      this.gliding = this.centred = true;
      this.lostFor = 0;
    }
    if (held) this.gliding = false;
    if (this.gliding) {
      position.lerp(this.goal, 1 - Math.exp(-delta / 160));
      this.gliding = position.distanceTo(this.goal) > 0.005;
    }
    this.object.lookAt(eye);
  }

  // --- Treffer ------------------------------------------------------------------------------------

  // Schnittpunkt in Texturkoordinaten, auch außerhalb des Panels (Regler dürfen über den Rand gezogen werden)
  locate(ray) {
    const point = new THREE.Vector3();
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(this.object.matrixWorld);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.surface.getWorldPosition(new THREE.Vector3()));
    if (ray.direction.dot(normal) >= 0 || !ray.intersectPlane(plane, point)) return null;
    const local = this.object.worldToLocal(point.clone());
    return {
      point,
      distance: point.distanceTo(ray.origin),
      x: (local.x / this.width + 0.5) * PANEL.width,
      y: (0.5 - local.y / this.height) * PANEL.height
    };
  }

  // previous: zuletzt getroffenes Element; es hält den Strahl etwas fest, damit nichts an Kanten flackert
  hit(ray, previous) {
    const at = this.locate(ray);
    if (!at) return null;
    const inside = (region, margin) =>
      at.x >= region.x - margin && at.x <= region.x + region.w + margin && at.y >= region.y - margin && at.y <= region.y + region.h + margin;
    const onHandle = this.handle.visible && Math.abs(at.x - PANEL.width / 2) < 200 && at.y > PANEL.height && at.y < PANEL.height + 80;
    if (onHandle) return { ...at, region: { id: 'handle' } };
    if (!inside({ x: 0, y: 0, w: PANEL.width, h: PANEL.height }, 0)) return null;
    const exact = this.regions.find((region) => inside(region, 0));
    const sticky = this.regions.find((region) => region.id === previous && inside(region, 8));
    return { ...at, region: exact ?? sticky ?? null };
  }

  setHovered(ids) {
    if (ids.size === this.hovered.size && [...ids].every((id) => this.hovered.has(id))) return false;
    this.hovered = ids;
    this.handle.material.opacity = ids.has('handle') ? 1 : 0.6;
    return true;
  }

  // --- Zeichnen -----------------------------------------------------------------------------------

  draw(view, actions) {
    const { context } = this;
    this.regions = [];
    context.setTransform(PANEL.pixelRatio, 0, 0, PANEL.pixelRatio, 0, 0);
    context.clearRect(0, 0, PANEL.width, PANEL.height);
    this.box(2, 2, PANEL.width - 4, PANEL.height - 4, 44, 'rgba(20, 25, 32, 0.95)', 'rgba(255, 255, 255, 0.16)');

    const title = view.item ? view.item.name : view.placing ? `${view.placing} platzieren` : 'Katalog';
    this.text(title, 44, 66, { size: 40, weight: 700 });
    const chip = { w: 150, x: PANEL.width - 186 };
    this.box(chip.x, 36, chip.w, 56, 28, 'rgba(43, 179, 201, 0.2)');
    this.text(view.mode, chip.x + chip.w / 2, 65, { size: 26, weight: 600, color: '#7FE0EE', align: 'center' });
    this.button({ id: 'undo', x: 568, y: 32, w: 230, h: 64, label: '↶ Rückgängig', disabled: !view.canUndo, onPress: actions.undo });

    if (view.item) this.drawInspector(view, actions);
    else this.drawCatalog(view, actions);
    this.texture.needsUpdate = true;
  }

  drawCatalog(view, actions) {
    const { context } = this;
    CATALOG.forEach((entry, i) => {
      const w = 218;
      const h = 248;
      const x = 37 + (i % 4) * (w + 18);
      const y = 118 + Math.floor(i / 4) * (h + 16);
      const id = `card-${entry.id}`;
      const active = view.placingId === entry.id;
      const hover = this.hovered.has(id) && entry.thumbnail;
      this.box(x, y, w, h, 26, active ? 'rgba(43, 179, 201, 0.32)' : hover ? 'rgba(255, 255, 255, 0.2)' : 'rgba(255, 255, 255, 0.08)', active || hover ? ACCENT : null, 4);
      if (entry.thumbnail) {
        const size = hover ? 196 : 184;
        context.drawImage(entry.thumbnail, x + (w - size) / 2, y + 100 - size / 2, size, size);
      }
      this.text(entry.thumbnail ? entry.name : 'Lädt …', x + w / 2, y + h - 30, { size: 27, weight: 600, align: 'center', color: entry.thumbnail ? TEXT : MUTED });
      if (entry.thumbnail) this.regions.push({ id, x, y, w, h, onPress: () => actions.choose(entry) });
    });
    this.text(view.hint, 44, 690, { size: 26, color: MUTED });
    if (view.placing) this.button({ id: 'cancel', x: 734, y: 654, w: 230, h: 72, label: 'Abbrechen', onPress: actions.cancel });
    else this.button({ id: 'clear', x: 734, y: 654, w: 230, h: 72, label: 'Raum leeren', disabled: !view.count, onPress: actions.clear });
  }

  drawInspector(view, actions) {
    const { context } = this;
    const { item } = view;
    this.box(36, 118, 250, 250, 26, 'rgba(255, 255, 255, 0.08)');
    context.drawImage(item.thumbnail, 51, 133, 220, 220);
    this.text(`Breite ${item.size[0]} cm`, 44, 402, { size: 25, color: MUTED });
    this.text(`Tiefe ${item.size[1]} cm`, 44, 438, { size: 25, color: MUTED });
    this.text(`Höhe ${item.size[2]} cm`, 44, 474, { size: 25, color: MUTED });

    this.slider({ id: 'turn', y: 118, label: 'Drehen', value: `${item.degrees}°`, fraction: item.degrees / 360, step: '90°', onStep: (sign) => actions.turnBy(sign * 90), onDrag: (f) => actions.turnTo(f * 360) });
    this.slider({ id: 'scale', y: 254, label: 'Größe', value: `${item.percent} %`, fraction: (item.percent - 50) / 100, step: '', onStep: (sign) => actions.scaleTo(item.percent + sign * 10), onDrag: (f) => actions.scaleTo(50 + f * 100) });

    this.text('Farbe', 322, 408, { size: 28, weight: 600 });
    COLORS.forEach((color, i) => {
      const x = 322 + i * 80.5;
      const id = `color-${i}`;
      const active = item.color === color;
      const cx = x + 36;
      const cy = 476;
      context.beginPath();
      context.arc(cx, cy, this.hovered.has(id) ? 33 : 29, 0, 2 * Math.PI);
      context.fillStyle = color ?? '#59636E';
      context.fill();
      if (!color) this.text('Aus', cx, cy + 1, { size: 20, weight: 600, align: 'center' });
      if (active || this.hovered.has(id)) {
        context.beginPath();
        context.arc(cx, cy, 37, 0, 2 * Math.PI);
        context.lineWidth = 4;
        context.strokeStyle = active ? ACCENT : 'rgba(255, 255, 255, 0.6)';
        context.stroke();
      }
      this.regions.push({ id, x: x - 4, y: 432, w: 80, h: 88, onPress: () => actions.paint(color) });
    });

    this.text(view.hint, PANEL.width / 2, 582, { size: 26, color: MUTED, align: 'center' });
    this.button({ id: 'done', x: 36, y: 654, w: 250, h: 72, label: 'Fertig', style: 'primary', onPress: actions.done });
    this.button({ id: 'copy', x: 304, y: 654, w: 250, h: 72, label: 'Duplizieren', onPress: actions.duplicate });
    this.button({ id: 'remove', x: 734, y: 654, w: 230, h: 72, label: 'Entfernen', style: 'danger', onPress: actions.remove });
  }

  slider({ id, y, label, value, fraction, step, onStep, onDrag }) {
    const { context } = this;
    const x = 420;
    const w = 446;
    this.text(label, 322, y + 18, { size: 28, weight: 600 });
    this.text(value, 964, y + 18, { size: 28, weight: 600, color: '#7FE0EE', align: 'right' });
    this.button({ id: `${id}-less`, x: 322, y: y + 42, w: 78, h: 66, label: `−${step}`, size: step ? 24 : 36, onPress: () => onStep(-1) });
    this.button({ id: `${id}-more`, x: 886, y: y + 42, w: 78, h: 66, label: `+${step}`, size: step ? 24 : 36, onPress: () => onStep(1) });

    const track = { x: x + 22, w: w - 44 };
    const knob = track.x + track.w * THREE.MathUtils.clamp(fraction, 0, 1);
    const hover = this.hovered.has(id);
    this.box(track.x, y + 69, track.w, 12, 6, 'rgba(255, 255, 255, 0.2)');
    this.box(track.x, y + 69, Math.max(knob - track.x, 12), 12, 6, ACCENT);
    context.beginPath();
    context.arc(knob, y + 75, hover ? 24 : 20, 0, 2 * Math.PI);
    context.fillStyle = '#FFF';
    context.fill();
    this.regions.push({ id, x, y: y + 38, w, h: 74, onDrag: (at) => onDrag(THREE.MathUtils.clamp((at.x - track.x) / track.w, 0, 1)) });
  }

  button({ id, x, y, w, h, label, style, size = 27, disabled, onPress }) {
    const hover = this.hovered.has(id) && !disabled;
    const fill = {
      primary: hover ? '#4CC9DC' : '#1F93A8',
      danger: hover ? '#E5484D' : 'rgba(229, 72, 77, 0.28)'
    }[style] ?? (hover ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.11)');
    this.box(x, y, w, h, 22, fill, hover ? 'rgba(255, 255, 255, 0.75)' : null, 3);
    this.text(label, x + w / 2, y + h / 2 + 1, { size, weight: 600, align: 'center', color: disabled ? 'rgba(255, 255, 255, 0.3)' : TEXT });
    if (!disabled) this.regions.push({ id, x, y, w, h, onPress });
  }

  box(x, y, w, h, radius, fill, stroke, lineWidth = 2) {
    const { context } = this;
    context.beginPath();
    context.roundRect(x, y, w, h, radius);
    context.fillStyle = fill;
    context.fill();
    if (stroke) {
      context.lineWidth = lineWidth;
      context.strokeStyle = stroke;
      context.stroke();
    }
  }

  text(value, x, y, { size = 26, weight = 400, color = TEXT, align = 'left' } = {}) {
    const { context } = this;
    context.font = `${weight} ${size}px ${FONT}`;
    context.fillStyle = color;
    context.textAlign = align;
    context.textBaseline = 'middle';
    context.fillText(value, x, y);
  }
}
