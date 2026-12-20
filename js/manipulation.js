/*
 * MR-Raumplaner: platzierte Möbel auswählen, verschieben, drehen, skalieren, färben, löschen, speichern
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 */

const STORAGE_KEY = 'mr-raumplaner';
const ROOM_LIMIT = 3.8; // Meter von der Raummitte bis kurz vor die Wand
const MAX_REACH = 8;

AFRAME.registerComponent('manipulation', {
  init() {
    const scene = this.el;
    this.selected = null;
    this.drag = null;
    this.thumbstick = 0;

    scene.addEventListener('mousedown', (e) => {
      const item = e.target.parentElement;
      // Controller- und Touch-Cursor melden denselben Druck: der erste gewinnt
      if (this.drag || !item?.classList.contains('placed') || !e.detail.intersection) return;
      this.select(item);
      this.startDrag(item, e.detail);
    });
    // A-Frame-Events steigen bis zum Fenster auf; am PC zählt so auch Loslassen außerhalb der Szene
    ['mouseup', 'touchend', 'touchcancel'].forEach((type) => addEventListener(type, () => this.endDrag()));
    scene.addEventListener('exit-vr', () => {
      this.endDrag();
      this.thumbstick = 0;
    });

    scene.addEventListener('thumbstickmoved', (e) => {
      const x = Math.abs(e.detail.x) > 0.3 ? e.detail.x : 0;
      if (this.thumbstick && !x && this.selected) this.save();
      this.thumbstick = x;
    });

    scene.addEventListener('object-action', (e) => this.act(e.detail));
    scene.addEventListener('furniture-placed', () => this.save());
    this.load();
  },

  select(item) {
    if (item === this.selected) return;
    if (this.selected) this.selected.removeObject3D('frame');
    this.selected = item;
    if (item) item.setObject3D('frame', this.makeFrame(item.furniture.size));
    this.el.emit('object-selected', item && item.furniture);
  },

  makeFrame([width, height, depth]) {
    const box = new THREE.BoxGeometry(width + 0.04, height + 0.04, depth + 0.04);
    const frame = new THREE.Group();
    frame.add(
      new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: '#1B8CA6', transparent: true, opacity: 0.2, depthWrite: false })),
      new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: '#1B8CA6' }))
    );
    frame.position.y = height / 2;
    return frame;
  },

  startDrag(item, { cursorEl, intersection }) {
    const ray = cursorEl.components.raycaster.raycaster.ray;
    const grab = intersection.point.clone();
    this.drag = {
      item,
      ray,
      grab,
      offset: item.object3D.position.clone().sub(grab),
      plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -grab.y),
      // Bei fast waagerechtem Strahl (Griff auf Augenhöhe) liefe der Schnittpunkt mit der Ebene ins
      // Unendliche. Dann bleibt der Abstand zum Nutzer gleich und das Möbelstück folgt nur der Richtung.
      radius: Math.abs(ray.direction.y) < 0.2 ? Math.hypot(grab.x - ray.origin.x, grab.z - ray.origin.z) : 0,
      moved: false
    };
    this.lookAround(false);
  },

  // Ohne XR dreht Ziehen sonst gleichzeitig die Kamera
  lookAround(enabled) {
    this.el.querySelector('[camera]').setAttribute('look-controls', { enabled, touchEnabled: enabled });
  },

  endDrag() {
    if (!this.drag) return;
    const { moved } = this.drag;
    this.drag = null;
    this.lookAround(true);
    if (moved) this.save();
  },

  tick(time, delta) {
    if (this.selected && this.thumbstick) {
      this.selected.object3D.rotation.y += (this.thumbstick * Math.PI * delta) / 2000;
    }
    if (this.drag) this.moveDragged();
  },

  moveDragged() {
    const { item, ray, grab, offset, plane, radius } = this.drag;
    const point = new THREE.Vector3();
    if (radius) {
      point.set(ray.direction.x, 0, ray.direction.z).setLength(radius).add(ray.origin);
    } else if (!ray.intersectPlane(plane, point) || point.distanceTo(ray.origin) > MAX_REACH) {
      return;
    }
    // Kleines Zittern beim Antippen soll nur auswählen, nicht verschieben
    if (!this.drag.moved && Math.hypot(point.x - grab.x, point.z - grab.z) < 0.05) return;
    this.drag.moved = true;

    const limit = this.el.is('ar-mode') ? Infinity : ROOM_LIMIT;
    item.object3D.position.x = THREE.MathUtils.clamp(point.x + offset.x, -limit, limit);
    item.object3D.position.z = THREE.MathUtils.clamp(point.z + offset.z, -limit, limit);
  },

  act({ type, value }) {
    if (type === 'clear') {
      this.select(null);
      this.el.querySelectorAll('.placed').forEach((item) => item.remove());
    }
    const item = this.selected;
    if (item) {
      const { rotation, scale } = item.object3D;
      if (type === 'turn') rotation.y += THREE.MathUtils.degToRad(value);
      if (type === 'scale') scale.setScalar(THREE.MathUtils.clamp(scale.x + value, 0.5, 1.5));
      if (type === 'color') colorFurniture(item, value);
      if (type === 'delete' || type === 'done') this.select(null);
      if (type === 'delete') item.remove();
    }
    this.save();
  },

  save() {
    const layout = [...this.el.querySelectorAll('.placed')].map((item) => {
      const { position, rotation, scale } = item.object3D;
      return {
        name: item.furniture.name,
        x: position.x,
        y: position.y,
        z: position.z,
        turn: rotation.y,
        scale: scale.x,
        color: item.furnitureColor
      };
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  },

  load() {
    JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]').forEach((saved) => {
      const furniture = FURNITURE.find(({ name }) => name === saved.name);
      if (furniture) addFurniture(this.el, furniture, saved);
    });
  }
});
