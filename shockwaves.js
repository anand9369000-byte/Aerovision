import * as THREE from "three";

export class ShockWaveSystem {
  constructor(scene, wingChord = 3.2, wingSpan = 14.0) {
    this.group = new THREE.Group();
    this.chord = wingChord;
    this.span = wingSpan;
    this.time = 0;

    // 1. Transonic Normal Shock Sheet + Bright Rim (0.80 <= M < 1.05)
    const normalGeo = new THREE.PlaneGeometry(this.span, 2.4, 24, 1);
    this.normalMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uColor: { value: new THREE.Color(0x00f0ff) }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uIntensity;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          float baseGlow = 1.0 - smoothstep(0.0, 1.0, vUv.y);
          float sharpCore = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.12, 0.55, vUv.y));
          float shimmer = 0.85 + 0.15 * sin(vUv.x * 36.0 + uTime * 18.0);
          float alpha = (baseGlow * 0.45 + sharpCore * 0.65) * shimmer * uIntensity;
          gl_FragColor = vec4(uColor + vec3(0.45) * sharpCore, clamp(alpha, 0.0, 0.92));
        }
      `
    });
    this.normalShock = new THREE.Mesh(normalGeo, this.normalMat);

    const normalRimGeo = new THREE.EdgesGeometry(normalGeo);
    this.normalRimMat = new THREE.LineBasicMaterial({
      color: 0x7ceeff,
      transparent: true,
      opacity: 0.95
    });
    this.normalShock.add(new THREE.LineSegments(normalRimGeo, this.normalRimMat));
    this.group.add(this.normalShock);

    // 2. Supersonic Leading-Edge Bow & Trailing-Edge Oblique Shock Sheets (M >= 1.0)
    this.upperBow = this._createObliqueSheet(0xff9e00, 0xffd166);
    this.lowerBow = this._createObliqueSheet(0xff9e00, 0xffd166);
    this.upperTail = this._createObliqueSheet(0x00e5ff, 0x90f7ff);
    this.lowerTail = this._createObliqueSheet(0x00e5ff, 0x90f7ff);

    this.group.add(this.upperBow, this.lowerBow, this.upperTail, this.lowerTail);
    scene.add(this.group);
  }

  _createObliqueSheet(hexColor, rimColor) {
    const length = 8.5;
    const geo = new THREE.PlaneGeometry(this.span, length, 1, 20);
    geo.translate(0, length / 2, 0);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uColor: { value: new THREE.Color(hexColor) }
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uColor;
        varying vec2 vUv;
        void main() {
          float distFade = pow(1.0 - vUv.y, 1.25);
          float spanFade = smoothstep(0.0, 0.05, vUv.x) * smoothstep(1.0, 0.95, vUv.x);
          float pulse = 0.88 + 0.12 * sin(vUv.y * 28.0 - uTime * 22.0);
          float alpha = distFade * spanFade * pulse * uOpacity;
          gl_FragColor = vec4(uColor + vec3(0.35) * distFade, clamp(alpha, 0.0, 0.92));
        }
      `
    });

    const mesh = new THREE.Mesh(geo, mat);

    const rimGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-this.span / 2, 0, 0),
      new THREE.Vector3(this.span / 2, 0, 0),
      new THREE.Vector3(-this.span / 2, 0, 0),
      new THREE.Vector3(-this.span / 2, length * 0.85, 0),
      new THREE.Vector3(this.span / 2, 0, 0),
      new THREE.Vector3(this.span / 2, length * 0.85, 0)
    ]);
    const rimMat = new THREE.LineBasicMaterial({
      color: rimColor,
      transparent: true,
      opacity: 0.85
    });
    mesh.add(new THREE.LineSegments(rimGeo, rimMat));

    return mesh;
  }

  update(mach, aoaDeg, dt = 0.016) {
    this.time += dt;
    const aoaRad = THREE.MathUtils.degToRad(aoaDeg);
    this.group.rotation.x = -aoaRad;

    // --- REGIME A: TRANSONIC NORMAL SHOCK (0.80 <= M < 1.05) ---
    if (mach >= 0.80 && mach < 1.05) {
      const t = THREE.MathUtils.clamp((mach - 0.80) / 0.20, 0, 1);
      const chordY = THREE.MathUtils.lerp(0.9, 2.7, t);
      const intensity = Math.max(0.45, Math.sin(t * Math.PI * 0.85));

      this.normalShock.visible = true;
      this.normalShock.position.set(0, chordY, 1.25);
      this.normalMat.uniforms.uTime.value = this.time;
      this.normalMat.uniforms.uIntensity.value = intensity;
      this.normalRimMat.opacity = intensity;
    } else {
      this.normalShock.visible = false;
    }

    // --- REGIME B: SUPERSONIC OBLIQUE / MACH CONE SHOCKS (M >= 1.0) ---
    if (mach >= 1.0) {
      const mu = Math.asin(1.0 / mach);
      const opacity = THREE.MathUtils.clamp(0.55 + (mach - 1.0) * 0.4, 0.55, 0.90);

      const upperAngle = Math.max(0.18, mu - aoaRad * 0.45);
      const lowerAngle = Math.max(0.18, mu + aoaRad * 0.55);

      this._positionShock(this.upperBow, 0.45, 0.06, upperAngle, opacity);
      this._positionShock(this.lowerBow, 0.45, -0.06, -lowerAngle, opacity);
      this._positionShock(this.upperTail, 2.65, 0.0, mu, opacity * 0.75);
      this._positionShock(this.lowerTail, 2.65, 0.0, -mu, opacity * 0.75);
    } else {
      this.upperBow.visible = false;
      this.lowerBow.visible = false;
      this.upperTail.visible = false;
      this.lowerTail.visible = false;
    }
  }

  _positionShock(mesh, y, z, rotX, opacity) {
    mesh.visible = true;
    mesh.position.set(0, y, z);
    mesh.rotation.set(rotX, 0, 0);
    mesh.material.uniforms.uTime.value = this.time;
    mesh.material.uniforms.uOpacity.value = opacity;
  }
}