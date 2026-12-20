/*
 * MR-Raumplaner: ein gemeinsamer Zeiger für Controller, Hände, Touch und Maus
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 *
 * Jede Eingabe liefert genau einen Strahl. In XR ist das der targetRaySpace, also die Richtung, die auch
 * das System selbst zum Zielen benutzt. Sichtbarer Strahl und Auswahl stammen aus derselben Quelle.
 */

class Pointer {
  constructor(kind, source) {
    this.kind = kind; // 'mouse' | 'controller' | 'screen' | 'gaze'
    this.source = source;
    this.ray = new THREE.Ray();
    this.valid = false;
    this.pressed = false;
    this.capture = null;
    this.target = null;
    if (kind === 'controller') this.buildVisual();
  }

  buildVisual() {
    const beam = new THREE.CylinderGeometry(0.0015, 0.003, 1, 8, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    const colors = [];
    const tone = new THREE.Color(ACCENT);
    const { position } = beam.attributes;
    for (let i = 0; i < position.count; i++) colors.push(tone.r, tone.g, tone.b, position.getZ(i) > 0.5 ? 0.25 : 0.95);
    beam.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    const overlay = { transparent: true, depthWrite: false, toneMapped: false };
    this.beam = new THREE.Mesh(beam, new THREE.MeshBasicMaterial({ ...overlay, vertexColors: true }));
    this.beam.renderOrder = 21;
    this.dot = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ ...overlay, color: '#FFF', depthTest: false }));
    this.dot.renderOrder = 22;
  }

  aim(origin, direction) {
    if (!this.valid) {
      this.ray.set(origin, direction);
      this.valid = true;
      return;
    }
    // Zittern der Hand dämpfen: kleine Winkel stark, schnelle Bewegungen gar nicht
    const amount = THREE.MathUtils.clamp(this.ray.direction.angleTo(direction) / 0.025, 0.2, 1);
    this.ray.direction.lerp(direction, amount).normalize();
    this.ray.origin.lerp(origin, Math.max(amount, 0.5));
  }

  updateVisual(camera) {
    if (!this.beam) return;
    const distance = this.target ? this.target.distance : 4;
    this.beam.visible = this.valid;
    this.beam.position.copy(this.ray.origin);
    this.beam.scale.set(1, 1, distance);
    this.beam.lookAt(this.ray.at(distance, new THREE.Vector3()));
    this.dot.visible = this.valid && !!this.target;
    if (this.target) {
      this.dot.position.copy(this.target.point);
      this.dot.scale.setScalar((this.pressed ? 0.0035 : 0.005) * Math.max(distance, 0.6));
      this.dot.lookAt(camera);
    }
  }

  pulse(strength, duration) {
    this.source?.gamepad?.hapticActuators?.[0]?.pulse?.(strength, duration);
  }

  remove() {
    this.beam?.removeFromParent();
    this.dot?.removeFromParent();
    this.hitSource?.cancel?.();
  }
}

class Pointers {
  constructor(scene, { press, release }) {
    this.scene = scene;
    this.press = press;
    this.release = release;
    this.mouse = new Pointer('mouse');
    this.gaze = new Pointer('gaze'); // Bildmitte des Smartphones in AR
    this.tracked = new Map();
    this.raycaster = new THREE.Raycaster();
    this.cursor = new THREE.Vector2();
    this.queue = [];

    const listen = () => this.listenToCanvas(scene.canvas);
    if (scene.canvas) listen();
    else scene.addEventListener('render-target-loaded', listen);
    scene.addEventListener('enter-vr', () => this.startSession());
    scene.addEventListener('exit-vr', () => this.endSession());
  }

  get all() {
    if (!this.session) return this.mouse.valid ? [this.mouse] : [];
    return [...this.tracked.values()].filter((pointer) => pointer.valid);
  }

