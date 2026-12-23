/*
 * MR-Raumplaner: Platzieren, Auswählen, Verschieben, Drehen, Skalieren, Färben, Löschen, Rückgängig, Speichern
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 */

const STORAGE_KEY = 'mr-raumplaner-raum';
const MAX_REACH = 8; // Meter
const DOUBLE_PRESS = 400; // ms, in denen ein zweiter Druck noch zum ersten gehört
const ROOM_BOX = new THREE.Box3(
  new THREE.Vector3(-ROOM.width / 2, 0, -ROOM.depth / 2),
  new THREE.Vector3(ROOM.width / 2, ROOM.height, ROOM.depth / 2)
);

// Winkel des Strahls unter dem Horizont
const pitchOf = ({ direction }) => Math.asin(clamp(-direction.y, -1, 1));

// Fehlt der gespeicherte Raum oder ist er unlesbar, beginnt das Zimmer leer
function readRoom() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)).filter(({ id }) => CATALOG.some((entry) => entry.id === id));
  } catch {
    return [];
  }
}

AFRAME.registerComponent('planner', {
  init() {
    this.items = [];
    this.leaving = []; // gelöschte Möbel, die noch ausblenden
    this.pending = readRoom(); // gespeicherte Möbel, deren Modell noch lädt
    this.selected = null;
    this.tool = 'move'; // 'move' | 'turn' | 'scale' | 'color'
    this.ghost = null;
    this.history = [];
    this.ar = false;
    this.floorY = 0; // in AR null, solange die Bodenhöhe unbekannt ist
    this.active = null; // Zeiger, der zuletzt benutzt wurde
    this.stick = { axis: null };
    this.dirty = true;

    const root = this.el.object3D;
    this.catalog = new CatalogPanel();
    this.menu = new ToolMenu();
    this.gizmo = new Gizmo();
    this.realRoom = new RealRoom();
    // In AR fängt diese unsichtbare Fläche die Schatten der Möbel auf dem echten Boden auf
    this.shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.3, depthWrite: false }));
    this.shadowFloor.receiveShadow = true;
    this.shadowFloor.visible = this.realRoom.visible = false;
    root.add(this.shadowFloor, this.realRoom, this.catalog.object, this.menu.object, this.gizmo.object);

    this.pointers = new Pointers(this.el, {
      press: (pointer) => this.press(pointer),
      release: (pointer, how) => this.release(pointer, how)
    });
    this.raycaster = new THREE.Raycaster();
    this.buildActions();

    const studio = new ThumbnailStudio();
    let waiting = CATALOG.length;
    loadCatalog((entry) => {
      if (entry.model) {
        entry.thumbnail = studio.render(entry);
        this.warmUp(entry);
        // Gespeicherte Möbel erscheinen, sobald ihr Modell da ist
        const ready = this.pending.filter(({ id }) => id === entry.id);
        this.pending = this.pending.filter((state) => !ready.includes(state));
        this.items.push(...ready.map((state) => this.create(state)));
      }
      this.dirty = true;
      if (--waiting === 0) studio.dispose();
    });

    this.el.addEventListener('enter-vr', () => this.changeMode());
    this.el.addEventListener('exit-vr', () => this.changeMode());
    addEventListener('keydown', (e) => e.key === 'Escape' && this.actions.cancel());
    // Antwortet das Headset erst nach dem Aufbau der Szene, hält A-Frame den VR-Knopf weiter für einen Vollbild-Knopf
    navigator.xr?.isSessionSupported('immersive-vr').then((vr) => vr && document.querySelector('#start-vr').classList.remove('fullscreen'));
  },

  // Shader übersetzen und Texturen hochladen, bevor sie gebraucht werden: sonst stockt das Bild beim ersten Platzieren
  warmUp(entry) {
    const { renderer, camera, object3D } = this.el;
    entry.sample = new Furniture(entry); // bleibt erhalten, sonst verwirft Three.js das Shader-Programm wieder
    entry.sample.materials.forEach((material) =>
      ['map', 'normalMap', 'roughnessMap', 'metalnessMap'].forEach((slot) => material[slot] && renderer.initTexture(material[slot]))
    );
    if (!camera) return;
    renderer.compile(entry.sample.object, camera, object3D);
    renderer.compile(object3D, camera);
  },

  changeMode() {
    const ar = this.el.is('ar-mode');
    this.stopGhost();
    this.select(null);
    this.floorY = ar ? null : 0;
    if (ar && !this.ar) {
      // In AR beginnt der Raum leer: die Positionen des virtuellen Zimmers passen nicht in das echte
      this.virtual = { layout: this.snapshot(), history: this.history };
      this.ar = true;
      this.history = [];
      this.restore([]);
    } else if (!ar && this.ar) {
      this.ar = false;
      this.history = this.virtual.history;
      this.restore(this.virtual.layout);
    }
    this.shadowFloor.visible = this.realRoom.visible = ar;
    this.catalog.placed = false;
    this.lookAround(true);
    this.dirty = true;
  },

  // --- Möbel verwalten ------------------------------------------------------------------------------

  create(state) {
    const item = new Furniture(CATALOG.find(({ id }) => id === state.id), state);
    item.ground = this.floorY ?? 0;
    item.appear();
    this.el.object3D.add(item.object);
    return item;
  },

  snapshot() {
    return [...this.items.map((item) => item.toState()), ...this.pending];
  },

  // Bestehende Möbel gleiten zum alten Stand; nur was fehlt, kommt dazu oder verschwindet
  restore(layout) {
    const ready = ({ id }) => CATALOG.find((entry) => entry.id === id).model;
    const gone = new Map(this.items.map((item) => [item.key, item]));
    this.pending = layout.filter((state) => !ready(state));
    this.items = layout.filter(ready).map((state) => {
      const item = gone.get(state.key);
      if (!item) return this.create(state);
      gone.delete(state.key);
      item.apply(state);
      return item;
    });
    gone.forEach((item) => this.dismiss(item));
    if (!this.items.includes(this.selected)) this.select(null);
  },

  dismiss(item) {
    item.removed = true;
    this.leaving.push(item);
  },

  // Vor jeder Änderung aufrufen, damit Rückgängig den alten Stand kennt
  remember() {
    this.history.push(JSON.stringify(this.snapshot()));
    if (this.history.length > 50) this.history.shift();
    this.dirty = true;
  },

  save() {
    // Griff berührt, aber nichts verändert: kein Schritt für Rückgängig
    if (this.history.at(-1) === JSON.stringify(this.snapshot())) this.history.pop();
    if (!this.ar) localStorage.setItem(STORAGE_KEY, JSON.stringify(this.snapshot()));
    this.dirty = true;
  },

  select(item) {
    if (!item) this.menu.wanted = false; // auch die andere Hand trifft es ab sofort nicht mehr
    this.selected = item;
    this.dirty = true;
  },

  // Nie unter den Boden; hat auf dem Smartphone zuerst ein Tisch als Boden gegolten, darf es noch hinunter. In VR bleibt
  // jedes Möbelstück im Zimmer und stellt sich nahe einer Wand bündig an sie.
  keepInside(item) {
    const { position, ground } = item;
    position.y = Math.max(position.y, Math.min(ground, this.floorY ?? ground));
    if (this.ar) return;
    const { x, y, z } = item.extent;
    const hold = (value, limit) => (Math.abs(value) > limit - 0.06 ? Math.sign(value) * Math.max(limit, 0) : value);
    position.x = hold(position.x, ROOM.width / 2 - x);
    position.y = Math.min(position.y, Math.max(ROOM.height - y, 0));
    position.z = hold(position.z, ROOM.depth / 2 - z);
  },

  buildActions() {
    this.actions = {
      choose: (entry) => {
        this.stopGhost();
        this.startGhost({ id: entry.id });
      },
      cancel: () => this.stopGhost(),
      undo: () => {
        if (!this.history.length) return;
        this.stopGhost();
        this.stick.axis = null; // ein noch gedrückter Stick beginnt danach einen neuen Schritt
        this.restore(JSON.parse(this.history.pop()));
        this.save();
      },
      clear: () => {
        this.remember();
        this.restore([]);
        this.save();
        this.active.feedback('remove');
      },
      useTool: (tool) => {
        this.tool = tool;
        this.dirty = true;
      },
      paint: (color) => {
        this.remember();
        this.selected.setColor(color);
        this.save();
      },
      duplicate: () => {
        const { id, turn, scale, color } = this.selected.toState();
        this.startGhost({ id, turn, scale, color });
      },
      remove: () => {
        const item = this.selected;
        this.remember();
        this.items = this.items.filter((other) => other !== item);
        this.dismiss(item);
        this.select(null);
        this.save();
        this.active.feedback('remove');
      },
      done: () => this.select(null)
    };
  },

  // --- Platzieren mit Vorschau ----------------------------------------------------------------------

  startGhost(state) {
    this.select(null);
    this.ghost = this.create(state);
    this.ghost.setGhost(true);
    this.ghost.facing = state.turn === undefined; // dreht sich beim ersten Bodentreffer zum Nutzer
    this.ghost.since = performance.now();
    this.ghost.hidden = true; // bis der Strahl den Boden trifft
    this.dirty = true;
  },

  stopGhost() {
    if (!this.ghost) return;
    this.dismiss(this.ghost);
    this.ghost = null;
    this.dirty = true;
  },

  moveGhost(pointer, instantly) {
    const { ghost } = this;
    const { object } = ghost;
    const floor = pointer && this.surfaceHit(pointer)?.floor;
    if (!floor) {
      // Kurzes Antippen: Für den Finger gibt es oft noch kein Ergebnis, dann gilt die Vorschau der Bildmitte
      if (pointer?.kind !== 'screen') ghost.hidden = true;
      return !ghost.hidden;
    }
    if (ghost.facing) {
      // Vorderseite zum Nutzer, im virtuellen Zimmer parallel zu den Wänden
      const quarter = Math.PI / 2;
      const facing = bearing(pointer.ray.origin, floor);
      ghost.turn = object.rotation.y = this.ar ? facing : Math.round(facing / quarter) * quarter;
      ghost.facing = false;
    }
    ghost.position.copy(floor);
    ghost.ground = floor.y;
    this.keepInside(ghost);
    if (instantly || !object.visible) object.position.copy(ghost.position);
    ghost.hidden = false;
    return true;
  },

  // Die Vorschau selbst wird zum Möbelstück; das blaue Hologramm geht dabei in das Material über
  placeGhost(pointer) {
    if (!this.moveGhost(pointer)) return;
    const item = this.ghost;
    this.remember();
    this.ghost = null;
    item.setGhost(false);
    item.popSpeed = -3; // gibt beim Aufsetzen kurz nach
    this.items.push(item);
    this.select(item);
    this.save();
    pointer.feedback('place');
  },

  // --- Zielen ---------------------------------------------------------------------------------------

  // Wo der Strahl im Zimmer endet (point, normal) und wo ein Möbelstück darunter auf dem Boden stünde (floor)
  surfaceHit({ ray, kind, realFloor }) {
    const { origin, direction } = ray;
    const under = (point) => new THREE.Vector3(point.x, this.floorY, point.z);
    if (this.ar) {
      this.raycaster.ray.copy(ray);
      const [hit] = this.raycaster.intersectObjects(this.realRoom.surfaces, false);
      if (hit) {
        const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        if (normal.dot(direction) > 0) normal.negate();
        return { point: hit.point, normal, floor: under(hit.point) };
      }
      // Ohne erkannten Boden gilt der Hit-Test. Auch Tische sind waagerechte Flächen; das Headset kennt die Bodenhöhe
      // ungefähr, dort zählt nur, was nahe am Boden liegt.
      if (realFloor && this.realRoom.floorY === null && (kind !== 'controller' || Math.abs(realFloor.y) < 0.25)) {
        this.floorY = realFloor.y;
        return { point: realFloor.clone(), normal: UP, floor: realFloor.clone() };
      }
      if (this.floorY === null) return null;
    } else if (ROOM_BOX.containsPoint(origin)) {
      const point = ray.intersectBox(ROOM_BOX, new THREE.Vector3());
      const normal = new THREE.Vector3();
      ['x', 'y', 'z'].forEach((axis) => {
        if (point[axis] < ROOM_BOX.min[axis] + 1e-4) normal[axis] = 1;
        if (point[axis] > ROOM_BOX.max[axis] - 1e-4) normal[axis] = -1;
      });
      return { point, normal: normal.normalize(), floor: under(point) };
    }
    // Freie Sicht: Schnitt mit der Bodenebene. Nahe am Horizont endet der Strahl nach MAX_REACH statt im Unendlichen.
    if (direction.y > 0.2) return null;
    const flat = Math.max(Math.hypot(direction.x, direction.z), 1e-6);
    const away = direction.y < 0 ? ((origin.y - this.floorY) * flat) / -direction.y : Infinity;
    const far = Math.min(away, MAX_REACH) / flat;
    const floor = new THREE.Vector3(origin.x + direction.x * far, this.floorY, origin.z + direction.z * far);
    return away < MAX_REACH ? { point: floor, normal: UP, floor } : { point: ray.at(MAX_REACH, new THREE.Vector3()), floor };
  },

  pick(pointer) {
    const { ray, kind, target: previous } = pointer;
    const front = this.menu.hit(ray, previous?.region?.id) ?? this.catalog.hit(ray, previous?.region?.id);
    if (front) return front;
    if (!this.ghost) {
      const handle = this.selected && this.gizmo.item === this.selected && this.gizmo.hit(ray, kind, previous?.id);
      if (handle) return handle;
      this.raycaster.ray.copy(ray);
      const [hit] = this.raycaster.intersectObjects(this.items.map((item) => item.proxy), false);
      if (hit) {
        const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        return { type: 'item', item: hit.object.furniture, point: hit.point, normal };
      }
    }
    const surface = this.surfaceHit(pointer);
    return surface && { type: 'floor', ...surface };
  },

  // --- Drücken, Ziehen, Loslassen -------------------------------------------------------------------

  press(pointer) {
    pointer.capture = { type: 'none' };
    // Solange eine Hand etwas zieht, greift die andere nicht ein
    if (this.pointers.all.some((other) => other !== pointer && other.capture?.item)) return;
    this.active = pointer;
    this.el.object3D.updateMatrixWorld();
    const target = (pointer.target = this.pick(pointer));
    const settled = ({ since }) => performance.now() - since > DOUBLE_PRESS;

    if (target?.type === 'panel') {
      const { region, panel } = target;
      if (region?.id === 'handle') {
        pointer.capture = { type: 'grip', panel, distance: target.distance, offset: panel.object.position.clone().sub(target.point) };
      } else {
        pointer.capture = { type: 'panel', panel };
        if (region && settled(region)) {
          panel.flash(this.pointers.all.indexOf(pointer));
          pointer.feedback('press');
          region.onPress();
        }
      }
    } else if (this.ghost) {
      if (!settled(this.ghost)) return;
      pointer.capture = { type: 'ghost' };
      this.moveGhost(pointer, pointer.kind === 'screen');
    } else if (target?.type === 'handle') {
      const grab = this.gizmo.start(target.id, pointer.ray);
      if (!grab) return;
      this.remember();
      pointer.capture = grab;
      pointer.feedback('press');
    } else if (target?.type === 'item') {
      this.select(target.item);
      this.startDrag(pointer, target);
      pointer.feedback('press');
    } else {
      pointer.capture = { type: 'empty' };
    }
    if (!['empty', 'ghost'].includes(pointer.capture.type)) this.lookAround(false);
  },

  startDrag(pointer, { item, point }) {
    const { ray, kind } = pointer;
    const { origin, direction } = ray;
    const away = Math.hypot(point.x - origin.x, point.z - origin.z);
    pointer.capture = {
      type: 'item',
      item,
      grab: point.clone(),
      local: item.object.worldToLocal(point.clone()),
      slack: (kind === 'controller' ? 0.018 : 0.006) * point.distanceTo(origin),
      // Fast waagerechter oder steigender Strahl (Griff auf Augenhöhe): Sein Schnittpunkt mit der Ebene auf Griffhöhe liefe ins
      // Unendliche. Dann zählt seine Neigung, als hinge der Fuß des Möbelstücks am Strahl: Hand senken holt es heran.
      tilt: direction.y > -0.25 ? Math.atan2(Math.max(origin.y - item.position.y, 0.3), away) - pitchOf(ray) : null,
      offset: null // Abstand zum gezogenen Punkt, sobald das Ziehen begonnen hat
    };
  },

  // Punkt auf Griffhöhe, an den der Strahl das Möbelstück zieht
  dragPoint({ item, grab, tilt }, ray) {
    const { origin, direction } = ray;
    const flat = Math.max(Math.hypot(direction.x, direction.z), 1e-6);
    const away =
      tilt === null
        ? ((origin.y - grab.y) * flat) / -direction.y
        : Math.max(origin.y - item.position.y, 0.3) / Math.tan(clamp(pitchOf(ray) + tilt, 0.08, 1.4));
    if (!(away > 0)) return null;
    const far = Math.min(away, MAX_REACH) / flat;
    return new THREE.Vector3(origin.x + direction.x * far, grab.y, origin.z + direction.z * far);
  },

  dragItem(capture, ray) {
    const { item, grab, slack } = capture;
    // Kleines Zittern beim Antippen soll nur auswählen, nicht verschieben
    if (!capture.offset && ray.distanceToPoint(grab) < slack) return;
    const point = this.dragPoint(capture, ray);
    if (!point) return;
    if (!capture.offset) {
      this.remember();
      capture.offset = item.position.clone().sub(point);
    }
    item.position.x = point.x + capture.offset.x;
    item.position.z = point.z + capture.offset.z;
    this.keepInside(item);
  },

  continueCapture(pointer) {
    const { capture, ray } = pointer;
    if (capture.type === 'grip') {
      capture.panel.object.position.copy(ray.at(capture.distance, new THREE.Vector3()).add(capture.offset));
    } else if (capture.type === 'item') {
      this.dragItem(capture, ray);
    } else if (capture.type === 'handle') {
      const event = this.gizmo.drag(capture, ray, !this.ar);
      if (event) pointer.feedback(event);
      this.keepInside(capture.item);
    }
  },

  // dragged: am PC hat der Nutzer nur die Kamera gedreht; lost: Eingabe abgebrochen oder verschwunden
  release(pointer, { dragged, lost }) {
    const { capture, target } = pointer;
    pointer.capture = null;
    this.lookAround(true);
    if (!capture) return;
    const { type } = capture;
    // Eine Karte lässt sich auch festhalten, auf den Boden ziehen und dort loslassen
    const dropped = capture.panel === this.catalog && type === 'panel' && target?.type === 'floor';
    if (this.ghost && !lost && (dropped || (type === 'ghost' && !dragged && target?.type !== 'panel'))) this.placeGhost(pointer);
    if (type === 'empty' && !dragged && !lost) this.select(null);
    if (type === 'handle' || capture.offset) {
      if (type !== 'grip') this.save();
      pointer.feedback('release');
    }
  },

  // Am PC dreht Ziehen sonst gleichzeitig die Kamera
  lookAround(enabled) {
    this.el.querySelector('[camera]').setAttribute('look-controls', { enabled, touchEnabled: enabled });
  },

  // Thumbstick: links/rechts dreht, vor/zurück skaliert, stufenlos
  readThumbsticks(delta, held) {
    const { stick } = this;
    const item = this.ghost ?? this.selected;
    const push = this.pointers.all
      .map(({ source }) => source?.gamepad?.axes ?? [])
      .map((axes) => ({ x: axes[2] ?? 0, y: axes[3] ?? 0 })) // 0 und 1 melden am Smartphone den Ort des Fingers
      .find(({ x, y }) => Math.max(Math.abs(x), Math.abs(y)) > 0.25);
    if (stick.axis && (!push || item !== stick.item)) {
      stick.axis = null;
      if (this.items.includes(stick.item)) this.save();
    }
    if (!item || !push) return;
    if (!stick.axis) {
      // Die zuerst gewählte Richtung gilt, bis der Stick wieder in der Mitte steht
      Object.assign(stick, { axis: Math.abs(push.x) > Math.abs(push.y) ? 'x' : 'y', item, position: this.ghost ? null : item.position.clone() });
      if (!this.ghost) this.remember();
    }
    const value = push[stick.axis];
    const amount = (Math.sign(value) * Math.max(Math.abs(value) - 0.25, 0)) / 0.75;
    if (stick.axis === 'x') item.turn -= (degToRad(150) * amount * delta) / 1000;
    else {
      // Alle drei Maße wachsen im gleichen Verhältnis, bis eines seine Grenze erreicht
      const { scale } = item;
      const spare = Object.entries(maxScale(item.entry)).map(([axis, most]) => most / scale[axis]);
      scale.multiplyScalar(clamp(1 - (0.8 * amount * delta) / 1000, MIN_SCALE / Math.min(...scale.toArray()), Math.min(...spare)));
    }
    // Weicht einer Wand nur so weit aus wie gerade nötig; zieht zugleich eine Hand, gilt ihr Ort
    if (held.has(item)) stick.position?.copy(item.position);
    else if (stick.position) item.position.copy(stick.position);
    this.keepInside(item);
  },

  // --- Jedes Bild -----------------------------------------------------------------------------------

  tick(time, elapsed) {
    const { camera, renderer } = this.el;
    if (!camera || !this.readHead(camera)) return;
    const delta = clamp(elapsed, 1, 50); // nach einer Pause nicht springen
    const eye = camera.getWorldPosition(new THREE.Vector3());
    this.pointers.update(delta);
    const pointers = this.pointers.all;
    if (!pointers.includes(this.active)) this.active = pointers[0] ?? null;
    if (this.ar) this.readRealRoom(eye);
    this.arrangePanels(camera, eye, delta, pointers);

    const hoveredItems = new Set();
    const hoveredHandles = new Set();
    pointers.forEach((pointer) => {
      const { capture } = pointer;
      const identify = (target) => target?.region?.id ?? target?.id ?? target?.item;
      const before = identify(pointer.target);
      if (capture) this.continueCapture(pointer);
      const target = (pointer.target = this.heldTarget(pointer) ?? this.pick(pointer));
      if (capture && capture.type !== 'ghost') return;
      if (target?.type === 'item') hoveredItems.add(target.item);
      if (target?.type === 'handle') hoveredHandles.add(target.id);
      const now = identify(target);
      if (now && now !== before) pointer.feedback('hover');
    });

    if (this.ghost) {
      const aiming = this.active ?? (this.pointers.gaze.valid ? this.pointers.gaze : null);
      if (this.active?.target?.type === 'panel') this.ghost.hidden = true;
      else this.moveGhost(aiming);
    }
    const heldItems = new Set(pointers.map(({ capture }) => capture?.item).filter(Boolean));
    this.readThumbsticks(delta, heldItems);

    let moving = false;
    [...this.items, ...this.leaving, ...(this.ghost ? [this.ghost] : [])].forEach((item) => {
      const ghost = item === this.ghost;
      const state = { hovered: hoveredItems.has(item), selected: ghost || item === this.selected, held: ghost || heldItems.has(item) };
      moving = item.animate(delta, state) || moving;
    });
    this.leaving = this.leaving.filter((item) => {
      if (item.pop < 0.03) item.dispose();
      return item.pop >= 0.03;
    });
    // Der Schatten wird nur neu berechnet, wenn sich etwas bewegt
    if (moving) renderer.shadowMap.needsUpdate = true;
    if (this.ar) this.shadowFloor.position.set(eye.x, this.floorY ?? 0, eye.z);

    const handle = pointers.find(({ capture }) => capture?.type === 'handle')?.capture.id;
    const shown = this.selected ?? (this.ghost?.hidden ? null : this.ghost);
    this.gizmo.update(shown, this.ghost ? 'color' : this.tool, eye, delta, handle, hoveredHandles);
    this.showPointers(pointers, eye, delta);
    // Das Punktraster hilft beim Einrichten und tritt sonst zurück
    dotStrength.value = ease(dotStrength.value, this.ghost || heldItems.size ? 1 : this.selected ? 0.7 : 0.4, delta, 5);

    if (this.dirty) {
      this.dirty = false;
      const view = this.describeCatalog();
      this.catalog.show(view, this.actions);
      // Auf dem Smartphone verdrängt das Menü den Katalog und nennt darum selbst den Modus
      const mode = this.pointers.phone && view.mode;
      if (this.selected) this.menu.show({ tool: this.tool, color: this.selected.color, mode }, this.actions);
    }
  },

  // A-Frame bewegt die Kamera erst beim Zeichnen. Ohne diese Zeilen erschiene der Katalog im ersten Bild am Boden und
  // hinkte auf dem Smartphone immer ein Bild hinterher. Gibt false zurück, solange die Brille ihre Lage nicht kennt.
  readHead(camera) {
    const { frame, renderer } = this.el;
    if (!this.pointers.session) return true;
    const space = renderer.xr.getReferenceSpace();
    if (!space || !frame?.getViewerPose(space)) return false;
    renderer.xr.updateCamera(camera);
    return true;
  },

  readRealRoom(eye) {
    const { frame, renderer } = this.el;
    if (this.floorY === null && this.pointers.headset) this.floorY = 0;
    this.realRoom.update([...(frame.detectedPlanes ?? [])], frame, renderer.xr.getReferenceSpace(), eye, this.floorY);
    this.floorY = this.realRoom.floorY ?? this.floorY;
  },

  // Solange etwas gezogen wird, endet der Strahl am gegriffenen Punkt
  heldTarget({ capture }) {
    const point =
      capture?.type === 'item' ? capture.item.object.localToWorld(capture.local.clone()) : capture?.type === 'handle' ? this.gizmo.handlePoint(capture.id) : null;
    return point && { type: 'handle', id: capture.id, item: capture.item, point };
  },

  arrangePanels(camera, eye, delta, pointers) {
    const { catalog, menu, selected } = this;
    const { headset, phone } = this.pointers;
    const { elements } = camera.projectionMatrix;
    const narrow = phone || (!headset && elements[0] > elements[5]); // Smartphone: Platz für nur eine Fläche
    const held = pointers.map(({ capture }) => capture).filter((capture) => capture?.item);
    const dragging = held.some(({ offset }) => offset !== null); // beim bloßen Antippen noch nicht
    const aimedAt = (panel) => pointers.some(({ target, capture }) => target?.panel === panel || capture?.panel === panel);

    if (catalog.movable !== headset) this.dirty = true;
    catalog.movable = headset;
    catalog.wanted = !(narrow && selected) && !(headset && catalog.away);
    // Beim Wechsel zu einem anderen Möbelstück blendet das Menü erst aus und dann daneben ein, statt hinüberzufliegen
    if (!headset || !menu.object.visible) menu.item = selected;
    menu.wanted = !!selected && menu.item === selected && !(headset && held.length);
    if (headset) {
      catalog.float(camera, eye, delta, aimedAt(catalog), pointers.some(({ capture }) => capture?.type === 'grip'));
      if (menu.item) menu.float(menu.item, camera, eye, catalog.object.position, delta, aimedAt(menu));
    } else {
      catalog.dock(camera, -1, phone ? 0.7 : 0.46);
      menu.dock(camera, 1, phone ? 0.7 : 0.42);
    }
    const hovered = (panel) => pointers.map(({ target }) => (target?.panel === panel ? target.region : null));
    catalog.animate(delta, hovered(catalog), headset && dragging ? 0.35 : 1);
    menu.animate(delta, hovered(menu));
  },

  // Auf dem Smartphone zeigt der Zeiger in der Bildmitte den erkannten Boden
  showPointers(pointers, eye, delta) {
    const { gaze, mouse, headset } = this.pointers;
    if (gaze.valid) {
      const surface = !pointers.length && this.surfaceHit(gaze);
      gaze.target = surface ? { type: 'floor', ...surface } : null;
    }
    new Set([...pointers, gaze, mouse]).forEach((pointer) => pointer.updateVisual(eye, delta, pointer === this.active || !headset));
  },

  describeCatalog() {
    const { selected, ghost, ar, tool } = this;
    const { headset, phone } = this.pointers;
    let hint = this.items.length ? 'Zum Bearbeiten Möbelstück wählen' : 'Möbelstück auswählen';
    if (ghost) hint = headset ? 'Auf den Boden zielen und Trigger drücken' : phone ? 'Auf den Boden tippen' : 'Auf den Boden klicken';
    else if (selected) {
      hint = {
        move: 'Pfeil oder Möbelstück ziehen',
        turn: headset ? 'Am Ring oder mit dem Stick drehen' : 'Am Ring ziehen',
        scale: headset ? 'Am Würfel oder mit dem Stick ändern' : 'An einem Würfel ziehen',
        color: 'Farbe im Menü wählen'
      }[tool];
    }
    return {
      mode: ar ? 'AR' : this.el.is('vr-mode') ? 'VR' : 'Browser',
      hint,
      loaded: CATALOG.map(({ thumbnail, failed }) => (thumbnail ? 1 : failed ? 2 : 0)),
      canUndo: this.history.length > 0,
      count: this.items.length,
      placing: ghost?.entry.name,
      placingId: ghost?.entry.id,
      movable: headset
    };
  }
});
