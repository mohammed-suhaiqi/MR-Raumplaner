/*
 * MR-Raumplaner: Platzieren, Auswählen, Verschieben, Drehen, Skalieren, Färben, Löschen, Rückgängig, Speichern
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 */

const STORAGE_KEY = 'mr-raumplaner-raum';
const MAX_REACH = 8; // Meter
const { degToRad, radToDeg, clamp } = THREE.MathUtils;

AFRAME.registerComponent('planner', {
  init() {
    this.items = [];
    this.selected = null;
    this.ghost = null;
    this.history = [];
    this.floorY = 0;
    this.active = null; // Zeiger, der zuletzt benutzt wurde
    this.stick = { changed: false };
    this.dirty = true;

    const root = this.el.object3D;
    this.panel = new Panel();
    root.add(this.panel.object);
    this.reticle = new THREE.Mesh(
      new THREE.RingGeometry(0.07, 0.085, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, depthWrite: false, toneMapped: false })
    );
    root.add(this.reticle);
    // In AR fängt diese unsichtbare Fläche die Schatten der Möbel auf dem echten Boden auf
    this.shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.35 }));
    this.shadowFloor.receiveShadow = true;
    this.shadowFloor.visible = false;
    root.add(this.shadowFloor);

    this.pointers = new Pointers(this.el, {
      press: (pointer) => this.press(pointer),
      release: (pointer, cancelled) => this.release(pointer, cancelled)
    });
    this.raycaster = new THREE.Raycaster();
    this.buildActions();

    this.roomLayout = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    const studio = new ThumbnailStudio();
    let waiting = CATALOG.length;
    loadCatalog((entry) => {
      entry.thumbnail = studio.render(entry);
      // Gespeicherte Möbel erscheinen, sobald ihr Modell da ist
      if (!this.ar) this.roomLayout.filter(({ id }) => id === entry.id).forEach((state) => this.add(state));
      this.dirty = true;
      if (--waiting === 0) studio.dispose();
    });

    this.el.addEventListener('enter-vr', () => this.changeMode());
    this.el.addEventListener('exit-vr', () => this.changeMode());
    addEventListener('keydown', (e) => e.key === 'Escape' && this.actions.cancel());
  },

  // In AR beginnt der Raum leer: die Positionen des virtuellen Zimmers passen nicht in das echte
  changeMode() {
    const ar = this.el.is('ar-mode');
    this.stopGhost();
    this.select(null);
    this.history = [];
    if (ar !== !!this.ar) {
      if (ar) this.roomLayout = this.snapshot();
      this.ar = ar;
      this.floorY = 0;
      this.restore(ar ? [] : this.roomLayout);
    }
    this.shadowFloor.visible = ar;
    this.panel.centred = false;
    this.lookAround(true);
    this.dirty = true;
  },

  // --- Möbel verwalten ------------------------------------------------------------------------------

  add(state) {
    const item = new Furniture(CATALOG.find(({ id }) => id === state.id), state);
    this.items.push(item);
    this.el.object3D.add(item.object);
    return item;
  },

  snapshot() {
    return this.items.map((item) => item.toState());
  },

  restore(layout) {
    this.select(null);
    this.items.forEach((item) => item.dispose());
    this.items = [];
    layout.filter(({ id }) => CATALOG.find((entry) => entry.id === id)?.model).forEach((state) => this.add(state));
  },

  // Vor jeder Änderung aufrufen, damit Rückgängig den alten Stand kennt
  remember() {
    this.history.push(JSON.stringify(this.snapshot()));
    if (this.history.length > 50) this.history.shift();
    this.dirty = true;
  },

  save() {
    if (!this.ar) localStorage.setItem(STORAGE_KEY, JSON.stringify(this.snapshot()));
    this.dirty = true;
  },

  select(item) {
    this.selected = item;
    this.dirty = true;
  },

  // In VR bleibt jedes Möbelstück vollständig im Zimmer
  keepInside(item) {
    if (this.ar) return;
    const { x, z } = item.extent;
    item.position.x = clamp(item.position.x, -ROOM.width / 2 + x, ROOM.width / 2 - x);
    item.position.z = clamp(item.position.z, -ROOM.depth / 2 + z, ROOM.depth / 2 - z);
  },

  buildActions() {
    const change = (edit) => {
      if (!this.selected) return;
      this.remember();
      edit(this.selected);
      this.keepInside(this.selected);
      this.save();
    };
    // Regler: während des Ziehens nicht jeden Zwischenschritt merken (siehe press)
    const adjust = (edit) => {
      if (!this.selected) return;
      edit(this.selected);
      this.keepInside(this.selected);
      this.dirty = true;
    };
    const setScale = (item, percent) => (item.scale = clamp(Math.round(percent / 5) * 5, 50, 150) / 100);

    this.actions = {
      choose: (entry) => {
        const same = this.ghost?.entry === entry;
        this.stopGhost();
        if (!same) this.startGhost({ id: entry.id });
      },
      cancel: () => this.stopGhost(),
      undo: () => {
        if (!this.history.length) return;
        this.stopGhost();
        const layout = JSON.parse(this.history.pop());
        // Auswahl behalten, solange kein Möbelstück dazukam oder wegfiel
        const index = layout.length === this.items.length ? this.items.indexOf(this.selected) : -1;
        this.restore(layout);
        this.select(this.items[index] ?? null);
        this.save();
      },
      clear: () => {
        this.remember();
        this.restore([]);
        this.save();
      },
      turnBy: (degrees) => change((item) => (item.turn += degToRad(degrees))),
      turnTo: (degrees) =>
        adjust((item) => {
          // Auf dem kürzesten Weg zum Zielwinkel, in 5-Grad-Schritten
          const goal = degToRad(Math.round(degrees / 5) * 5);
          item.turn += THREE.MathUtils.euclideanModulo(goal - item.turn + Math.PI, 2 * Math.PI) - Math.PI;
        }),
      scaleTo: (percent) => adjust((item) => setScale(item, percent)),
      paint: (color) => change((item) => item.setColor(color)),
      duplicate: () => {
        if (!this.selected) return;
        const { id, turn, scale, color } = this.selected.toState();
        this.select(null);
        this.startGhost({ id, turn, scale, color });
      },
      remove: () => {
        const item = this.selected;
        if (!item) return;
        this.remember();
        this.select(null);
        this.items = this.items.filter((other) => other !== item);
        item.dispose();
        this.save();
      },
      done: () => this.select(null)
    };
  },

  // --- Platzieren mit Vorschau ----------------------------------------------------------------------

  startGhost(state) {
    this.select(null);
    this.ghost = new Furniture(CATALOG.find(({ id }) => id === state.id), state);
    this.ghost.setGhost(true);
    this.ghost.object.visible = false;
    this.el.object3D.add(this.ghost.object);
    this.dirty = true;
  },

  stopGhost() {
    if (!this.ghost) return;
    this.ghost.dispose();
    this.ghost = null;
    this.dirty = true;
  },

  moveGhost(pointer, instantly) {
    const { ghost } = this;
    const floor = pointer && this.floorHit(pointer);
    if (!floor) {
      // Kurzes Antippen: Für den Finger gibt es oft noch kein Ergebnis, dann gilt die Vorschau der Bildmitte
      if (pointer?.kind !== 'screen') ghost.object.visible = false;
      return ghost.object.visible;
    }
    ghost.position.copy(floor);
    this.keepInside(ghost);
    if (instantly || !ghost.object.visible) ghost.object.position.copy(ghost.position);
    ghost.object.visible = true;
    return true;
  },

  placeGhost(pointer) {
    if (!this.moveGhost(pointer)) return;
    const state = this.ghost.toState();
    this.stopGhost();
    this.remember();
    const item = this.add(state);
    item.object.scale.setScalar(state.scale * 0.9);
    this.select(item);
    this.save();
    pointer.pulse(0.7, 40);
  },

  // --- Zielen ---------------------------------------------------------------------------------------

  floorHit(pointer) {
    const point = new THREE.Vector3();
    if (this.ar) {
      const real = pointer.realFloor;
      if (real) {
        this.floorY = this.shadowFloor.position.y = real.y;
        return real.clone();
      }
      // Ohne Treffer gilt die Bodenhöhe des Systems. Die kennt nur ein Headset zuverlässig, ein Smartphone
      // erst nach dem ersten Treffer.
      if (pointer.kind !== 'controller') return null;
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.floorY);
    if (pointer.ray.direction.y >= 0 || !pointer.ray.intersectPlane(plane, point)) return null;
    return point.distanceTo(pointer.ray.origin) < MAX_REACH ? point : null;
  },

  pick(pointer) {
    const { ray } = pointer;
    const onPanel = this.panel.hit(ray, pointer.target?.region?.id);
    if (onPanel) return { type: 'panel', ...onPanel };
    if (!this.ghost) {
      this.raycaster.ray.copy(ray);
      const [hit] = this.raycaster.intersectObjects(this.items.map((item) => item.proxy), false);
      if (hit) return { type: 'item', item: hit.object.furniture, point: hit.point, distance: hit.distance };
    }
    const floor = this.floorHit(pointer);
    return floor && { type: 'floor', point: floor, distance: floor.distanceTo(ray.origin) };
  },

  // --- Drücken, Ziehen, Loslassen -------------------------------------------------------------------

  press(pointer) {
    this.active = pointer;
    this.el.object3D.updateMatrixWorld();
    const target = (pointer.target = this.pick(pointer));

    if (target?.type === 'panel') {
      const { region } = target;
      pointer.capture = { type: 'panel', region };
      if (region?.id === 'handle') {
        const { position } = this.panel.object;
        pointer.capture = { type: 'handle', distance: target.distance, offset: position.clone().sub(target.point) };
      } else if (region?.onDrag) {
        // Ein Zug am Regler ist ein einziger Schritt für Rückgängig
        this.remember();
        region.onDrag(target);
      } else if (region) {
        if (region.id.startsWith('scale-')) this.remember();
        region.onPress();
        this.save();
      }
      if (region) pointer.pulse(0.5, 25);
    } else if (this.ghost) {
      pointer.capture = { type: 'ghost' };
      this.moveGhost(pointer, pointer.kind === 'screen');
    } else if (target?.type === 'item') {
      this.select(target.item);
      this.startDrag(pointer, target);
      pointer.pulse(0.5, 25);
    } else {
      pointer.capture = { type: 'empty' };
    }
    if (!['empty', 'ghost'].includes(pointer.capture.type)) this.lookAround(false);
  },

  startDrag(pointer, { item, point }) {
    const { origin, direction } = pointer.ray;
    pointer.capture = {
      type: 'item',
      item,
      grab: point.clone(),
      offset: item.position.clone().sub(point),
      plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -point.y),
      // Bei fast waagerechtem Strahl (Griff auf Augenhöhe) liefe der Schnittpunkt mit der Ebene ins
      // Unendliche. Dann bleibt der Abstand zum Nutzer gleich und das Möbelstück folgt nur der Richtung.
      radius: Math.abs(direction.y) < 0.2 ? Math.hypot(point.x - origin.x, point.z - origin.z) : 0,
      moved: false
    };
  },

  continueCapture(pointer) {
    const { capture, ray } = pointer;
    if (capture.type === 'panel' && capture.region?.onDrag) {
      const at = this.panel.locate(ray);
      if (at) capture.region.onDrag(at);
    }
    if (capture.type === 'handle') {
      this.panel.object.position.copy(ray.at(capture.distance, new THREE.Vector3()).add(capture.offset));
    }
    if (capture.type === 'item') this.dragItem(capture, ray);
  },

  dragItem(capture, ray) {
    const { item, grab, offset, plane, radius } = capture;
    const point = new THREE.Vector3();
    if (radius) {
      point.set(ray.direction.x, 0, ray.direction.z).setLength(radius).add(ray.origin);
    } else if (!ray.intersectPlane(plane, point) || point.distanceTo(ray.origin) > MAX_REACH) {
      return;
    }
    if (!capture.moved) {
      // Kleines Zittern beim Antippen soll nur auswählen, nicht verschieben
      if (Math.hypot(point.x - grab.x, point.z - grab.z) < 0.04) return;
      this.remember();
      capture.moved = true;
    }
    item.position.x = point.x + offset.x;
    item.position.z = point.z + offset.z;
    this.keepInside(item);
  },

  release(pointer, cancelled) {
    const { capture } = pointer;
    pointer.capture = null;
    this.lookAround(true);
    if (!capture) return;
    if (capture.type === 'ghost' && this.ghost && !cancelled) this.placeGhost(pointer);
    if (capture.type === 'empty' && !cancelled) this.select(null);
    if ((capture.type === 'item' && capture.moved) || capture.region?.onDrag) this.save();
  },

  // Am PC dreht Ziehen sonst gleichzeitig die Kamera
  lookAround(enabled) {
    this.el.querySelector('[camera]').setAttribute('look-controls', { enabled, touchEnabled: enabled });
  },

  // Thumbstick: links/rechts dreht, vor/zurück skaliert, stufenlos
  readThumbsticks(delta) {
    const item = this.ghost ?? this.selected;
    let moved = false;
    if (item) {
      this.pointers.all.forEach(({ source }) => {
        const axes = source?.gamepad?.axes;
        if (!axes) return;
        const x = axes[2] ?? axes[0] ?? 0;
        const y = axes[3] ?? axes[1] ?? 0;
        if (Math.max(Math.abs(x), Math.abs(y)) < 0.3) return;
        if (!this.stick.changed && !this.ghost) this.remember();
        this.stick.changed = moved = true;
        if (Math.abs(x) > Math.abs(y)) item.turn -= (degToRad(150) * x * delta) / 1000;
        else item.scale = clamp(item.scale - (0.6 * y * delta) / 1000, 0.5, 1.5);
        this.keepInside(item);
        this.dirty = true;
      });
    }
    if (this.stick.changed && !moved) {
      this.stick.changed = false;
      if (!this.ghost) this.save();
    }
  },

  // --- Jedes Bild -----------------------------------------------------------------------------------

  tick(time, delta) {
    const { camera } = this.el;
    if (!camera) return;
    this.pointers.update();
    const pointers = this.pointers.all;

    const holdsPanel = pointers.some(({ capture }) => ['panel', 'handle'].includes(capture?.type));
    this.panel.place(camera, delta, holdsPanel);
    this.panel.object.updateMatrixWorld();

    const regions = new Set();
    const hoveredItems = new Set();
    pointers.forEach((pointer) => {
      const before = pointer.target?.region?.id ?? pointer.target?.item;
      if (pointer.capture) this.continueCapture(pointer);
      const target = (pointer.target = this.pick(pointer));
      const busy = pointer.capture && pointer.capture.type !== 'ghost';
      if (busy) {
        if (pointer.capture.region?.onDrag) regions.add(pointer.capture.region.id);
        return;
      }
      if (target?.region) regions.add(target.region.id);
      if (target?.item) hoveredItems.add(target.item);
      const now = target?.region?.id ?? target?.item;
      if (now && now !== before) pointer.pulse(0.15, 10);
    });
    if (this.panel.setHovered(regions)) this.dirty = true;

    if (!pointers.includes(this.active)) this.active = pointers[0] ?? null;
    const aiming = this.active ?? (this.pointers.gaze.valid ? this.pointers.gaze : null);
    if (this.ghost) {
      if (this.active?.target?.type === 'panel') this.ghost.object.visible = false;
      else this.moveGhost(aiming);
      this.ghost.animate(delta, false, true);
    }
    this.readThumbsticks(delta);
    this.items.forEach((item) => item.animate(delta, hoveredItems.has(item), item === this.selected));

    this.showReticle(aiming);
    const eye = camera.getWorldPosition(new THREE.Vector3());
    pointers.forEach((pointer) => pointer.updateVisual(eye));

    if (this.dirty) {
      this.dirty = false;
      this.panel.draw(this.describe(), this.actions);
    }
  },

  // Zielring auf dem erkannten Boden; in VR und am PC nur beim Platzieren
  showReticle(pointer) {
    const free = pointer && pointer.target?.type !== 'panel' && pointer.target?.type !== 'item' && !pointer.capture?.item;
    const point = free && (this.ar || this.ghost) ? this.floorHit(pointer) : null;
    this.reticle.visible = !!point;
    if (point) this.reticle.position.set(point.x, point.y + 0.012, point.z);
  },

  describe() {
    const { selected, ghost, ar } = this;
    const mode = ar ? 'AR' : this.el.is('vr-mode') ? 'VR' : 'Desktop';
    const phone = this.pointers.session && this.pointers.gaze.valid;
    const trigger = this.pointers.session && !phone;
    const view = {
      mode,
      canUndo: this.history.length > 0,
      count: this.items.length,
      placing: ghost?.entry.name,
      placingId: ghost?.entry.id
    };
    if (ghost) view.hint = trigger ? 'Auf den Boden zielen und Trigger drücken' : phone ? 'Auf den Boden tippen' : 'Auf den Boden klicken';
    else if (selected) view.hint = trigger ? 'Trigger halten: verschieben · Stick: drehen und skalieren' : 'Möbelstück ziehen, um es zu verschieben';
    else view.hint = this.items.length ? `${this.items.length} Möbel im Raum` : 'Wähle ein Möbelstück aus';
    if (selected) {
      const { entry, turn, scale, color } = selected;
      view.item = {
        name: entry.name,
        thumbnail: entry.thumbnail,
        color,
        size: [entry.size.x, entry.size.z, entry.size.y].map((meters) => Math.round(meters * scale * 100)),
        degrees: Math.round(THREE.MathUtils.euclideanModulo(radToDeg(turn), 360)) % 360,
        percent: Math.round(scale * 100)
      };
    }
    return view;
  }
});
