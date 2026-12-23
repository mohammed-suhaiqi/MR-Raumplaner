/*
 * MR-Raumplaner: Bedienflächen (nicht-diegetisch, zum Nutzer ausgerichtet): Katalog und Werkzeugmenü
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 *
 * Jede Fläche hat drei Ebenen: dunkler Grund, bewegliche Markierungen, darüber Schrift und Symbole als Textur.
 * Zielen verschiebt nur die Markierung. Neu gezeichnet wird allein bei neuem Inhalt, denn eine große Textur auf
 * die Grafikkarte zu laden kostet auf der Quest mehrere Millisekunden und wäre als Ruckeln zu sehen.
 */

const MUTED = 'rgba(255, 255, 255, 0.7)';
const RED = '#DD1535';
const DEEP_BLUE = '#0064E0'; // Grund für kleine weiße Schrift: mehr Kontrast als BLUE

// Symbole im Raster 24 x 24: line = Umriss, solid = Fläche, soft = halb durchsichtige Fläche
const ICONS = {
  move: { soft: 'M12 10.4 18.4 14 12 17.6 5.6 14Z', line: 'M12 14V5M12 14 5 17.9M12 14l7 3.9', solid: 'M12 1.8 14.6 6.2H9.4ZM2.6 19.3 5.1 15 7.6 19.2ZM21.4 19.3 16.4 19.2 18.9 15Z' },
  turn: { line: 'M3 12a9 3.7 0 1 0 18 0a9 3.7 0 1 0-18 0M12 3a3.7 9 0 1 0 0 18a3.7 9 0 1 0 0-18' },
  scale: { soft: 'M12 2.6 20.2 7.3v9.4L12 21.4 3.8 16.7V7.3Z', solid: 'M12 7 16.4 9.5v5L12 17 7.6 14.5v-5Z', line: 'M12 2.6 20.2 7.3v9.4L12 21.4 3.8 16.7V7.3Z' },
  color: { soft: 'M6 14.2a6 6 0 0 0 12 0Z', line: 'M12 3.2C9.6 6.6 6 10.3 6 14.2a6 6 0 0 0 12 0C18 10.3 14.4 6.6 12 3.2Z' },
  copy: { line: 'M10.5 8.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2' },
  remove: { line: 'M5 7.2h14M9.5 7V5.3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7M7 7.4l.8 11a1.6 1.6 0 0 0 1.6 1.5h5.2a1.6 1.6 0 0 0 1.6-1.5l.8-11M10.3 11v5M13.7 11v5' },
  done: { line: 'M5 12.6 10 17.4 19 7.2' },
  cancel: { line: 'M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5' },
  undo: { line: 'M8.5 4.6 4.3 8.8l4.2 4.2M4.8 8.8h9.4a5.1 5.1 0 0 1 0 10.2H9' }
};

// Himmelsrichtung, in die der Nutzer schaut
const headingOf = (camera) => {
  const forward = camera.getWorldDirection(new THREE.Vector3());
  return Math.atan2(forward.x, forward.z);
};

class Panel {
  // cards: dunkle Flächen; centreX: Mitte, um die sich alles dreht; meters: Breite in 1 m Entfernung
  constructor({ width, height, centreX = width / 2, meters, cards }) {
    Object.assign(this, { width, height, centreX, unit: meters / width, sharpness: 1.25 });
    this.object = new THREE.Group();
    this.cards = cards.map((card) => ({ ...card, open: true, amount: 1, mesh: this.addBox('#000', 10) }));
    this.cards.forEach((card) => this.fit(card.mesh, card));

    this.active = this.addMark(BLUE); // gewähltes Element
    this.hovers = [this.addMark('#FFF'), this.addMark('#FFF')]; // je Zeiger eine

    // Ohne Tiefenprüfung: Möbel dürfen das Menü nie verdecken
    const shape = new THREE.PlaneGeometry(width * this.unit, height * this.unit).translate((width / 2 - centreX) * this.unit, 0, 0);
    this.content = new Picture(shape, width * this.sharpness, height * this.sharpness, 12);
    this.context = this.content.context;
    this.object.add(this.content);

    this.regions = [];
    this.wanted = false;
    this.shown = 0; // 0: ausgeblendet, 1: ganz da
    this.strength = 1; // kleiner: tritt zurück, solange etwas gezogen wird
    this.size = 1;
    this.goal = new THREE.Vector3();
    this.gliding = this.turning = this.placed = false;
  }

  addBox(color, renderOrder) {
    const box = roundedBox(color, renderOrder);
    this.object.add(box);
    return box;
  }

