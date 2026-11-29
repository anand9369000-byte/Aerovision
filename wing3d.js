import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const container = document.getElementById("wing-3d-container");

if (!container) {
    console.error("3D viewer not found!");
} else {

    // Scene, Camera & Renderer
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x071426);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    camera.position.set(10, 9, 13);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || 600, container.clientHeight || 420);
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.enableZoom = true;

    // Lighting
    scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const directionalLight = new THREE.DirectionalLight(0xffffff, 2);
    directionalLight.position.set(5, 10, 8);
    scene.add(directionalLight);

    // ======================================
    // STATE VARIABLES
    // ======================================
    let airflowSpeed = 2.0;
    let airflowRunning = true;
    let angleOfAttack = 4.0;
    let flapDeflection = 0.0;
    let isStalled = false;
    let currentNacaCode = "0012";
    let fluidViscosity = 0.0000181; // Pa·s (Sea Level air)
    let speedOfSound = 343;         // m/s

    // ======================================
    // 3D MORPHABLE NACA 4-DIGIT WING + FLAPS
    // ======================================
    const spanStations = 30;
    const chordSegments = 40;
    const pointsPerSection = chordSegments * 2;
    const indices = [];

    for (let i = 0; i < spanStations; i++) {
        for (let j = 0; j < pointsPerSection; j++) {
            const nextJ = (j + 1) % pointsPerSection;
            const a = i * pointsPerSection + j;
            const b = i * pointsPerSection + nextJ;
            const c = (i + 1) * pointsPerSection + j;
            const d = (i + 1) * pointsPerSection + nextJ;

            indices.push(a, c, b);
            indices.push(b, c, d);
        }
    }

    const wingGeometry = new THREE.BufferGeometry();
    const totalVertices = (spanStations + 1) * pointsPerSection;
    const wingPositions = new Float32Array(totalVertices * 3);
    const wingColors = new Float32Array(totalVertices * 3);

    wingGeometry.setAttribute("position", new THREE.BufferAttribute(wingPositions, 3));
    wingGeometry.setAttribute("color", new THREE.BufferAttribute(wingColors, 3));
    wingGeometry.setIndex(indices);

    const wingMaterial = new THREE.MeshStandardMaterial({
        vertexColors: true,
        metalness: 0.45,
        roughness: 0.35,
        side: THREE.DoubleSide
    });

    const wing = new THREE.Mesh(wingGeometry, wingMaterial);
    scene.add(wing);

    function parseNaca4(code) {
        const clean = /^\d{4}$/.test(code) ? code : "0012";
        const m = parseInt(clean[0], 10) / 100;       // Max camber
        const p = parseInt(clean[1], 10) / 10;        // Max camber position
        const t = parseInt(clean.slice(2), 10) / 100; // Thickness ratio
        return { code: clean, m, p: p > 0 ? p : 0.4, t: t > 0 ? t : 0.12 };
    }

    function rebuildWingGeometry(nacaCode, flapDeg) {
        const { m, p, t } = parseNaca4(nacaCode);
        const flapRad = (flapDeg * Math.PI) / 180;
        const pos = wing.geometry.attributes.position.array;
        let ptr = 0;

        for (let i = 0; i <= spanStations; i++) {
            const spanPosition = i / spanStations;
            const span = -7 + spanPosition * 14;
            const chord = 3.2 * (1 - 0.45 * spanPosition);
            const sweep = spanPosition * 1.3;

            for (let j = 0; j < pointsPerSection; j++) {
                const isUpper = j < chordSegments;
                const x = isUpper
                    ? j / (chordSegments - 1)
                    : 1 - (j - chordSegments) / (chordSegments - 1);

                // Thickness distribution
                const yt = 5 * t * chord * (
                    0.2969 * Math.sqrt(x)
                    - 0.1260 * x
                    - 0.3516 * x * x
                    + 0.2843 * x * x * x
                    - 0.1015 * x * x * x * x
                );

                // NACA 4-digit Mean Camber Line (yc) & slope (dyc/dx)
                let yc = 0;
                let dyc = 0;
                if (m > 0) {
                    if (x < p) {
                        yc = (m / (p * p)) * (2 * p * x - x * x) * chord;
                        dyc = ((2 * m) / (p * p)) * (p - x);
                    } else {
                        yc = (m / Math.pow(1 - p, 2)) * ((1 - 2 * p) + 2 * p * x - x * x) * chord;
                        dyc = ((2 * m) / Math.pow(1 - p, 2)) * (p - x);
                    }
                }

                // Trailing-edge flap deflection on rear 25% of inner/mid span
                let flapOffsetZ = 0;
                if (x > 0.75 && spanPosition < 0.75 && flapDeg > 0) {
                    const hingeDist = (x - 0.75) * chord;
                    flapOffsetZ = -Math.sin(flapRad) * hingeDist;
                }

                const theta = Math.atan(dyc);
                const sign = isUpper ? 1 : -1;

                const xCoord = x * chord - sign * yt * Math.sin(theta);
                const zCoord = yc + sign * yt * Math.cos(theta) + flapOffsetZ;

                pos[ptr++] = span;
                pos[ptr++] = sweep + xCoord;
                pos[ptr++] = zCoord;
            }
        }

        wing.geometry.attributes.position.needsUpdate = true;
        wing.geometry.computeVertexNormals();
    }

    // ======================================
    // 3D LIFT & DRAG FORCE VECTORS + CP SHIFT
    // ======================================
    const vectorOrigin = new THREE.Vector3(0, 1.35, 0);

    const liftArrow = new THREE.ArrowHelper(
        new THREE.Vector3(0, 0, 1),
        vectorOrigin,
        1.5,
        0x00e5ff,
        0.55,
        0.35
    );
    scene.add(liftArrow);

    const dragArrow = new THREE.ArrowHelper(
        new THREE.Vector3(0, 1, 0),
        vectorOrigin,
        0.8,
        0xff6b4a,
        0.45,
        0.28
    );
    scene.add(dragArrow);

    function updateForceVectors(liftForce, dragForce, alphaDeg) {
        // Center of Pressure shifts forward with AoA, then backward during stall
        const cpShiftY = isStalled
            ? 1.75
            : 1.45 - Math.min(0.45, Math.max(-0.15, alphaDeg * 0.025));

        liftArrow.position.set(0, cpShiftY, 0);
        dragArrow.position.set(0, cpShiftY, 0);

        const liftLength = Math.min(5.5, Math.max(0.25, liftForce * 0.08));
        const dragLength = Math.min(5.5, Math.max(0.25, dragForce * 0.35));

        liftArrow.setDirection(new THREE.Vector3(0, 0, liftForce >= 0 ? 1 : -1));
        liftArrow.setLength(
            liftLength,
            Math.min(0.65, liftLength * 0.35),
            Math.min(0.4, liftLength * 0.22)
        );

        dragArrow.setLength(
            dragLength,
            Math.min(0.65, dragLength * 0.35),
            Math.min(0.4, dragLength * 0.22)
        );
    }

    // ======================================
    // DYNAMIC STREAMLINES (UPWASH & DOWNWASH)
    // ======================================
    const flowLines = [];
    const streamlineCount = 12;
    const streamlinePts = 41;

    for (let i = 0; i < streamlineCount; i++) {
        const spanX = -6.5 + (i / (streamlineCount - 1)) * 13;

        for (const direction of [1, -1]) {
            const points = [];
            for (let j = 0; j < streamlinePts; j++) {
                points.push(new THREE.Vector3(spanX, -2 + (j / 40) * 8, direction * 0.7));
            }
            const geometry = new THREE.BufferGeometry().setFromPoints(points);
            const material = new THREE.LineBasicMaterial({
                color: direction === 1 ? 0x00d9ff : 0x168bd2,
                transparent: true,
                opacity: 0.45
            });
            const line = new THREE.Line(geometry, material);
            line.userData = { spanX, direction };
            scene.add(line);
            flowLines.push(line);
        }
    }

    function updateStreamlines(alphaDeg) {
        const alphaRad = (alphaDeg * Math.PI) / 180;
        const downwashFactor = isStalled ? 0.15 : Math.sin(alphaRad) * 1.4;

        flowLines.forEach(line => {
            const { spanX, direction } = line.userData;
            const pos = line.geometry.attributes.position.array;

            for (let j = 0; j < streamlinePts; j++) {
                const y = -2 + (j / 40) * 8;
                const wingCurve = 0.22 * Math.exp(-Math.pow((y - 1.5) / 1.4, 2));
                // Upwash ahead of leading edge, downwash behind trailing edge
                const downwash = y > 1.5 ? -downwashFactor * ((y - 1.5) / 4.5) : 0.12 * downwashFactor * Math.exp(-Math.pow(y - 0.5, 2));

                pos[j * 3] = spanX;
                pos[j * 3 + 1] = y;
                pos[j * 3 + 2] = direction * (0.68 + wingCurve) + downwash;
            }
            line.geometry.attributes.position.needsUpdate = true;
        });
    }

    // ======================================
    // WIND TUNNEL PARTICLES & WINGTIP VORTICES
    // ======================================
    const particleCount = 220;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleSpeeds = [];

    for (let i = 0; i < particleCount; i++) {
        particlePositions[i * 3] = -7.5 + Math.random() * 15;
        particlePositions[i * 3 + 1] = -2 + Math.random() * 8;
        const direction = i % 2 === 0 ? 1 : -1;
        particlePositions[i * 3 + 2] = direction * (0.65 + Math.random() * 0.15);
        particleSpeeds.push(1.5 + Math.random() * 1.5);
    }

    const particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute("position", new THREE.BufferAttribute(particlePositions, 3));

    const particleMaterial = new THREE.PointsMaterial({
        color: 0x00e5ff,
        size: 0.12,
        transparent: true,
        opacity: 0.95
    });

    const airflowParticles = new THREE.Points(particleGeometry, particleMaterial);
    scene.add(airflowParticles);

    // Spiraling Wingtip Vortex Trails (x = -7 and x = +7)
    const vortexCount = 120;
    const vortexPositions = new Float32Array(vortexCount * 3);
    const vortexMeta = [];

    for (let i = 0; i < vortexCount; i++) {
        const tipSign = i % 2 === 0 ? 1 : -1;
        const y = 1.3 + Math.random() * 5.0;
        const phase = Math.random() * Math.PI * 2;
        vortexMeta.push({ tipSign, phase });

        vortexPositions[i * 3] = tipSign * 7.0;
        vortexPositions[i * 3 + 1] = y;
        vortexPositions[i * 3 + 2] = 0;
    }

    const vortexGeometry = new THREE.BufferGeometry();
    vortexGeometry.setAttribute("position", new THREE.BufferAttribute(vortexPositions, 3));

    const vortexMaterial = new THREE.PointsMaterial({
        color: 0x7ceeff,
        size: 0.11,
        transparent: true,
        opacity: 0.85
    });

    const wingtipVortices = new THREE.Points(vortexGeometry, vortexMaterial);
    scene.add(wingtipVortices);

    // ======================================
    // AERODYNAMIC COEFFICIENTS & POLAR LOGIC
    // ======================================
    function computeAeroAtAngle(alphaDeg, nacaCode, flapDeg) {
        const { m } = parseNaca4(nacaCode);
        const zeroLiftAoA = -m * 105; // Camber shifts zero-lift angle negative
        const flapBonusCL = (flapDeg / 30) * 0.55;
        const effectiveAlpha = alphaDeg - zeroLiftAoA;
        const criticalAoA = 16.0 - (flapDeg / 30) * 2.5;
        const alphaRad = (effectiveAlpha * Math.PI) / 180;

        let cl, cd, stalled;

        if (effectiveAlpha <= criticalAoA && effectiveAlpha >= -14) {
            stalled = false;
            cl = 2 * Math.PI * alphaRad + flapBonusCL;
            cd = 0.012 + 0.045 * cl * cl + (flapDeg / 30) * 0.025;
        } else {
            stalled = true;
            const excess = effectiveAlpha > criticalAoA
                ? effectiveAlpha - criticalAoA
                : -14 - effectiveAlpha;
            const peakCL = 2 * Math.PI * ((criticalAoA * Math.PI) / 180) + flapBonusCL;
            cl = Math.sign(effectiveAlpha) * Math.max(0.25, peakCL - excess * 0.14);
            cd = 0.18 + excess * 0.065;
        }

        return { cl: Math.max(0, cl), cd, stalled, peakCL: 2 * Math.PI * ((criticalAoA * Math.PI) / 180) + flapBonusCL };
    }

    function updateCoefficientsFromState() {
        const res = computeAeroAtAngle(angleOfAttack, currentNacaCode, flapDeflection);
        isStalled = res.stalled;

        const clInput = document.getElementById("lift-coefficient");
        const cdInput = document.getElementById("drag-coefficient");
        if (clInput) clInput.value = res.cl.toFixed(3);
        if (cdInput) cdInput.value = res.cd.toFixed(3);

        const stallBadge = document.getElementById("stall-badge");
        if (stallBadge) {
            stallBadge.textContent = isStalled ? "⚠️ STALL / FLOW SEPARATION" : "LAMINAR FLOW";
            stallBadge.style.color = isStalled ? "#ff4d4d" : "#00e5ff";
        }
    }

    function updateWingHeatmap(alphaDeg, speed) {
        const colors = wing.geometry.attributes.color.array;
        const dynamicFactor = Math.min(1, (speed / 8) * (Math.abs(alphaDeg) / 14 + 0.25));
        const color = new THREE.Color();

        for (let i = 0; i <= spanStations; i++) {
            for (let j = 0; j < pointsPerSection; j++) {
                const idx = (i * pointsPerSection + j) * 3;
                const isUpper = j < chordSegments;
                const chordPos = isUpper
                    ? j / (chordSegments - 1)
                    : (j - chordSegments) / (chordSegments - 1);

                const chordPeak = Math.exp(-Math.pow((chordPos - 0.25) / 0.35, 2));

                if (isStalled && isUpper && chordPos > 0.3) {
                    color.setRGB(0.95, 0.28, 0.18);
                } else if (isUpper && alphaDeg >= -2) {
                    color.setRGB(
                        0.08 * (1 - dynamicFactor * chordPeak),
                        0.55 + 0.45 * dynamicFactor * chordPeak,
                        0.85 + 0.15 * dynamicFactor * chordPeak
                    );
                } else {
                    color.setRGB(
                        0.12 + 0.82 * dynamicFactor * chordPeak,
                        0.52 - 0.15 * dynamicFactor * chordPeak,
                        0.82 - 0.65 * dynamicFactor * chordPeak
                    );
                }

                colors[idx] = color.r;
                colors[idx + 1] = color.g;
                colors[idx + 2] = color.b;
            }
        }
        wing.geometry.attributes.color.needsUpdate = true;
    }

    // ======================================
    // CONTROLS & EVENT LISTENERS
    // ======================================
    const speedSlider = document.getElementById("wind-speed");
    const speedDisplay = document.getElementById("wind-speed-value");
    const aoaSlider = document.getElementById("aoa-slider");
    const aoaDisplay = document.getElementById("aoa-value");
    const flapSlider = document.getElementById("flap-slider");
    const flapDisplay = document.getElementById("flap-value");
    const airflowButton = document.getElementById("airflow-toggle");

    if (speedSlider) {
        speedSlider.addEventListener("input", () => {
            airflowSpeed = Number(speedSlider.value);
            if (speedDisplay) speedDisplay.textContent = airflowSpeed.toFixed(1) + " m/s";
            updateWingHeatmap(angleOfAttack, airflowSpeed);
            calculateAerodynamics();
        });
    }

    if (aoaSlider) {
        aoaSlider.addEventListener("input", () => {
            angleOfAttack = Number(aoaSlider.value);
            if (aoaDisplay) aoaDisplay.textContent = angleOfAttack.toFixed(1) + "°";
            wing.rotation.x = -(angleOfAttack * Math.PI) / 180;

            updateCoefficientsFromState();
            updateWingHeatmap(angleOfAttack, airflowSpeed);
            updateStreamlines(angleOfAttack);
            calculateAerodynamics();
        });
    }

    if (flapSlider) {
        flapSlider.addEventListener("input", () => {
            flapDeflection = Number(flapSlider.value);
            if (flapDisplay) flapDisplay.textContent = flapDeflection + "°";
            rebuildWingGeometry(currentNacaCode, flapDeflection);
            updateCoefficientsFromState();
            updateWingHeatmap(angleOfAttack, airflowSpeed);
            calculateAerodynamics();
        });
    }

    if (airflowButton) {
        airflowButton.addEventListener("click", () => {
            airflowRunning = !airflowRunning;
            airflowButton.textContent = airflowRunning ? "Stop Airflow" : "Start Airflow";
        });
    }

    // NACA 4-Digit Morphing Handler
    function applyNacaMorph(code) {
        const parsed = parseNaca4(code);
        currentNacaCode = parsed.code;
        const nacaInput = document.getElementById("naca-input");
        const dashNaca = document.getElementById("dash-card-naca");
        if (nacaInput) nacaInput.value = currentNacaCode;
        if (dashNaca) dashNaca.textContent = "NACA " + currentNacaCode;

        rebuildWingGeometry(currentNacaCode, flapDeflection);
        updateCoefficientsFromState();
        updateWingHeatmap(angleOfAttack, airflowSpeed);
        calculateAerodynamics();
    }

    const morphBtn = document.getElementById("morph-naca-btn");
    const nacaInputEl = document.getElementById("naca-input");
    if (morphBtn && nacaInputEl) {
        morphBtn.addEventListener("click", () => applyNacaMorph(nacaInputEl.value));
    }

    const applyProfileBtn = document.getElementById("apply-profile-btn");
    const profileSelect = document.getElementById("wing-profile-select");
    if (applyProfileBtn && profileSelect) {
        applyProfileBtn.addEventListener("click", () => applyNacaMorph(profileSelect.value));
    }

    // Camera Presets & Fullscreen
    const cameraPresets = {
        iso:   { pos: [10, 9, 13], target: [0, 1.5, 0] },
        side:  { pos: [14, 1.5, 0.5], target: [0, 1.5, 0] },
        top:   { pos: [0, 1.5, 16], target: [0, 1.5, 0] },
        front: { pos: [0, -11, 2.5], target: [0, 1.5, 0] }
    };

    document.querySelectorAll(".cam-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll(".cam-btn").forEach(b => b.classList.remove("active-preset"));
            btn.classList.add("active-preset");
            const preset = cameraPresets[btn.dataset.cam];
            if (preset) {
                camera.position.set(...preset.pos);
                controls.target.set(...preset.target);
                controls.update();
            }
        });
    });

    const fullscreenBtn = document.getElementById("fullscreen-btn");
    if (fullscreenBtn) {
        fullscreenBtn.addEventListener("click", () => {
            if (!document.fullscreenElement) {
                container.requestFullscreen().catch(() => {});
            } else {
                document.exitFullscreen();
            }
        });
    }

    // Environment Presets
    document.querySelectorAll(".env-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            document.querySelectorAll(".env-btn").forEach(b => b.classList.remove("active-preset"));
            btn.classList.add("active-preset");

            const densityInput = document.getElementById("air-density");
            if (densityInput) densityInput.value = btn.dataset.density;
            fluidViscosity = Number(btn.dataset.viscosity) || 0.0000181;
            speedOfSound = Number(btn.dataset.sos) || 343;
            calculateAerodynamics();
        });
    });

    // Keyboard Shortcuts
    window.addEventListener("keydown", (e) => {
        if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)) return;

        if (e.key === "ArrowUp" && aoaSlider) {
            e.preventDefault();
            aoaSlider.value = Math.min(25, Number(aoaSlider.value) + 0.5);
            aoaSlider.dispatchEvent(new Event("input"));
        } else if (e.key === "ArrowDown" && aoaSlider) {
            e.preventDefault();
            aoaSlider.value = Math.max(-5, Number(aoaSlider.value) - 0.5);
            aoaSlider.dispatchEvent(new Event("input"));
        } else if (e.key === "ArrowRight" && speedSlider) {
            e.preventDefault();
            speedSlider.value = Math.min(15, Number(speedSlider.value) + 0.5);
            speedSlider.dispatchEvent(new Event("input"));
        } else if (e.key === "ArrowLeft" && speedSlider) {
            e.preventDefault();
            speedSlider.value = Math.max(0.5, Number(speedSlider.value) - 0.5);
            speedSlider.dispatchEvent(new Event("input"));
        } else if (e.code === "Space" && airflowButton) {
            e.preventDefault();
            airflowButton.click();
        }
    });

    // Grid & Resize Observer
    const grid = new THREE.GridHelper(20, 20, 0x168bd2, 0x183650);
    grid.position.set(0, 2, -0.5);
    grid.rotation.x = Math.PI / 2;
    scene.add(grid);

    function resizeViewer() {
        const width = container.clientWidth;
        const height = container.clientHeight;
        if (width === 0 || height === 0) return;
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height);
    }
    new ResizeObserver(resizeViewer).observe(container);

    // ======================================
    // ANIMATION LOOP
    // ======================================
    const airflowClock = new THREE.Clock();

    function animate() {
        requestAnimationFrame(animate);

        const delta = airflowClock.getDelta();
        const elapsed = airflowClock.getElapsedTime();

        if (airflowRunning) {
            // 1. Main Wind Tunnel Stream Particles
            const positions = airflowParticles.geometry.attributes.position.array;
            for (let i = 0; i < particleCount; i++) {
                const px = i * 3;
                const py = i * 3 + 1;
                const pz = i * 3 + 2;

                positions[py] += particleSpeeds[i] * airflowSpeed * 0.5 * delta;

                if (isStalled && positions[py] > 1.5 && positions[pz] > 0) {
                    positions[pz] += Math.sin(elapsed * 12 + i) * 2.2 * delta;
                    positions[px] += Math.cos(elapsed * 10 + i) * 0.8 * delta;
                    particleMaterial.color.setHex(0xff6b4a);
                } else {
                    particleMaterial.color.setHex(0x00e5ff);
                }

                if (positions[py] > 6) {
                    positions[py] = -2;
                    const direction = i % 2 === 0 ? 1 : -1;
                    positions[pz] = direction * (0.65 + Math.random() * 0.15);
                }
            }
            airflowParticles.geometry.attributes.position.needsUpdate = true;

            // 2. Spiraling Wingtip Vortices (intensity scales with AoA)
            const vPos = wingtipVortices.geometry.attributes.position.array;
            const vortexRadius = Math.min(0.65, Math.max(0.05, Math.abs(angleOfAttack) * 0.03));
            const swirlSpeed = 4.0 + airflowSpeed * 1.2;

            for (let i = 0; i < vortexCount; i++) {
                const { tipSign, phase } = vortexMeta[i];
                vPos[i * 3 + 1] += airflowSpeed * 0.65 * delta;

                if (vPos[i * 3 + 1] > 6.5) {
                    vPos[i * 3 + 1] = 1.3;
                }

                const distBehind = vPos[i * 3 + 1] - 1.3;
                const angle = elapsed * swirlSpeed + phase + distBehind * 2.5;
                const radius = vortexRadius * (1 + distBehind * 0.12);

                // Right wingtip swirls counter-clockwise, left wingtip clockwise
                vPos[i * 3] = tipSign * 7.0 + Math.cos(angle * tipSign) * radius;
                vPos[i * 3 + 2] = Math.sin(angle * tipSign) * radius;
            }
            wingtipVortices.geometry.attributes.position.needsUpdate = true;
        }

        controls.update();
        renderer.render(scene, camera);
    }

    animate();

    // ======================================
    // CHARTS & LIVE PHYSICS CALCULATIONS
    // ======================================
    const velocityLabels = [];
    for (let v = 1; v <= 15; v += 1) velocityLabels.push(v);

    const aoaLabels = [];
    for (let a = -5; a <= 25; a += 1) aoaLabels.push(a + "°");

    const chartCommonOptions = {
        responsive: true,
        maintainAspectRatio: true,
        scales: {
            x: { ticks: { color: "#d8eaff" }, grid: { color: "#1d314d" } },
            y: { ticks: { color: "#d8eaff" }, grid: { color: "#1d314d" } }
        },
        plugins: { legend: { labels: { color: "#d8eaff" } } }
    };

    const liftChart = new Chart(document.getElementById("lift-chart"), {
        type: "line",
        data: {
            labels: velocityLabels,
            datasets: [{ label: "Lift Force (N)", data: [], borderColor: "#00d9ff", backgroundColor: "rgba(0, 217, 255, 0.15)", fill: true, tension: 0.3 }]
        },
        options: chartCommonOptions
    });

    const dragChart = new Chart(document.getElementById("drag-chart"), {
        type: "line",
        data: {
            labels: velocityLabels,
            datasets: [{ label: "Drag Force (N)", data: [], borderColor: "#ff6b4a", backgroundColor: "rgba(255, 107, 74, 0.15)", fill: true, tension: 0.3 }]
        },
        options: chartCommonOptions
    });

    const aoaPolarChart = new Chart(document.getElementById("aoa-polar-chart"), {
        type: "line",
        data: {
            labels: aoaLabels,
            datasets: [
                { label: "CL Curve (with Stall)", data: [], borderColor: "#00e5ff", tension: 0.25, pointRadius: 1 },
                { label: "Current Operating Point", data: [], borderColor: "#ff4d4d", backgroundColor: "#ff4d4d", pointRadius: 7, showLine: false }
            ]
        },
        options: chartCommonOptions
    });

    const dragPolarChart = new Chart(document.getElementById("drag-polar-chart"), {
        type: "scatter",
        data: {
            datasets: [
                { label: "Drag Polar (CD vs CL)", data: [], borderColor: "#36d9e8", backgroundColor: "rgba(54,217,232,0.4)", showLine: true, tension: 0.3, pointRadius: 2 },
                { label: "Current State", data: [], backgroundColor: "#ff4d4d", pointRadius: 7 }
            ]
        },
        options: chartCommonOptions
    });

    function calculateAerodynamics() {
        const density = Number(document.getElementById("air-density").value);
        const area = Number(document.getElementById("wing-area").value);
        const weight = Number(document.getElementById("aircraft-weight")?.value || 25);
        const CL = Number(document.getElementById("lift-coefficient").value);
        const CD = Number(document.getElementById("drag-coefficient").value);
        const velocity = airflowSpeed;

        if (!Number.isFinite(density) || density <= 0 || !Number.isFinite(area) || area <= 0 || !Number.isFinite(CL) || CL < 0 || !Number.isFinite(CD) || CD <= 0) {
            return;
        }

        const lift = 0.5 * density * velocity ** 2 * area * CL;
        const drag = 0.5 * density * velocity ** 2 * area * CD;
        const ratio = lift / drag;

        // Reynolds Number (using mean aerodynamic chord ~2.4m) & Mach Number
        const meanChord = 2.4;
        const reynolds = (density * velocity * meanChord) / fluidViscosity;
        const mach = velocity / speedOfSound;

        // Stall Speed V_stall = sqrt(2W / (rho * A * CL_max))
        const { peakCL } = computeAeroAtAngle(angleOfAttack, currentNacaCode, flapDeflection);
        const vStall = Math.sqrt((2 * weight) / (density * area * Math.max(0.5, peakCL)));

        // Update 3D Force Vectors & CP Shift
        updateForceVectors(lift, drag, angleOfAttack);

        // Update Flight Envelope Status
        const statusEl = document.getElementById("flight-status-text");
        if (statusEl) {
            if (isStalled) {
                statusEl.textContent = "⚠️ AERODYNAMIC STALL (Recover Pitch)";
                statusEl.style.color = "#ff4d4d";
            } else if (Math.abs(lift - weight) <= weight * 0.08) {
                statusEl.textContent = "✈️ STEADY LEVEL FLIGHT (Lift ≈ Weight)";
                statusEl.style.color = "#00ff9d";
            } else if (lift > weight) {
                statusEl.textContent = "↗ CLIMBING (Lift > Weight)";
                statusEl.style.color = "#00e5ff";
            } else {
                statusEl.textContent = "↘ DESCENDING (Lift < Weight)";
                statusEl.style.color = "#ffb84d";
            }
        }

        document.getElementById("stall-speed-result").textContent = vStall.toFixed(2) + " m/s";
        document.getElementById("reynolds-result").textContent = reynolds.toExponential(2);
        document.getElementById("mach-result").textContent = mach.toFixed(3);

        // Update Velocity Charts
        liftChart.data.datasets[0].data = velocityLabels.map(v => 0.5 * density * v * v * area * CL);
        dragChart.data.datasets[0].data = velocityLabels.map(v => 0.5 * density * v * v * area * CD);
        liftChart.update();
        dragChart.update();

        // Update CL vs AoA & Drag Polar Charts
        const clCurve = [];
        const activeDot = [];
        const polarPts = [];

        for (let a = -5; a <= 25; a += 1) {
            const pt = computeAeroAtAngle(a, currentNacaCode, flapDeflection);
            clCurve.push(Number(pt.cl.toFixed(3)));
            activeDot.push(Math.abs(a - angleOfAttack) < 0.5 ? Number(CL.toFixed(3)) : null);
            polarPts.push({ x: Number(pt.cd.toFixed(4)), y: Number(pt.cl.toFixed(3)) });
        }

        aoaPolarChart.data.datasets[0].data = clCurve;
        aoaPolarChart.data.datasets[1].data = activeDot;
        aoaPolarChart.update();

        dragPolarChart.data.datasets[0].data = polarPts;
        dragPolarChart.data.datasets[1].data = [{ x: Number(CD.toFixed(4)), y: Number(CL.toFixed(3)) }];
        dragPolarChart.update();

        // Display Primary Readouts
        document.getElementById("lift-result").textContent = lift.toFixed(2) + " N";
        document.getElementById("drag-result").textContent = drag.toFixed(2) + " N";
        document.getElementById("ld-result").textContent = ratio.toFixed(2);
    }

    // CSV Telemetry Export
    const exportCsvBtn = document.getElementById("export-csv-btn");
    if (exportCsvBtn) {
        exportCsvBtn.addEventListener("click", () => {
            const density = document.getElementById("air-density").value;
            const area = document.getElementById("wing-area").value;
            const CL = document.getElementById("lift-coefficient").value;
            const CD = document.getElementById("drag-coefficient").value;

            let csv = "AEROVISION Telemetry Report\n";
            csv += `Airfoil,NACA ${currentNacaCode}\n`;
            csv += `Angle of Attack (deg),${angleOfAttack}\n`;
            csv += `Flap Deflection (deg),${flapDeflection}\n`;
            csv += `Fluid Density (kg/m3),${density}\n`;
            csv += `Wing Area (m2),${area}\n`;
            csv += `CL,${CL}\nCD,${CD}\n\n`;
            csv += "Velocity (m/s),Lift (N),Drag (N),L/D Ratio\n";

            velocityLabels.forEach(v => {
                const l = 0.5 * density * v * v * area * CL;
                const d = 0.5 * density * v * v * area * CD;
                csv += `${v},${l.toFixed(3)},${d.toFixed(3)},${(l / d).toFixed(2)}\n`;
            });

            const blob = new Blob([csv], { type: "text/csv" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `AEROVISION_NACA${currentNacaCode}_AoA${angleOfAttack}.csv`;
            a.click();
            URL.revokeObjectURL(url);
        });
    }

    // Wire inputs
    const calculateButton = document.getElementById("calculate-aero");
    if (calculateButton) calculateButton.addEventListener("click", calculateAerodynamics);

    ["air-density", "wing-area", "aircraft-weight", "lift-coefficient", "drag-coefficient"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("input", calculateAerodynamics);
    });

    // Initial boot
    rebuildWingGeometry(currentNacaCode, flapDeflection);
    wing.rotation.x = -(angleOfAttack * Math.PI) / 180;
    updateCoefficientsFromState();
    updateWingHeatmap(angleOfAttack, airflowSpeed);
    updateStreamlines(angleOfAttack);
    calculateAerodynamics();
}