/*
 * MR-Raumplaner: Objektkatalog und UI-Panel
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 */

// size: Breite, Höhe, Tiefe in Metern; native: Maße des glTF-Modells (Kenney Furniture Kit, CC0)
const FURNITURE = [
  { name: 'Stuhl', model: 'models/chair.glb', size: [0.45, 0.9, 0.45], native: [0.2, 0.47, 0.2] },
  { name: 'Tisch', model: 'models/table.glb', size: [1.2, 0.75, 0.7], native: [0.841, 0.327, 0.447] },
  { name: 'Sofa', model: 'models/sofa.glb', size: [1.8, 0.8, 0.85], native: [0.98, 0.46, 0.41] },
  { name: 'Regal', model: 'models/shelf.glb', size: [0.8, 1.8, 0.3], native: [0.4, 0.88, 0.25] }
];
// null: Originalfarbe des Modells
const COLORS = [null, '#F2F2F2', '#3B3B3B', '#2F6690', '#A63D40'];
const IDLE = '#555';
const ACTIVE = '#1B8CA6';
const DANGER = '#7A3B3B';

function addEntity(parent, attributes, tag = 'a-entity') {
  const el = document.createElement(tag);
  Object.entries(attributes).forEach(([name, value]) => el.setAttribute(name, value));
  parent.appendChild(el);
  return el;
}

// Beschriftungen ohne Umlaute: die eingebauten A-Frame-Schriften enthalten nur ASCII
function addLabel(parent, value, position = '0 0 0.01', width = 1.4) {
  return addEntity(parent, { text: `value: ${value}; align: center; width: ${width}; color: #FFF`, position });
}

// In XR melden Controller-Cursor und Touch-Cursor denselben Druck kurz nacheinander: nur der erste zählt
function oncePerPress(handler) {
  let last = -Infinity;
  return (...args) => {
    if (performance.now() - last < 250) return;
    last = performance.now();
    handler(...args);
  };
}

function addButton(parent, { label = '', x = 0, y, width = 0.5, height = 0.12, color = IDLE }, onClick) {
  const button = addEntity(parent, {
    class: 'clickable',
    geometry: `primitive: plane; width: ${width}; height: ${height}`,
    material: `color: ${color}; shader: flat`,
    position: `${x} ${y} 0.01`
  });
  if (label) addLabel(button, label);
  button.addEventListener('click', oncePerPress(onClick));
  // Rückmeldung, worauf der Strahl gerade zeigt
  button.addEventListener('mouseenter', () => button.object3D.scale.setScalar(1.08));
  button.addEventListener('mouseleave', () => button.object3D.scale.setScalar(1));
  return button;
}

AFRAME.registerComponent('furniture-menu', {
  init() {
    const scene = this.el.sceneEl;

    // Der Raycaster prüft nur das Mesh des Elements selbst, darum trägt jede Fläche die Klasse "clickable"
    addEntity(this.el, {
      class: 'clickable',
      geometry: 'primitive: plane; width: 0.6; height: 1',
      material: 'color: #222; opacity: 0.85; shader: flat'
    });

    const catalog = this.buildCatalog(scene);
    const tools = this.buildTools(scene);
    const show = (page, visible) => {
      page.setAttribute('visible', visible);
      // Der Strahl trifft auch unsichtbare Flächen
      page.querySelectorAll('[geometry]').forEach((el) => el.classList.toggle('clickable', visible));
    };
    const showPage = (furniture) => {
      show(catalog, !furniture);
      show(tools, !!furniture);
      if (furniture) this.toolsTitle.setAttribute('text', 'value', furniture.name);
    };
    scene.addEventListener('object-selected', (e) => showPage(e.detail));
    showPage(null);

    const mode = addLabel(this.el, 'Modus: Desktop', '0 -0.43 0.02');
    const showMode = (name) => mode.setAttribute('text', 'value', `Modus: ${name}`);
    scene.addEventListener('enter-vr', () => showMode(scene.is('ar-mode') ? 'AR' : 'VR'));
    scene.addEventListener('exit-vr', () => showMode('Desktop'));
  },

  buildCatalog(scene) {
    const page = addEntity(this.el, {});
    addLabel(page, 'Katalog', '0 0.42 0.02');
    const buttons = FURNITURE.map((item, i) => {
      const button = addButton(page, { label: item.name, y: 0.29 - i * 0.14, color: i === 0 ? ACTIVE : IDLE }, () => {
        buttons.forEach((b) => b.setAttribute('material', 'color', b === button ? ACTIVE : IDLE));
        scene.emit('furniture-selected', item);
      });
      return button;
    });

    // Löscht alles, darum erst beim zweiten Druck innerhalb von drei Sekunden
    let timer = null;
    const setLabel = (value) => clear.firstElementChild.setAttribute('text', 'value', value);
    const disarm = () => {
      clearTimeout(timer);
      timer = null;
      setLabel('Alle entfernen');
    };
    const clear = addButton(page, { label: 'Alle entfernen', y: -0.3, color: DANGER }, () => {
      if (timer) {
        disarm();
        scene.emit('object-action', { type: 'clear' });
      } else {
        timer = setTimeout(disarm, 3000);
        setLabel('Wirklich?');
      }
    });
    return page;
  },

  buildTools(scene) {
    const page = addEntity(this.el, {});
    const act = (type, value) => () => scene.emit('object-action', { type, value });
    this.toolsTitle = addLabel(page, '', '0 0.43 0.02');
    addLabel(page, 'Greifen und ziehen zum Bewegen', '0 0.36 0.02', 0.75);

    const addStepper = (label, y, type, step) => {
      addLabel(page, label, `0 ${y} 0.02`);
      addButton(page, { label: '-', x: -0.19, y, width: 0.12 }, act(type, -step));
      addButton(page, { label: '+', x: 0.19, y, width: 0.12 }, act(type, step));
    };
    addStepper('Drehen', 0.25, 'turn', 15);
    addStepper('Skala', 0.11, 'scale', 0.1);
    COLORS.forEach((color, i) => {
      addButton(page, { x: -0.2 + i * 0.1, y: -0.02, width: 0.08, height: 0.08, color: color ?? '#C58B5E' }, act('color', color));
    });
    addButton(page, { label: 'Entfernen', y: -0.15, color: DANGER }, act('delete'));
    addButton(page, { label: 'Fertig', y: -0.29, color: ACTIVE }, act('done'));
    return page;
  }
});