  addMark(color) {
    return { mesh: this.addBox(color, 11), box: { x: 0, y: 0, w: 1, h: 1, r: 0 }, amount: 0, flash: 0 };
  }

  fit(mesh, { x, y, w, h, r }) {
    const { unit } = this;
    const { size, radius } = mesh.material.uniforms;
    mesh.position.set((x + w / 2 - this.centreX) * unit, (this.height / 2 - y - h / 2) * unit, 0);
    size.value.set(w * unit, h * unit);
    radius.value = r * unit;
  }

  // --- Bewegung -----------------------------------------------------------------------------------

  // hovered: je Zeiger das angezielte Element oder null
  animate(delta, hovered, strength = 1) {
    this.shown = ease(this.shown, this.wanted ? 1 : 0, delta, this.wanted ? 12 : 18);
    this.strength = ease(this.strength, strength, delta, 12);
    this.opacity = this.shown * this.strength;
    this.object.visible = this.shown > 0.01;
    if (!this.object.visible) this.placed = false;
    this.object.scale.setScalar(this.size * (0.92 + 0.08 * this.shown));
    this.content.opacity = this.opacity;
    this.cards.forEach((card) => {
      card.amount = ease(card.amount, card.open ? 1 : 0, delta, 16);
      card.mesh.material.uniforms.opacity.value = 0.82 * card.amount * this.opacity;
    });

    this.moveMark(this.active, this.activeBox, 1, delta);
    this.hovers.forEach((mark, i) => this.moveMark(mark, hovered[i], hovered[i]?.tone ? 0.9 : 0.17, delta));
  }

  moveMark(mark, target, opacity, delta) {
    if (target) {
      // Neu angezielt: erscheint an Ort und Stelle, danach gleitet die Markierung von Element zu Element
      if (mark.amount < 0.05) ['x', 'y', 'w', 'h', 'r'].forEach((key) => (mark.box[key] = target[key]));
      ['x', 'y', 'w', 'h', 'r'].forEach((key) => (mark.box[key] = ease(mark.box[key], target[key], delta, 30)));
      this.fit(mark.mesh, mark.box);
      if (mark !== this.active) mark.mesh.material.uniforms.tone.value.set(target.tone ?? '#FFF');
    }
    mark.amount = ease(mark.amount, target ? opacity : 0, delta, 30);
    mark.flash = ease(mark.flash, 0, delta, 10);
    mark.mesh.visible = mark.amount > 0.005;
    mark.mesh.material.uniforms.opacity.value = Math.min(mark.amount + mark.flash * 0.35, 1) * this.opacity;
  }

  // Kurzes Aufleuchten beim Drücken; index: Nummer des Zeigers
  flash(index) {
    const mark = this.hovers[index];
    if (mark?.amount > 0.05) mark.flash = 1;
  }

  // Flache Displays (PC, Smartphone): fest am Bildrand. align: -1 links, 1 rechts; hochkant immer unten
  dock(camera, align, share) {
    const { elements } = camera.projectionMatrix;
    const halfWidth = 1 / elements[0];
    const halfHeight = 1 / elements[5];
    const upright = halfWidth < halfHeight;
    const width = this.width * this.unit;
    const height = this.height * this.unit;
    this.size = Math.min((2 * halfHeight * (upright ? 0.42 : share)) / height, (2 * halfWidth * 0.94) / width);
    const x = upright ? 0 : align * (halfWidth * 0.96 - (width * this.size) / 2);
    const y = upright ? (height * this.size) / 2 - halfHeight * 0.96 : 0;
    const middle = (this.width / 2 - this.centreX) * this.unit * this.size;
    camera.getWorldQuaternion(this.object.quaternion);
    this.object.position.set(x - middle, y, -1).applyQuaternion(this.object.quaternion).add(camera.getWorldPosition(new THREE.Vector3()));
    this.placed = false;
  }

  // Gleitet zu goal; wer gerade darauf zielt, hält die Fläche an
  glide(delta, held) {
    const { position } = this.object;
    if (held) this.gliding = false;
    if (!this.gliding) return;
    position.lerp(this.goal, 1 - Math.exp(-delta / 130));
    this.size = ease(this.size, this.goalSize, delta, 8);
    this.gliding = position.distanceTo(this.goal) > 0.005;
  }

