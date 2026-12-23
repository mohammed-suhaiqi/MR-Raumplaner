/*
 * MR-Raumplaner: gemeinsame Gestaltung (Farben, Flächen, Glaskasten, Zeiger, Maßschilder)
 * Autoren: Mohammed Al-Suhaiqi, Muneer Al-Shetri
 *
 * Vorbild ist die App "Layout" der Meta Quest: weiße Linien, blaue Flächen und Griffe in Magenta.
 */

const BLUE = '#007FFF';
const MAGENTA = '#F000F0';
const FONT = 'Inter, Roboto, system-ui, "Segoe UI", sans-serif';

const { degToRad, radToDeg, clamp, euclideanModulo } = THREE.MathUtils;
// Gleitet unabhängig von der Bildrate zum Zielwert; speed: je größer, desto schneller
const ease = (from, to, delta, speed) => from + (to - from) * (1 - Math.exp((-delta * speed) / 1000));
// Himmelsrichtung eines Punkts vom Auge aus und Unterschied zweier Richtungen (-π bis π)
const bearing = (point, eye) => Math.atan2(point.x - eye.x, point.z - eye.z);
const turnBetween = (from, to) => euclideanModulo(to - from + Math.PI, 2 * Math.PI) - Math.PI;

// Material für Zeichen und Flächen, die kein Licht brauchen. fragment setzt "color" und "alpha"; head gilt für beide
// Shader, tools nur für den Fragment-Shader.
function flatMaterial(uniforms, { vertex = '', fragment, head = '', tools = '', ...options }) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec2 vPoint; ${head}
      void main() {
        vPoint = uv;
        vec3 place = position;
        ${vertex}
        gl_Position = projectionMatrix * modelViewMatrix * vec4(place, 1.0);
      }`,
    fragmentShader: `varying vec2 vPoint; ${head} ${tools}
      void main() {
        vec3 color; float alpha;
        ${fragment}
        gl_FragColor = vec4(color, alpha);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    ...options
  });
}