// Panel dreht sich zum Nutzer, nur um die Hochachse, damit es aufrecht bleibt. Ist es länger als eine
// Sekunde außer Sicht, zu nah oder zu weit weg, gleitet es links ins Sichtfeld zurück.
AFRAME.registerComponent('follow-user', {
  init() {
    this.eye = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.goal = new THREE.Vector3();
    this.lostFor = 0;
    this.gliding = false;
  },

  tick(time, delta) {
    const { camera, components } = this.el.sceneEl;
    if (!camera) return;
    const panel = this.el.object3D.position;
    camera.getWorldPosition(this.eye);
    camera.getWorldDirection(this.forward);

    const halfView = Math.atan(1 / camera.projectionMatrix.elements[0]);
    const heading = Math.atan2(this.forward.x, this.forward.z);
    const bearing = Math.atan2(panel.x - this.eye.x, panel.z - this.eye.z);
    const angle = Math.abs(THREE.MathUtils.euclideanModulo(bearing - heading + Math.PI, 2 * Math.PI) - Math.PI);
    const distance = Math.hypot(panel.x - this.eye.x, panel.z - this.eye.z);

    const lost = angle > halfView || distance > 3 || distance < 0.5;
    this.lostFor = lost ? this.lostFor + delta : 0;
    if (this.lostFor > 1000 && !this.gliding && !components.manipulation.drag) {
      this.gliding = true;
      const side = heading + Math.min(halfView / 2, 0.5);
      this.goal.set(this.eye.x + Math.sin(side) * 1.7, this.eye.y - 0.3, this.eye.z + Math.cos(side) * 1.7);
      // In VR nicht hinter die Wand
      if (!this.el.sceneEl.is('ar-mode')) {
        this.goal.x = THREE.MathUtils.clamp(this.goal.x, -ROOM_LIMIT, ROOM_LIMIT);
        this.goal.z = THREE.MathUtils.clamp(this.goal.z, -ROOM_LIMIT, ROOM_LIMIT);
      }
    }
    if (this.gliding) {
      panel.lerp(this.goal, Math.min(1, delta / 150));
      if (panel.distanceTo(this.goal) < 0.01) {
        this.gliding = false;
        this.lostFor = 0;
      }
    }

    this.eye.y = panel.y;
    this.el.object3D.lookAt(this.eye);
  }
});

// Holzdielen für den Boden des virtuellen Zimmers, im Browser gezeichnet statt als Bilddatei geladen
AFRAME.registerComponent('plank-floor', {
  init() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const context = canvas.getContext('2d');
    for (let row = 0; row < 8; row++) {
      for (let plank = 0; plank < 2; plank++) {
        const x = plank * 256 + (row % 2) * 128;
        context.fillStyle = `hsl(28, 18%, ${46 + ((row * 5 + plank * 3) % 7) * 1.5}%)`;
        // Versetzte Dielen laufen über den Rand hinaus, darum ein zweites Mal links zeichnen
        [x, x - 512].forEach((left) => context.fillRect(left + 1, row * 64 + 1, 254, 62));
      }
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(3, 6);
    texture.anisotropy = 8;
    const { material } = this.el.getObject3D('mesh');
    material.map = texture;
    material.needsUpdate = true;
  }
});