  // Zeigt zum Nutzer, aber ruhig: erst bei deutlich schräger Sicht dreht sie sich nach, nicht bei jeder Kopfbewegung
  face(eye, delta, moving) {
    const { quaternion, position } = this.object;
    const goal = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(eye, position, UP));
    const off = quaternion.angleTo(goal);
    if (!this.placed) quaternion.copy(goal);
    if (off > 0.3 || moving) this.turning = true;
    else if (off < 0.02) this.turning = false;
    if (this.turning) quaternion.slerp(goal, 1 - Math.exp(-delta / 90));
    this.placed = true;
  }

  // --- Treffer ------------------------------------------------------------------------------------

  // Schnittpunkt des Strahls in Zeichenpunkten
  locate(ray) {
    this.object.updateMatrixWorld();
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(this.object.matrixWorld);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.object.position);
    const point = ray.direction.dot(normal) < 0 && ray.intersectPlane(plane, new THREE.Vector3());
    if (!point) return null;
    const local = this.object.worldToLocal(point.clone());
    return { point, normal, distance: point.distanceTo(ray.origin), x: local.x / this.unit + this.centreX, y: this.height / 2 - local.y / this.unit };
  }

  // previous: zuletzt getroffenes Element; es hält den Strahl etwas fest, damit nichts an Kanten flackert
  hit(ray, previous) {
    const at = this.wanted && this.shown > 0.3 && this.locate(ray);
    if (!at) return null;
    const inside = ({ x, y, w, h }, margin) => at.x >= x - margin && at.x <= x + w + margin && at.y >= y - margin && at.y <= y + h + margin;
    const exact = this.regions.find((region) => inside(region, 0));
    if (!exact && !this.cards.some((card) => card.open && inside(card, 0))) return null;
    const sticky = this.regions.find((region) => region.id === previous && inside(region, 10));
    return { type: 'panel', panel: this, ...at, region: exact ?? sticky ?? null };
  }

  // --- Zeichnen -----------------------------------------------------------------------------------

  show(view, actions) {
    const content = JSON.stringify(view);
    if (content === this.current) return;
    this.current = content;
    const before = this.regions;
    this.regions = [];
    this.activeBox = null;
    this.context.setTransform(this.sharpness, 0, 0, this.sharpness, 0, 0);
    this.context.clearRect(0, 0, this.width, this.height);
    this.paint(view, actions);
    this.content.upload();
    // Neu aufgetauchte Knöpfe warten kurz: Ein doppelter Trigger auf "Abbrechen" träfe sonst "Alle"
    this.regions.forEach((region) => (region.since = before.find(({ id }) => id === region.id)?.since ?? performance.now()));
  }

  text(value, x, y, { size = 26, weight = 400, color = '#FFF', align = 'left' } = {}) {
    const { context } = this;
    context.font = `${weight} ${size}px ${FONT}`;
    context.fillStyle = color;
    context.textAlign = align;
    context.textBaseline = 'middle';
    context.fillText(value, x, y);
  }

  icon(name, x, y, size, color) {
    const { context } = this;
    const { line, solid, soft } = ICONS[name];
    context.save();
    context.translate(x - size / 2, y - size / 2);
    context.scale(size / 24, size / 24);
    context.fillStyle = context.strokeStyle = color;
    context.lineWidth = 1.7;
    context.lineCap = context.lineJoin = 'round';
    if (solid) context.fill(new Path2D(solid));
    if (line) context.stroke(new Path2D(line));
    context.globalAlpha *= 0.45;
    if (soft) context.fill(new Path2D(soft));
    context.restore();
  }

  separator(y, from, to) {
    this.context.fillStyle = 'rgba(255, 255, 255, 0.14)';
    this.context.fillRect(from, y, to - from, 2);
  }

  button({ id, x, y, w, h, icon, label, disabled, tone, onPress }) {
    const color = disabled ? 'rgba(255, 255, 255, 0.28)' : '#FFF';
    const middle = y + h / 2;
    this.icon(icon, label ? x + 40 : x + w / 2, middle, 40, color);
    if (label) this.text(label, x + 70, middle + 1, { size: 29, weight: 500, color });
    if (!disabled) this.regions.push({ id, x, y, w, h, r: 18, tone, onPress });
  }
}

class CatalogPanel extends Panel {
  constructor() {
    super({ width: 960, height: 720, meters: 0.66, cards: [{ x: 0, y: 0, w: 960, h: 720, r: 28 }] });
    // Griff unter der Fläche zum Verschieben, wie bei den Fenstern der Quest
    this.grip = this.addBox('#FFF', 10);
    this.fit(this.grip, { x: 340, y: 744, w: 280, h: 14, r: 7 });
    this.active.mesh.material.uniforms.tone.value.set(DEEP_BLUE); // darauf steht der Name des Möbelstücks
    this.lostFor = 0;
  }

