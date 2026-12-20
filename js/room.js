/*
 * MR-Raumplaner: virtuelles Zimmer und Licht
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 */

const ROOM = { width: 7, depth: 6, height: 2.7 };

AFRAME.registerComponent('room', {
  init() {
    const scene = this.el;
    const root = scene.object3D;
    const { renderer } = scene;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const sun = new THREE.DirectionalLight('#FFF1DC', 2.4);
    sun.position.set(-3, 5, 2.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 14 });
    root.add(sun);
    root.environment = this.buildEnvironment(renderer);
    root.environmentIntensity = 0.95;

    this.room = this.buildRoom();
    root.add(this.room);
    // In AR soll die echte Umgebung sichtbar bleiben
    scene.addEventListener('enter-vr', () => (this.room.visible = !scene.is('ar-mode')));
    scene.addEventListener('exit-vr', () => (this.room.visible = true));
  },

  // Weiches Umgebungslicht für die Materialien, aus einer kleinen Lichtbox berechnet
  buildEnvironment(renderer) {
    const box = new THREE.Scene();
    const add = (color, size, position) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      mesh.position.set(...position);
      box.add(mesh);
      return mesh;
    };
    add('#B9B2A8', [10, 6, 10], [0, 2, 0]);
    add('#A8988A', [9.8, 0.1, 9.8], [0, -0.9, 0]);
    add('#FFF', [6, 0.1, 6], [0, 4.8, 0]).material.color.multiplyScalar(3);
    add('#DCEBFF', [0.1, 3, 5], [-4.8, 2, 0]).material.color.multiplyScalar(5);
    const generator = new THREE.PMREMGenerator(renderer);
    const { texture } = generator.fromScene(box, 0.04);
    generator.dispose();
    return texture;
  },

  buildRoom() {
    const room = new THREE.Group();
    const { width, depth, height } = ROOM;
    const paint = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.95 });
    const add = (geometry, material, position, turn = 0) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...position);
      mesh.rotation.y = turn;
      mesh.receiveShadow = true;
      room.add(mesh);
      return mesh;
    };

    const boards = new THREE.TextureLoader().load('models/floor/floor_diff.jpg');
    boards.colorSpace = THREE.SRGBColorSpace;
    boards.wrapS = boards.wrapT = THREE.RepeatWrapping;
    boards.repeat.set(width / 2, depth / 2);
    boards.anisotropy = 8;
    const floor = new THREE.MeshStandardMaterial({ map: boards, roughness: 0.55 });
    add(new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2), floor, [0, 0, 0]);
    add(new THREE.PlaneGeometry(width, depth).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#EFEBE4' }), [0, height, 0]);

    const wall = paint('#E8E2D8');
    const trim = paint('#FBFAF7');
    [
      [width, [0, 0, -depth / 2], 0, paint('#8FA39A')],
      [width, [0, 0, depth / 2], Math.PI, wall],
      [depth, [-width / 2, 0, 0], Math.PI / 2, wall],
      [depth, [width / 2, 0, 0], -Math.PI / 2, wall]
    ].forEach(([length, [x, , z], turn, material]) => {
      add(new THREE.PlaneGeometry(length, height), material, [x, height / 2, z], turn);
      add(new THREE.BoxGeometry(length, 0.09, 0.03), trim, [x, 0.045, z], turn);
    });

    // Fenster in der linken Wand
    const x = -width / 2 + 0.02;
    const view = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.5), new THREE.MeshBasicMaterial({ map: this.buildSky(), toneMapped: false }));
    view.position.set(x, 1.55, -0.4);
    view.rotation.y = Math.PI / 2;
    room.add(view);
    [-1.2, 0, 1.2].forEach((offset) => add(new THREE.BoxGeometry(0.06, 1.56, 0.07), trim, [x, 1.55, -0.4 + offset]));
    [-0.75, 0.75].forEach((offset) => add(new THREE.BoxGeometry(0.06, 0.07, 2.47), trim, [x, 1.55 + offset, -0.4]));
    add(new THREE.BoxGeometry(0.2, 0.04, 2.6), trim, [x + 0.08, 0.76, -0.4]);
    return room;
  },

  buildSky() {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 256;
    const context = canvas.getContext('2d');
    const gradient = context.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, '#8FC1EA');
    gradient.addColorStop(0.7, '#E4F1FA');
    gradient.addColorStop(0.72, '#A9BFA4');
    gradient.addColorStop(1, '#7F9B7A');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 256);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }
});