  listenToCanvas(canvas) {
    const move = (e) => {
      const box = canvas.getBoundingClientRect();
      this.cursor.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
      this.mouse.valid = true;
      this.aimMouse();
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerdown', (e) => {
      if (this.session || e.button !== 0 || !e.isPrimary) return;
      move(e);
      this.mouse.start = { x: e.clientX, y: e.clientY };
      this.mouse.pressed = true;
      this.press(this.mouse);
    });
    const up = (e) => {
      if (!this.mouse.pressed) return;
      this.mouse.pressed = false;
      // Ziehen zum Umsehen ist kein Klick
      const { start } = this.mouse;
      const dragged = e.type === 'pointercancel' || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6;
      this.release(this.mouse, dragged);
      if (e.pointerType !== 'mouse') this.mouse.valid = false;
    };
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }

  aimMouse() {
    const { camera } = this.scene;
    if (!camera) return;
    camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.cursor, camera);
    this.mouse.ray.copy(this.raycaster.ray);
  }

  startSession() {
    const { renderer } = this.scene;
    const session = renderer.xr.getSession();
    if (!session) return;
    this.session = session;
    this.ar = this.scene.is('ar-mode');

    // Hit-Test-Ergebnisse gibt es nur innerhalb eines Bildes, darum verarbeitet erst update() die Ereignisse
    session.addEventListener('selectstart', (e) => {
      const pointer = this.track(e.inputSource);
      this.readPose(pointer, e.frame);
      this.queue.push({ pointer, pressed: true });
    });
    session.addEventListener('selectend', (e) => {
      const pointer = this.tracked.get(e.inputSource);
      if (pointer) this.queue.push({ pointer, pressed: false });
    });

    if (!this.ar) return;
    // Hit-Test: je Controller eine Quelle (siehe track), dazu Touch und Bildmitte für Smartphones
    const failed = (error) => console.warn('Hit-Test nicht verfügbar', error);
    session
      .requestHitTestSourceForTransientInput?.({ profile: 'generic-touchscreen' })
      .then((source) => (this.touchHitSource = source), failed);
    session
      .requestReferenceSpace('viewer')
      .then((space) => session.requestHitTestSource({ space }))
      .then((source) => (this.gaze.hitSource = source), failed);
  }

  endSession() {
    this.tracked.forEach((pointer) => pointer.remove());
    this.tracked.clear();
    this.session = this.touchHitSource = this.gaze.hitSource = null;
    this.ar = false;
    this.queue = [];
    this.mouse.valid = this.mouse.pressed = false;
  }

  track(source) {
    let pointer = this.tracked.get(source);
    if (!pointer) {
      pointer = new Pointer(source.targetRayMode === 'screen' ? 'screen' : 'controller', source);
      if (pointer.beam) this.scene.object3D.add(pointer.beam, pointer.dot);
      if (this.ar && pointer.kind === 'controller') {
        this.session
          .requestHitTestSource?.({ space: source.targetRaySpace })
          .then((hitSource) => (pointer.hitSource = hitSource), (error) => console.warn('Hit-Test nicht verfügbar', error));
      }
      this.tracked.set(source, pointer);
    }
    return pointer;
  }

  readPose(pointer, frame) {
    const space = this.scene.renderer.xr.getReferenceSpace();
    const pose = space && frame?.getPose(pointer.source.targetRaySpace, space);
    if (!pose) {
      pointer.valid = false;
      return;
    }
    const { position, orientation } = pose.transform;
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(orientation);
    if (pointer.kind === 'screen') pointer.valid = false; // Finger direkt folgen
    pointer.aim(new THREE.Vector3().copy(position), direction);
  }

  update() {
    if (!this.session) {
      if (this.mouse.valid) this.aimMouse();
      return;
    }
    const { frame, camera } = this.scene;
    const sources = new Set(this.session.inputSources);
    sources.forEach((source) => this.readPose(this.track(source), frame));
    camera.getWorldPosition(this.gaze.ray.origin);
    camera.getWorldDirection(this.gaze.ray.direction);
    this.gaze.valid = this.ar && ![...this.tracked.values()].some((pointer) => pointer.kind === 'controller');
    if (this.ar) [this.gaze, ...this.tracked.values()].forEach((pointer) => (pointer.realFloor = this.findRealFloor(pointer) ?? null));

    this.queue.splice(0).forEach(({ pointer, pressed }) => {
      if (pointer.pressed === pressed || !pointer.valid) return;
      pointer.pressed = pressed;
      if (pressed) this.press(pointer);
      else this.release(pointer, false);
    });
    this.tracked.forEach((pointer, source) => {
      if (sources.has(source)) return;
      if (pointer.pressed) this.release(pointer, true);
      pointer.remove();
      this.tracked.delete(source);
    });
  }

  // Treffer auf einer erkannten waagerechten Fläche der echten Umgebung
  findRealFloor(pointer) {
    const { frame, renderer } = this.scene;
    const space = renderer.xr.getReferenceSpace();
    if (!frame || !space) return null;
    let results = [];
    if (pointer.kind === 'screen') {
      if (!this.touchHitSource) return null;
      results = frame
        .getHitTestResultsForTransientInput(this.touchHitSource)
        .filter((hit) => !hit.inputSource || hit.inputSource === pointer.source)
        .flatMap((hit) => [...hit.results]);
    } else if (pointer.hitSource) {
      results = frame.getHitTestResults(pointer.hitSource);
    }
    const up = new THREE.Vector3();
    for (const result of results) {
      const pose = result.getPose(space);
      if (!pose) continue;
      up.set(0, 1, 0).applyQuaternion(pose.transform.orientation);
      if (up.y > 0.8) return new THREE.Vector3().copy(pose.transform.position);
    }
    return null;
  }
}