  animate(delta, hovered, strength) {
    const onGrip = (region) => region?.id === 'handle';
    super.animate(delta, hovered.map((region) => (onGrip(region) ? null : region)), strength);
    this.gripAmount = ease(this.gripAmount ?? 0.5, hovered.some(onGrip) ? 1 : 0.5, delta, 30);
    this.grip.material.uniforms.opacity.value = this.gripAmount * this.opacity;
    this.grip.visible = this.movable;
  }

  // Im Headset frei im Raum links vor dem Nutzer
  float(camera, eye, delta, held, moved) {
    const { position } = this.object;
    const heading = headingOf(camera);
    if (!this.placed) {
      const side = heading + 0.42;
      position.set(eye.x + Math.sin(side) * 1.2, eye.y - 0.2, eye.z + Math.cos(side) * 1.2);
      this.size = 1.2;
    }
    const angle = Math.abs(turnBetween(heading, bearing(position, eye)));
    const distance = Math.hypot(position.x - eye.x, position.z - eye.z);
    const lost = angle > Math.atan(1 / camera.projectionMatrix.elements[0]) + 0.1 || distance > 2.6 || distance < 0.45;
    // Gut eine Sekunde außer Sicht: blendet aus und erscheint vor dem Nutzer neu, statt durch das Bild zu fliegen
    this.lostFor = lost && !held && this.placed ? this.lostFor + delta : 0;
    this.face(eye, delta, moved);
  }

  get away() {
    return this.lostFor > 1200;
  }

  paint(view, actions) {
    const { context } = this;
    this.text(view.placing ? `${view.placing} platzieren` : 'Möbel', 44, 62, { size: 40, weight: 700 });
    context.fillStyle = 'rgba(255, 255, 255, 0.14)'; // Blau hieße: hier lässt sich drücken
    context.beginPath();
    context.roundRect(960 - 44 - 130, 38, 130, 48, 24);
    context.fill();
    this.text(view.mode, 960 - 44 - 65, 63, { size: 26, weight: 600, align: 'center' });

    CATALOG.forEach((entry, i) => {
      const box = { x: 32 + (i % 4) * 226, y: 112 + Math.floor(i / 4) * 232, w: 218, h: 224, r: 18 };
      const middle = box.x + box.w / 2;
      const { thumbnail, failed } = entry;
      // Heller Schein, damit sich auch dunkle Möbel vom Grund abheben
      const shine = context.createRadialGradient(middle, box.y + 92, 0, middle, box.y + 92, 100);
      shine.addColorStop(0, 'rgba(255, 255, 255, 0.3)');
      shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
      context.fillStyle = shine;
      context.fillRect(box.x, box.y, box.w, 192);
      if (thumbnail) context.drawImage(thumbnail, middle - 85, box.y + 6, 170, 170);
      this.text(thumbnail ? entry.name : failed ? 'Nicht geladen' : 'Lädt …', middle, box.y + 195, { size: 32, weight: 500, align: 'center', color: thumbnail ? '#FFF' : MUTED });
      if (thumbnail) this.regions.push({ id: `card-${entry.id}`, ...box, onPress: () => actions.choose(entry) });
      if (view.placingId === entry.id) this.activeBox = box;
    });

    this.separator(588, 44, 916);
    this.text(view.hint, 44, 654, { size: 28, color: MUTED });
    if (view.placing) this.button({ id: 'cancel', x: 700, y: 600, w: 240, h: 108, icon: 'cancel', label: 'Abbrechen', onPress: actions.cancel });
    else {
      this.button({ id: 'undo', x: 526, y: 600, w: 236, h: 108, icon: 'undo', label: 'Rückgängig', disabled: !view.canUndo, onPress: actions.undo });
      this.button({ id: 'clear', x: 802, y: 600, w: 138, h: 108, icon: 'remove', label: 'Alle', disabled: !view.count, tone: RED, onPress: actions.clear });
    }
    if (view.movable) this.regions.push({ id: 'handle', x: 280, y: 724, w: 400, h: 80, r: 7 });
  }
}

// Schmales Menü neben dem Möbelstück: vier Werkzeuge, darunter die Aktionen; die Farben klappen daneben auf
class ToolMenu extends Panel {
  constructor() {
    const cards = [{ x: 0, y: 0, w: 300, h: 484, r: 16 }, { x: 314, y: 0, w: 186, h: 364, r: 16 }];
    super({ width: 500, height: 484, centreX: 150, meters: 0.33, cards });
    this.picked = this.addMark('#FFF'); // Ring um die gewählte Farbe
    this.object.children.forEach((mesh) => (mesh.renderOrder += 3)); // liegt immer über dem Katalog
  }

