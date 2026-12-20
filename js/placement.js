/*
 * MR-Raumplaner: Platzierung per Strahl (VR, Desktop) und per Hit-Test (AR)
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 */

function addFurniture(scene, furniture, { x, y, z, turn = 0, scale = 1, color = null }) {
  const [width, , depth] = furniture.size;
  const item = addEntity(scene, { class: 'placed' });
  item.furniture = furniture;
  item.object3D.position.set(x, y, z);
  item.object3D.rotation.y = turn;
  item.object3D.scale.setScalar(scale);
  // Der Modellursprung liegt vorne links am Boden, darum um halbe Breite und Tiefe verschieben
  const model = addEntity(item, {
    class: 'clickable',
    'gltf-model': `url(${furniture.model})`,
    shadow: '',
    scale: furniture.size.map((meters, i) => meters / furniture.native[i]).join(' '),
    position: `${-width / 2} 0 ${depth / 2}`
  });
  item.furnitureColor = color;
  model.addEventListener('model-loaded', () => colorFurniture(item, item.furnitureColor));
}

// color null: Originalfarbe. Das erste Mesh ist die Hauptfläche (beim Sofa der Stoff, sonst das Holz)
function colorFurniture(item, color) {
  item.furnitureColor = color;
  const mesh = item.firstElementChild.getObject3D('mesh')?.getObjectByProperty('isMesh', true);
  if (!mesh) return;
  mesh.userData.original ??= mesh.material.color.clone();
  mesh.material.color.set(color ?? mesh.userData.original);
}

AFRAME.registerComponent('placement', {
  init() {
    const scene = this.el;
    let selected = FURNITURE[0];

    const place = oncePerPress((point) => {
      // Ist ein Möbelstück ausgewählt, hebt ein Druck auf den Boden nur die Auswahl auf
      const { manipulation } = scene.components;
      if (manipulation.selected) {
        manipulation.select(null);
        return;
      }
      addFurniture(scene, selected, point);
      scene.emit('furniture-placed');
    });

    // Ziehen zum Umsehen endet auch mit "click": nur ein Klick ohne Bewegung platziert
    let press;
    const pointer = (e) => (e.changedTouches ? e.changedTouches[0] : e);
    const remember = (e) => {
      // A-Frame sendet eigene CustomEvents namens "mousedown" ohne Koordinaten
      if (!(e instanceof CustomEvent)) press = pointer(e);
    };
    ['mousedown', 'touchstart'].forEach((type) => addEventListener(type, remember, true));
    const dragged = (raw) => {
      if (!raw || !press) return false;
      return Math.hypot(pointer(raw).clientX - press.clientX, pointer(raw).clientY - press.clientY) > 5;
    };

    scene.addEventListener('furniture-selected', (e) => (selected = e.detail));
    scene.addEventListener('click', (e) => {
      if (e.target.id !== 'floor' || dragged(e.detail.mouseEvent || e.detail.touchEvent)) return;
      place(e.detail.intersection.point);
    });
    // AR: die Position beim Drücken verwerfen; ohne neuen Treffer würde sonst an der alten Stelle platziert
    scene.addEventListener('ar-hit-test-select-start', (e) => e.detail.position.set(NaN, NaN, NaN));
    scene.addEventListener('ar-hit-test-select', (e) => {
      if (!Number.isNaN(e.detail.position.x)) place(e.detail.position);
    });

    const onModeChange = () => {
      const ar = scene.is('ar-mode');
      // Der Strahl trifft auch unsichtbare Objekte: in AR darf der Boden keinen Tipp abfangen
      scene.querySelector('#floor').classList.toggle('clickable', !ar);
      // Der AR-Zielring darf nach dem Verlassen von AR nicht stehen bleiben
      const reticle = scene.getObject3D('ar-hit-test');
      if (reticle) reticle.material.visible = ar;
      this.source = null;
    };
    scene.addEventListener('enter-vr', onModeChange);
    scene.addEventListener('exit-vr', onModeChange);
  },

  // shortcut: nutzt Interna von ar-hit-test (A-Frame 1.8.0), bei einem Versionswechsel prüfen.
  // A-Frame verwirft die Trefferquelle nach jedem Druck, und bei einem Menü-Tipp vor dem ersten
  // Treffer für immer. Darum die letzte Controller-Quelle (sonst die Blickrichtung) wiederherstellen.
  tick() {
    const ar = this.el.components['ar-hit-test'];
    if (!this.el.is('ar-mode') || !ar || !ar.data.enabled) return;
    if (ar.hitTest) this.source = ar.hitTest;
    else ar.hitTest = this.source && !this.source.transient ? this.source : ar.viewerHitTest;
  }
});
