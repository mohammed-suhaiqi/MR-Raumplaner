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

function addEntity(parent, attributes, tag = 'a-entity') {
  const el = document.createElement(tag);
  Object.entries(attributes).forEach(([name, value]) => el.setAttribute(name, value));
  parent.appendChild(el);
  return el;
}

function addLabel(parent, value, position = '0 0 0.01') {
  return addEntity(parent, { text: `value: ${value}; align: center; width: 1.4; color: #FFF`, position });
}

AFRAME.registerComponent('furniture-menu', {
  init() {
    const scene = this.el.sceneEl;
    const idle = '#555';
    const active = '#1B8CA6';

    // Der Raycaster prüft nur das Mesh des Elements selbst, darum trägt jede Fläche die Klasse "clickable"
    addEntity(this.el, {
      class: 'clickable',
      geometry: 'primitive: plane; width: 0.6; height: 0.86',
      material: 'color: #222; opacity: 0.85; shader: flat'
    });
    // Beschriftungen ohne Umlaute: die eingebauten A-Frame-Schriften enthalten nur ASCII
    addLabel(this.el, 'Katalog', '0 0.35 0.02');

    const buttons = FURNITURE.map((item, i) => {
      const button = addEntity(this.el, {
        class: 'clickable',
        geometry:'primitive: plane; width: 0.5; height: 0.12',
        material: `color: ${i === 0 ? active : idle}; shader: flat`,
        position: `0 ${0.22 - i * 0.14} 0.01`
      });
      addLabel(button, item.name);
      button.addEventListener('click', () => {
        buttons.forEach((b) => b.setAttribute('material', 'color', b === button ? active : idle));
        scene.emit('furniture-selected', item);
      });
      return button;
    });

    const mode = addLabel(this.el, 'Modus: Desktop', '0 -0.36 0.02');
    const showMode = (name) => mode.setAttribute('text', 'value', `Modus: ${name}`);
    scene.addEventListener('enter-vr', () => showMode(scene.is('ar-mode') ? 'AR' : 'VR'));
    scene.addEventListener('exit-vr', () => showMode('Desktop'));
  }
});

// Panel dreht sich zum Nutzer, nur um die Hochachse, damit es aufrecht bleibt
AFRAME.registerComponent('face-camera', {
  init() {
    this.target = new THREE.Vector3();
  },
  tick() {
    const camera = this.el.sceneEl.camera;
    if (!camera) return;
    camera.getWorldPosition(this.target);
    this.target.y = this.el.object3D.position.y;
    this.el.object3D.lookAt(this.target);
  }
});