  animate(delta, hovered) {
    super.animate(delta, hovered);
    this.moveMark(this.picked, this.cards[1].open ? this.pickedBox : null, 1, delta);
  }

  // Im Headset neben dem Möbelstück
  float(item, camera, eye, catalog, delta, held) {
    const { position } = item.object;
    const far = Math.max(Math.hypot(position.x - eye.x, position.z - eye.z), 0.3);
    const reach = Math.hypot(item.size.x, item.size.z) / 2;
    const beside = (side) => bearing(position, eye) + side * (Math.min(Math.asin(Math.min(reach / far, 0.9)), 0.35) + 0.18);
    if (!this.placed) {
      // Auf der Seite, auf die der Nutzer gerade schaut, außer dort steht der Katalog
      const toCatalog = (side) => Math.abs(turnBetween(beside(side), bearing(catalog, eye)));
      const toView = (side) => Math.abs(turnBetween(beside(side), headingOf(camera)));
      const [near, other] = toView(1) < toView(-1) ? [1, -1] : [-1, 1];
      this.side = toCatalog(near) > 0.46 || toCatalog(near) > toCatalog(other) ? near : other;
    }
    const angle = beside(this.side);
    this.goalSize = clamp(far - reach / 2, 0.8, 1.1); // immer näher als der Katalog
    this.goal.set(eye.x + Math.sin(angle) * this.goalSize, eye.y - 0.2 * this.goalSize, eye.z + Math.cos(angle) * this.goalSize);
    // Beim Zielen soll das Menü stillstehen: es zieht erst nach, wenn es deutlich falsch steht
    if (this.object.position.distanceTo(this.goal) > 0.3) this.gliding = true;
    if (!this.placed) {
      this.object.position.copy(this.goal);
      this.size = this.goalSize;
    }
    this.glide(delta, held);
    this.face(eye, delta, this.gliding);
  }

  paint(view, actions) {
    const { context } = this;
    const tools = [['move', 'Bewegen'], ['turn', 'Drehen'], ['scale', 'Größe'], ['color', 'Farbe']];
    tools.forEach(([id, label], i) => {
      const y = 16 + i * 84;
      const chosen = view.tool === id;
      this.icon(id, 52, y + 42, 40, chosen ? '#FFF' : 'rgba(255, 255, 255, 0.72)');
      this.text(label, 110, y + 43, { size: 28, weight: 500, color: chosen ? '#FFF' : 'rgba(255, 255, 255, 0.72)' });
      this.regions.push({ id: `tool-${id}`, x: 12, y, w: 276, h: 84, r: 22, onPress: () => actions.useTool(id) });
      if (chosen) this.activeBox = { x: 18, y: y + 8, w: 68, h: 68, r: 34 };
    });
    if (view.mode) this.text(view.mode, 278, 32, { size: 20, weight: 600, color: MUTED, align: 'right' });
    this.separator(366, 24, 276);
    this.button({ id: 'done', x: 8, y: 384, w: 80, h: 84, icon: 'done', onPress: actions.done });
    this.button({ id: 'copy', x: 92, y: 384, w: 80, h: 84, icon: 'copy', onPress: actions.duplicate });
    // Mit Abstand, damit niemand beim Duplizieren versehentlich löscht
    this.button({ id: 'remove', x: 212, y: 384, w: 80, h: 84, icon: 'remove', tone: RED, onPress: actions.remove });

    this.cards[1].open = view.tool === 'color';
    this.pickedBox = null;
    if (!this.cards[1].open) return;
    COLORS.forEach((color, i) => {
      const x = 364 + (i % 2) * 86;
      const y = 56 + Math.floor(i / 2) * 84;
      // Dunkler Rand zwischen Farbe und Auswahlring, der als bewegliche Markierung darunter liegt
      [[33, '#17181A'], [28, color ?? '#59636E']].forEach(([radius, fill]) => {
        context.beginPath();
        context.arc(x, y, radius, 0, 2 * Math.PI);
        context.fillStyle = fill;
        context.fill();
      });
      if (!color) this.text('Aus', x, y + 1, { size: 23, weight: 600, align: 'center' });
      if (view.color === color) this.pickedBox = { x: x - 37, y: y - 37, w: 74, h: 74, r: 37 };
      this.regions.push({ id: `color-${i}`, x: x - 42, y: y - 41, w: 84, h: 82, r: 41, onPress: () => actions.paint(color) });
    });
  }
}