// Abgerundetes Rechteck. Die Kante berechnet der Shader, sie bleibt darum in jeder Entfernung scharf.
function roundedBox(color, renderOrder) {
  const uniforms = {
    size: { value: new THREE.Vector2(1, 1) },
    radius: { value: 0 },
    tone: { value: new THREE.Color(color) },
    opacity: { value: 0 }
  };
  const material = flatMaterial(uniforms, {
    head: 'uniform vec2 size; uniform float radius; uniform vec3 tone; uniform float opacity;',
    vertex: 'place.xy *= size;',
    fragment: `
      vec2 corner = abs((vPoint - 0.5) * size) - size * 0.5 + radius;
      float edge = length(max(corner, 0.0)) + min(max(corner.x, corner.y), 0.0) - radius;
      color = tone;
      alpha = opacity * clamp(0.5 - edge / fwidth(edge), 0.0, 1.0);`,
    depthTest: false
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.renderOrder = renderOrder;
  mesh.frustumCulled = false; // Die Größe kennt nur der Shader
  return mesh;
}

// Fläche mit gezeichneter Textur. Die Farben der Zeichnung gehen unverändert auf den Schirm: Mit colorSpace = sRGB
// müsste der Browser jedes neue Bild umrechnen, was auf der Quest das Hochladen bremst.
class Picture extends THREE.Mesh {
  constructor(shape, width, height, renderOrder) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const map = new THREE.CanvasTexture(canvas);
    map.premultiplyAlpha = true;
    map.anisotropy = 8;
    super(
      shape,
      new THREE.ShaderMaterial({
        uniforms: { map: { value: map }, opacity: { value: 1 } },
        vertexShader: 'varying vec2 vPoint; void main() { vPoint = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying vec2 vPoint; uniform sampler2D map; uniform float opacity; void main() { gl_FragColor = texture2D(map, vPoint) * opacity; }',
        transparent: true,
        premultipliedAlpha: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false
      })
    );
    this.renderOrder = renderOrder;
    this.map = map;
    this.context = canvas.getContext('2d');
  }

  set opacity(value) {
    this.material.uniforms.opacity.value = value;
  }

  // Sofort hochladen statt mitten im Zeichnen des linken Auges
  upload() {
    this.map.needsUpdate = true;
    AFRAME.scenes[0].renderer.initTexture(this.map);
  }
}

// Gläserner Kasten um ein Möbelstück: zeigt Auswahl und Vorschau, ohne das Möbelstück zu verdecken
class GlassBox extends THREE.Mesh {
  constructor() {
    const uniforms = {
      size: { value: new THREE.Vector3(1, 1, 1) },
      amount: { value: 0 },
      fill: { value: 0.1 },
      tone: { value: new THREE.Color(BLUE) }
    };
    super(
      GlassBox.shape ??= new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
      flatMaterial(uniforms, {
        head: 'uniform vec3 size; uniform float amount; uniform float fill; uniform vec3 tone; varying vec2 vFace;',
        vertex: `
          vFace = abs(normal.x) > 0.5 ? size.zy : abs(normal.y) > 0.5 ? size.xz : size.xy;
          vPoint *= vFace;`,
        fragment: `
          vec2 inside = min(vPoint, vFace - vPoint);
          float edge = min(inside.x, inside.y);
          float pixel = fwidth(edge);
          float line = 1.0 - smoothstep(0.003, 0.003 + pixel * 1.5, edge);
          float inner = (1.0 - smoothstep(0.0, 0.001 + pixel, abs(edge - 0.03))) * 0.4;
          color = mix(tone, vec3(1.0), line * 0.6 + inner * 0.8);
          alpha = clamp(line + inner + exp(-edge * 16.0) * 0.35 + fill, 0.0, 1.0) * amount;`,
        side: THREE.DoubleSide
      })
    );
    this.renderOrder = 2;
  }

  set({ x, y, z }, amount, fill) {
    const { uniforms } = this.material;
    uniforms.size.value.set(x, y, z);
    uniforms.amount.value = amount;
    uniforms.fill.value = fill;
    this.visible = amount > 0.01;
  }
}

// Weicher Schatten direkt unter dem Möbelstück; verblasst, wenn es angehoben wird
class ContactShadow extends THREE.Mesh {
  constructor(width, depth) {
    const uniforms = { size: { value: new THREE.Vector2(width, depth) }, amount: { value: 0 } };
    super(
      ContactShadow.shape ??= new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      flatMaterial(uniforms, {
        head: 'uniform vec2 size; uniform float amount;',
        vertex: 'place.xz *= size * 0.5 + 0.2; vPoint = place.xz;',
        fragment: `
          vec2 corner = abs(vPoint) - size * 0.5 + 0.1;
          float edge = length(max(corner, 0.0)) + min(max(corner.x, corner.y), 0.0) - 0.1;
          color = vec3(0.0);
          alpha = pow(1.0 - smoothstep(-0.3, 0.16, edge), 1.5) * amount;`
      })
    );
    this.frustumCulled = false;
  }

  place(object, ground) {
    const lift = Math.max(object.position.y - ground, 0);
    this.position.y = (0.004 - lift) / object.scale.y;
    this.material.uniforms.amount.value = 0.55 * Math.max(1 - lift / 0.8, 0);
  }
}

// Zeiger aus blauen Scheiben mit weißem Punkt; liegt auf der getroffenen Fläche
class Cursor extends THREE.Mesh {
  constructor() {
    super(
      new THREE.PlaneGeometry(1, 1),
      flatMaterial(
        { press: { value: 0 }, amount: { value: 0 }, tone: { value: new THREE.Color(BLUE) } },
        {
          head: 'uniform float press; uniform float amount; uniform vec3 tone;',
          fragment: `
            float r = length(vPoint - 0.5) * 2.0 / (1.0 - press * 0.18);
            float pixel = fwidth(r);
            #define DISC(size) (1.0 - smoothstep(size - pixel, size, r))
            float rings = 0.28 * DISC(0.75) + 0.12 * DISC(0.6) + 0.13 * DISC(0.46) + 0.13 * DISC(0.33) + 0.14 * DISC(0.2);
            float middle = DISC(0.033 + pixel * 1.2);
            color = mix(mix(tone, vec3(0.25, 0.7, 1.0), rings * rings * 0.65), vec3(1.0), middle);
            alpha = max(rings * (1.0 + press * 0.25), middle) * amount;`
        }
      )
    );
    this.renderOrder = 22;
    this.normal = new THREE.Vector3(0, 0, 1);
  }

  place(point, normal, size, onTop) {
    this.position.copy(point).addScaledVector(normal, 0.006);
    this.quaternion.setFromUnitVectors(this.normal, normal);
    this.scale.setScalar(size);
    this.material.depthTest = !onTop;
  }
}

// Blaues Schild mit weißer Schrift, zum Beispiel "82 cm"
class Label extends Picture {
  constructor() {
    super(new THREE.PlaneGeometry(4, 1), 384, 96, 6);
  }

  write(text) {
    if (text === this.text) return;
    this.text = text;
    const { context } = this;
    context.clearRect(0, 0, 384, 96);
    context.font = `600 50px ${FONT}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const width = context.measureText(text).width + 72;
    context.fillStyle = 'rgba(24, 88, 200, 0.9)';
    context.beginPath();
    context.roundRect(192 - width / 2, 4, width, 88, 44);
    context.fill();
    context.fillStyle = '#FFF';
    context.fillText(text, 192, 51);
    this.upload();
  }

  // Dem Auge zugewandt; die Schrift läuft in die Richtung, in der man "along" von dort aus sieht
  align(point, along, eye, height) {
    const z = new THREE.Vector3().subVectors(eye, point).normalize();
    const x = along.clone().projectOnPlane(z).normalize();
    this.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
    this.position.copy(point);
    this.scale.setScalar(height);
  }
}
