import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { ShockWaveSystem } from "./shockwaves.js";

const container = document.getElementById("wing-3d-container");

if (!container) {
    console.error("3D viewer not found!");
} else {

    // Scene, Camera & Renderer
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x071426);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    camera.position.set(10, 9, 13);

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || 600, container.clientHeight || 420);
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.enableZoom = true;

    // Cinematic Camera Transition Targets
    const targetCamPos = new THREE.Vector3(10, 9, 13);
    const targetCamLookAt = new THREE.Vector3(0, 1.5, 0);
    let camTransitionActive = false;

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
    let sweepDeg = 10.0;
    let aileronDeg = 0.0;
    let wingletsEnabled = false;
    let ghostEnabled = false;
    let isStalled = false;
    let currentNacaCode = "0012";
    let fluidViscosity = 0.0000181;
    let speedOfSound = 343;

    // Ground Effect, Aeroelastic Flex, 3D Vectors, Optics, Bernoulli Race & Challenge
    let groundEffectEnabled = false;
    let groundHeightRatio = 1.0;
    let aeroelasticEnabled = true;
    let pressureVectorsEnabled = false;
    let schlierenMode = false;
    let supersonicChartMode = false;
    let bernoulliRaceEnabled = true;
    let challengeActive = false;
    let currentLiftN = 0;
    let currentDragN = 0;
    let currentTransChord = 0.42;

    // Flight Recorder & Replay State
    let isRecording = false;
    let isReplaying = false;
    let recordedFrames = [];
    let replayIndex = 0;

    const wingAssembly = new THREE.Group();
    scene.add(wingAssembly);

    // ======================================
    // GLASS WIND TUNNEL TEST-SECTION ENCLOSURE
    // ======================================
    const tunnelBoxGeo = new THREE.BoxGeometry(16.5, 9.5, 5.2);
    const tunnelBoxEdges = new THREE.EdgesGeometry(tunnelBoxGeo);
    const tunnelBoxFrame = new THREE.LineSegments(
        tunnelBoxEdges,
        new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.45 })
    );
    const tunnelGlass = new THREE.Mesh(
        tunnelBoxGeo,
        new THREE.MeshBasicMaterial({ color: 0x168bd2, transparent: true, opacity: 0.05, side: THREE.BackSide, depthWrite: false })
    );
    const tunnelChamber = new THREE.Group();
    tunnelChamber.add(tunnelBoxFrame, tunnelGlass);
    tunnelChamber.position.set(0, 2.2, 0.2);
    tunnelChamber.visible = false;
    scene.add(tunnelChamber);

    // ======================================
    // 3D GROUND EFFECT RUNWAY PLANE
    // ======================================
    const runwayGroup = new THREE.Group();
    const runwayMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(24, 24),
        new THREE.MeshStandardMaterial({
            color: 0x0b1d33,
            roughness: 0.85,
            metalness: 0.1,
            transparent: true,
            opacity: 0.82,
            side: THREE.DoubleSide
        })
    );
    const runwayGrid = new THREE.GridHelper(24, 24, 0x00ff9d, 0x163859);
    runwayGrid.rotation.x = Math.PI / 2;
    runwayGroup.add(runwayMesh, runwayGrid);
    runwayGroup.visible = false;
    scene.add(runwayGroup);

    function updateRunwayPosition() {
        runwayGroup.visible = groundEffectEnabled;
        const runwayZ = -0.35 - (groundHeightRatio - 0.05) * 4.0;
        runwayGroup.position.set(0, 2.0, runwayZ);
    }

    // ======================================
    // 3D MORPHABLE NACA 4-DIGIT WING + SMOOTH VERTEX INTERPOLATION
    // ======================================
    const spanStations = 36;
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
    const wingCurrentBase = new Float32Array(totalVertices * 3); // Smoothly damped current shape
    const wingTargetBase = new Float32Array(totalVertices * 3);  // Target shape from NACA/Flaps/Winglets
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
    wingAssembly.add(wing);

    // Leading-Edge Stagnation Point Indicator (V = 0, Max Static Pressure)
    const stagnationMarker = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0xff3b5c })
    );
    wingAssembly.add(stagnationMarker);

    function updateStagnationMarker() {
        const stagZ = THREE.MathUtils.clamp(-angleOfAttack * 0.014, -0.22, 0.14);
        stagnationMarker.position.set(0, -0.04, stagZ);
    }

    // Ghost Reference Wing (NACA 0012 wireframe overlay)
    const ghostGeometry = new THREE.BufferGeometry();
    const ghostPositions = new Float32Array(totalVertices * 3);
    ghostGeometry.setAttribute("position", new THREE.BufferAttribute(ghostPositions, 3));
    ghostGeometry.setIndex(indices);

    const ghostMaterial = new THREE.MeshBasicMaterial({
        color: 0xa855f7,
        wireframe: true,
        transparent: true,
        opacity: 0.32
    });
    const ghostWing = new THREE.Mesh(ghostGeometry, ghostMaterial);
    ghostWing.visible = false;
    wingAssembly.add(ghostWing);

    // Boundary-Layer Transition Line
    const blLinePts = new Float32Array((spanStations + 1) * 3);
    const blLineGeo = new THREE.BufferGeometry();
    blLineGeo.setAttribute("position", new THREE.BufferAttribute(blLinePts, 3));
    const blLine = new THREE.Line(
        blLineGeo,
        new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95 })
    );
    wingAssembly.add(blLine);

    // 3D Surface Pressure Normal Arrows
    const pressureArrowGroup = new THREE.Group();
    pressureArrowGroup.visible = false;
    wingAssembly.add(pressureArrowGroup);

    const pressureArrows = [];
    const arrowSpanIndices = [6, 12, 18, 24, 30];
    const arrowChordFracs = [0.12, 0.30, 0.55, 0.78];

    arrowSpanIndices.forEach(sIdx => {
        arrowChordFracs.forEach(cFrac => {
            const upArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 0.6, 0x00e5ff, 0.18, 0.12);
            upArrow.userData = { sIdx, cFrac, isUpper: true };
            pressureArrowGroup.add(upArrow);
            pressureArrows.push(upArrow);

            const lowArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 0.4, 0xff9e00, 0.15, 0.10);
            lowArrow.userData = { sIdx, cFrac, isUpper: false };
            pressureArrowGroup.add(lowArrow);
            pressureArrows.push(lowArrow);
        });
    });

    // ======================================
    // BERNOULLI AIR-PARCEL RACE (UPPER VS LOWER VELOCITY DEMO)
    // ======================================
    const bernoulliGroup = new THREE.Group();
    scene.add(bernoulliGroup);

    const raceSpanStations = [-4.2, -1.4, 1.4, 4.2];
    const racePairs = [];

    raceSpanStations.forEach((spanX, idx) => {
        const upperDot = new THREE.Mesh(
            new THREE.SphereGeometry(0.11, 12, 12),
            new THREE.MeshBasicMaterial({ color: 0x00f5ff })
        );
        const lowerDot = new THREE.Mesh(
            new THREE.SphereGeometry(0.11, 12, 12),
            new THREE.MeshBasicMaterial({ color: 0xffa600 })
        );
        bernoulliGroup.add(upperDot, lowerDot);
        racePairs.push({
            spanX,
            phase: idx * 0.25,
            upperDot,
            lowerDot
        });
    });

    const shockSystem = new ShockWaveSystem(scene, 3.2, 14.0);

    function parseNaca4(code) {
        const clean = /^\d{4}$/.test(code) ? code : "0012";
        const m = parseInt(clean[0], 10) / 100;
        const p = parseInt(clean[1], 10) / 10;
        const t = parseInt(clean.slice(2), 10) / 100;
        return { code: clean, m, p: p > 0 ? p : 0.4, t: t > 0 ? t : 0.12 };
    }

    function populateWingVertices(targetArray, nacaCode, flapDeg, aileronAngleDeg, sweepAngleDeg, useWinglets) {
        const { m, p, t } = parseNaca4(nacaCode);
        const flapRad = (flapDeg * Math.PI) / 180;
        const aileronRad = (aileronAngleDeg * Math.PI) / 180;
        const sweepSlope = Math.tan((sweepAngleDeg * Math.PI) / 180);
        let ptr = 0;

        for (let i = 0; i <= spanStations; i++) {
            const spanFrac = i / spanStations;
            const absNormSpan = Math.abs(spanFrac - 0.5) * 2;

            let spanX = -7 + spanFrac * 14;
            let wingletZ = 0;
            if (useWinglets && absNormSpan > 0.88) {
                const tipT = (absNormSpan - 0.88) / 0.12;
                wingletZ = Math.pow(tipT, 1.5) * 1.15;
                spanX -= Math.sign(spanFrac - 0.5) * tipT * 0.25;
            }

            const chord = 3.2 * (1 - 0.42 * absNormSpan);
            const sweepY = absNormSpan * 7.0 * sweepSlope;

            for (let j = 0; j < pointsPerSection; j++) {
                const isUpper = j < chordSegments;
                const x = isUpper
                    ? j / (chordSegments - 1)
                    : 1 - (j - chordSegments) / (chordSegments - 1);

                const yt = 5 * t * chord * (
                    0.2969 * Math.sqrt(x)
                    - 0.1260 * x
                    - 0.3516 * x * x
                    + 0.2843 * x * x * x
                    - 0.1015 * x * x * x * x
                );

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

                let controlOffsetZ = 0;
                if (x > 0.75) {
                    const hingeDist = (x - 0.75) * chord;
                    if (absNormSpan < 0.52 && flapDeg > 0) {
                        controlOffsetZ = -Math.sin(flapRad) * hingeDist;
                    } else if (absNormSpan >= 0.55 && absNormSpan <= 0.88 && aileronAngleDeg !== 0) {
                        const sideSign = spanFrac > 0.5 ? 1 : -1;
                        controlOffsetZ = -Math.sin(aileronRad * sideSign) * hingeDist;
                    }
                }

                const theta = Math.atan(dyc);
                const sign = isUpper ? 1 : -1;

                const xCoord = x * chord - sign * yt * Math.sin(theta);
                const zCoord = yc + sign * yt * Math.cos(theta) + controlOffsetZ + wingletZ;

                targetArray[ptr++] = spanX;
                targetArray[ptr++] = sweepY + xCoord;
                targetArray[ptr++] = zCoord;
            }
        }
    }

    let firstGeometryBoot = true;
    function rebuildWingGeometry(nacaCode, flapDeg) {
        populateWingVertices(
            wingTargetBase,
            nacaCode,
            flapDeg,
            aileronDeg,
            sweepDeg,
            wingletsEnabled
        );
        if (firstGeometryBoot) {
            wingCurrentBase.set(wingTargetBase);
            wingPositions.set(wingTargetBase);
            firstGeometryBoot = false;
        }

        populateWingVertices(
            ghostWing.geometry.attributes.position.array,
            "0012",
            0,
            0,
            sweepDeg,
            false
        );
        ghostWing.geometry.attributes.position.needsUpdate = true;
        ghostWing.geometry.computeVertexNormals();

        updatePressureArrows();
    }

    function updatePressureArrows() {
        if (!pressureVectorsEnabled) return;
        const { m, p, t } = parseNaca4(currentNacaCode);
        const sweepSlope = Math.tan((sweepDeg * Math.PI) / 180);
        const speedScale = Math.min(1.6, 0.35 + airflowSpeed * 0.06);

        pressureArrows.forEach(arrow => {
            const { sIdx, cFrac, isUpper } = arrow.userData;
            const spanFrac = sIdx / spanStations;
            const absNormSpan = Math.abs(spanFrac - 0.5) * 2;
            const spanX = -7 + spanFrac * 14;
            const chord = 3.2 * (1 - 0.42 * absNormSpan);
            const sweepY = absNormSpan * 7.0 * sweepSlope;

            const yt = 5 * t * chord * (0.2969 * Math.sqrt(cFrac) - 0.1260 * cFrac - 0.3516 * cFrac * cFrac + 0.2843 * cFrac * cFrac * cFrac - 0.1015 * cFrac * cFrac * cFrac * cFrac);
            const yc = m > 0 ? (cFrac < p ? (m / (p * p)) * (2 * p * cFrac - cFrac * cFrac) * chord : (m / Math.pow(1 - p, 2)) * ((1 - 2 * p) + 2 * p * cFrac - cFrac * cFrac) * chord) : 0;

            const chordPeak = Math.exp(-Math.pow((cFrac - 0.22) / 0.32, 2));
            const spanLoad = Math.sqrt(Math.max(0.05, 1 - absNormSpan * absNormSpan));

            if (isUpper) {
                const len = Math.max(0.15, (0.25 + Math.max(0, angleOfAttack) * 0.07 + m * 5) * chordPeak * spanLoad * speedScale);
                arrow.position.set(spanX, sweepY + cFrac * chord, yc + yt + 0.03);
                arrow.setLength(len, Math.min(0.22, len * 0.35), 0.12);
            } else {
                const len = Math.max(0.12, (0.15 + Math.max(0, angleOfAttack) * 0.04 + (flapDeflection / 30) * 0.35) * chordPeak * spanLoad * speedScale);
                arrow.position.set(spanX, sweepY + cFrac * chord, yc - yt - len - 0.03);
                arrow.setLength(len, Math.min(0.18, len * 0.35), 0.10);
            }
        });
    }

    function updateWingMorphAndAeroelastic(elapsed, delta) {
        // Smoothly interpolate wingCurrentBase -> wingTargetBase for fluid NACA/flap/winglet morphing
        const morphLerp = Math.min(1.0, delta * 9.5);
        let maxDiff = 0;
        for (let k = 0; k < wingCurrentBase.length; k++) {
            const diff = wingTargetBase[k] - wingCurrentBase[k];
            if (Math.abs(diff) > maxDiff) maxDiff = Math.abs(diff);
            wingCurrentBase[k] += diff * morphLerp;
        }

        const pos = wing.geometry.attributes.position.array;
        const weight = Number(document.getElementById("aircraft-weight")?.value || 25);
        const loadFactor = currentLiftN / Math.max(1, weight);

        const flutterAmp = aeroelasticEnabled && airflowSpeed > 480
            ? Math.min(0.45, ((airflowSpeed - 480) / 420) * 0.35) * Math.sin(elapsed * 28.0)
            : 0;

        const baseTipBend = aeroelasticEnabled
            ? THREE.MathUtils.clamp(loadFactor * 0.16, -0.45, 1.35)
            : 0;

        for (let i = 0; i <= spanStations; i++) {
            const spanFrac = i / spanStations;
            const absNormSpan = Math.abs(spanFrac - 0.5) * 2;
            const beamShape = 0.5 * absNormSpan * absNormSpan * (3 - absNormSpan);
            const dz = beamShape * (baseTipBend + flutterAmp);

            for (let j = 0; j < pointsPerSection; j++) {
                const idx = (i * pointsPerSection + j) * 3;
                pos[idx] = wingCurrentBase[idx];
                pos[idx + 1] = wingCurrentBase[idx + 1];
                pos[idx + 2] = wingCurrentBase[idx + 2] + dz;
            }
        }
        wing.geometry.attributes.position.needsUpdate = true;
        if (maxDiff > 0.0005) {
            wing.geometry.computeVertexNormals();
        }

        const structEl = document.getElementById("structural-readout");
        if (structEl) {
            const totalTipM = (baseTipBend + flutterAmp).toFixed(2);
            const flutterTag = Math.abs(flutterAmp) > 0.02 ? " | ⚠️ FLUTTER" : "";
            structEl.textContent = `Tip Deflection: ${totalTipM} m (${loadFactor.toFixed(1)} G)${flutterTag}`;
            structEl.style.color = Math.abs(flutterAmp) > 0.02 ? "#ff4d4d" : "#7ceeff";
        }
    }

    function updateBoundaryLayerLine(reynolds) {
        const logRe = Math.log10(Math.max(1e4, reynolds));
        const transChord = THREE.MathUtils.clamp(0.72 - (logRe - 4.5) * 0.14, 0.12, 0.72);
        currentTransChord = transChord;
        const { m, p, t } = parseNaca4(currentNacaCode);
        const sweepSlope = Math.tan((sweepDeg * Math.PI) / 180);
        const arr = blLine.geometry.attributes.position.array;

        for (let i = 0; i <= spanStations; i++) {
            const spanFrac = i / spanStations;
            const absNormSpan = Math.abs(spanFrac - 0.5) * 2;
            const spanX = -7 + spanFrac * 14;
            const chord = 3.2 * (1 - 0.42 * absNormSpan);
            const sweepY = absNormSpan * 7.0 * sweepSlope;

            const x = transChord;
            const yt = 5 * t * chord * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1015 * x * x * x * x);
            const yc = m > 0
                ? (x < p ? (m / (p * p)) * (2 * p * x - x * x) * chord : (m / Math.pow(1 - p, 2)) * ((1 - 2 * p) + 2 * p * x - x * x) * chord)
                : 0;

            arr[i * 3] = spanX;
            arr[i * 3 + 1] = sweepY + x * chord;
            arr[i * 3 + 2] = yc + yt + 0.025;
        }
        blLine.geometry.attributes.position.needsUpdate = true;

        const readout = document.getElementById("bl-transition-readout");
        if (readout) {
            const regime = reynolds < 2e5 ? "Laminar-Dominated" : reynolds < 2e6 ? "Transitional" : "Turbulent Boundary Layer";
            readout.textContent = `Boundary Layer Transition: ${(transChord * 100).toFixed(0)}% chord (${regime})`;
        }
    }

    // ======================================
    // INTERACTIVE HOVER-TO-INSPECT 3D TELEMETRY TOOLTIP
    // ======================================
    const hoverTooltip = document.getElementById("wing-hover-tooltip");
    const hoverRaycaster = new THREE.Raycaster();
    const hoverMouse = new THREE.Vector2();

    renderer.domElement.addEventListener("mousemove", (e) => {
        if (!hoverTooltip) return;
        const rect = renderer.domElement.getBoundingClientRect();
        hoverMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        hoverMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

        hoverRaycaster.setFromCamera(hoverMouse, camera);
        const hits = hoverRaycaster.intersectObject(wing, false);

        if (hits.length > 0) {
            const hit = hits[0];
            const localPt = wingAssembly.worldToLocal(hit.point.clone());
            const spanFrac = THREE.MathUtils.clamp((localPt.x + 7) / 14, 0, 1);
            const absNormSpan = Math.abs(spanFrac - 0.5) * 2;
            const chord = 3.2 * (1 - 0.42 * absNormSpan);
            const sweepSlope = Math.tan((sweepDeg * Math.PI) / 180);
            const sweepY = absNormSpan * 7.0 * sweepSlope;
            const xc = THREE.MathUtils.clamp((localPt.y - sweepY) / Math.max(0.1, chord), 0, 1);
            const isUpperSurface = hit.face && hit.face.normal.z >= 0;

            const { m } = parseNaca4(currentNacaCode);
            const chordPeak = Math.exp(-Math.pow((xc - 0.22) / 0.30, 2));
            const localCp = isUpperSurface
                ? -(0.28 + Math.max(0, angleOfAttack) * 0.14 + m * 7) * chordPeak
                : (0.14 + Math.max(0, angleOfAttack) * 0.06 + (flapDeflection / 30) * 0.32) * chordPeak;

            const currentMach = airflowSpeed / speedOfSound;
            let flowRegime = "Laminar Attached";
            if (currentMach >= 1.0) flowRegime = "Supersonic Compression";
            else if (currentMach >= 0.80 && isUpperSurface && xc > 0.35) flowRegime = "Transonic Shock";
            else if (isStalled && isUpperSurface && xc > 0.28) flowRegime = "⚠️ Separated Wake";
            else if (xc > currentTransChord) flowRegime = "Turbulent Boundary Layer";

            hoverTooltip.style.display = "block";
            hoverTooltip.style.left = `${e.clientX - rect.left + 14}px`;
            hoverTooltip.style.top = `${e.clientY - rect.top + 14}px`;
            hoverTooltip.innerHTML = `
                <strong style="color:#00e5ff;">NACA ${currentNacaCode} (${isUpperSurface ? "Upper" : "Lower"})</strong><br>
                Span: <strong>${(absNormSpan * 100).toFixed(0)}%</strong> &nbsp;|&nbsp; Chord (x/c): <strong>${(xc * 100).toFixed(0)}%</strong><br>
                Local C<sub>p</sub>: <strong style="color:${localCp < 0 ? "#00ff9d" : "#ffb84d"};">${localCp.toFixed(2)}</strong><br>
                State: <span>${flowRegime}</span>
            `;
        } else {
            hoverTooltip.style.display = "none";
        }
    });

    renderer.domElement.addEventListener("mouseleave", () => {
        if (hoverTooltip) hoverTooltip.style.display = "none";
    });

    // ======================================
    // 2D AIRFOIL CROSS-SECTION, Cp PLOT & CLIMB HORIZON
    // ======================================
    const airfoil2dCanvas = document.getElementById("airfoil-2d-canvas");
    const ctx2d = airfoil2dCanvas ? airfoil2dCanvas.getContext("2d") : null;

    function draw2DAirfoilAndCp() {
        if (!ctx2d || !airfoil2dCanvas) return;
        const w = airfoil2dCanvas.width;
        const h = airfoil2dCanvas.height;
        ctx2d.clearRect(0, 0, w, h);

        ctx2d.strokeStyle = "#132640";
        ctx2d.lineWidth = 1;
        for (let gx = 40; gx < w; gx += 40) {
            ctx2d.beginPath(); ctx2d.moveTo(gx, 0); ctx2d.lineTo(gx, h); ctx2d.stroke();
        }
        for (let gy = 30; gy < h; gy += 30) {
            ctx2d.beginPath(); ctx2d.moveTo(0, gy); ctx2d.lineTo(w, gy); ctx2d.stroke();
        }

        const { m, p, t } = parseNaca4(currentNacaCode);
        const flapRad = (flapDeflection * Math.PI) / 180;
        const aoaRad = (angleOfAttack * Math.PI) / 180;

        // 1. Left Section: 2D Airfoil Geometry + Stagnation Dot
        const originX = 55;
        const originY = h * 0.54;
        const scale = 245;

        ctx2d.save();
        ctx2d.translate(originX, originY);
        ctx2d.rotate(aoaRad);

        ctx2d.setLineDash([4, 4]);
        ctx2d.strokeStyle = "#ffb84d";
        ctx2d.beginPath();
        for (let i = 0; i <= 50; i++) {
            const x = i / 50;
            const yc = m > 0 ? (x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / Math.pow(1 - p, 2)) * ((1 - 2 * p) + 2 * p * x - x * x)) : 0;
            const flapDrop = x > 0.75 ? -Math.sin(flapRad) * (x - 0.75) : 0;
            if (i === 0) ctx2d.moveTo(x * scale, -(yc + flapDrop) * scale);
            else ctx2d.lineTo(x * scale, -(yc + flapDrop) * scale);
        }
        ctx2d.stroke();
        ctx2d.setLineDash([]);

        ctx2d.strokeStyle = "#00e5ff";
        ctx2d.fillStyle = "rgba(0, 229, 255, 0.14)";
        ctx2d.lineWidth = 2;
        ctx2d.beginPath();
        for (let i = 0; i <= 60; i++) {
            const x = i / 60;
            const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1015 * x * x * x * x);
            const yc = m > 0 ? (x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / Math.pow(1 - p, 2)) * ((1 - 2 * p) + 2 * p * x - x * x)) : 0;
            const flapDrop = x > 0.75 ? -Math.sin(flapRad) * (x - 0.75) : 0;
            const px = x * scale;
            const py = -(yc + yt + flapDrop) * scale;
            if (i === 0) ctx2d.moveTo(px, py);
            else ctx2d.lineTo(px, py);
        }
        for (let i = 60; i >= 0; i--) {
            const x = i / 60;
            const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.1260 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1015 * x * x * x * x);
            const yc = m > 0 ? (x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / Math.pow(1 - p, 2)) * ((1 - 2 * p) + 2 * p * x - x * x)) : 0;
            const flapDrop = x > 0.75 ? -Math.sin(flapRad) * (x - 0.75) : 0;
            ctx2d.lineTo(x * scale, -(yc - yt + flapDrop) * scale);
        }
        ctx2d.closePath();
        ctx2d.fill();
        ctx2d.stroke();

        // Red Stagnation Point on 2D Nose
        ctx2d.fillStyle = "#ff3b5c";
        ctx2d.beginPath();
        ctx2d.arc(2, THREE.MathUtils.clamp(angleOfAttack * 0.9, -8, 14), 4.5, 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();

        // 2. Center Section: Chordwise Cp Distribution Curve
        const plotX = 365;
        const plotW = 285;
        const zeroCpY = 82;

        ctx2d.strokeStyle = "#365378";
        ctx2d.beginPath(); ctx2d.moveTo(plotX, zeroCpY); ctx2d.lineTo(plotX + plotW, zeroCpY); ctx2d.stroke();

        ctx2d.fillStyle = "#8292aa";
        ctx2d.font = "11px sans-serif";
        ctx2d.fillText("Cp=0", plotX - 34, zeroCpY + 4);
        ctx2d.fillText("-Cp (Upper Suction)", plotX + 4, 16);
        ctx2d.fillText("+Cp (Lower Pressure)", plotX + 4, h - 8);

        ctx2d.strokeStyle = "#00e5ff";
        ctx2d.lineWidth = 2;
        ctx2d.beginPath();
        for (let i = 0; i <= 50; i++) {
            const xc = i / 50;
            const suction = (0.35 + Math.max(0, angleOfAttack) * 0.14 + m * 8) * Math.exp(-Math.pow((xc - 0.18) / 0.28, 2)) * (1 - xc * 0.65);
            const py = zeroCpY - Math.min(62, suction * 26);
            if (i === 0) ctx2d.moveTo(plotX + xc * plotW, py);
            else ctx2d.lineTo(plotX + xc * plotW, py);
        }
        ctx2d.stroke();

        ctx2d.strokeStyle = "#ff8c42";
        ctx2d.beginPath();
        for (let i = 0; i <= 50; i++) {
            const xc = i / 50;
            const pressure = (0.15 + Math.max(0, angleOfAttack) * 0.06 + (flapDeflection / 30) * 0.35) * Math.exp(-Math.pow((xc - 0.35) / 0.45, 2)) * (1 - xc * 0.5);
            const py = zeroCpY + Math.min(62, pressure * 26);
            if (i === 0) ctx2d.moveTo(plotX + xc * plotW, py);
            else ctx2d.lineTo(plotX + xc * plotW, py);
        }
        ctx2d.stroke();

        // 3. Right Section: Live Aircraft Climb / Pitch Response Horizon
        const hudX = 685;
        const hudW = 195;
        const hudCenterY = h * 0.52;

        ctx2d.strokeStyle = "#244266";
        ctx2d.strokeRect(hudX, 14, hudW, h - 28);

        ctx2d.fillStyle = "#00ff9d";
        ctx2d.font = "bold 11px sans-serif";
        ctx2d.fillText("FLIGHT RESPONSE HUD", hudX + 12, 30);

        ctx2d.setLineDash([3, 3]);
        ctx2d.strokeStyle = "#3c5d85";
        ctx2d.beginPath();
        ctx2d.moveTo(hudX + 14, hudCenterY);
        ctx2d.lineTo(hudX + hudW - 14, hudCenterY);
        ctx2d.stroke();
        ctx2d.setLineDash([]);

        const weight = Number(document.getElementById("aircraft-weight")?.value || 25);
        const netForce = currentLiftN - weight;
        const climbPixels = THREE.MathUtils.clamp(-netForce * 0.65, -42, 42);
        const pitchRad = THREE.MathUtils.clamp(-netForce * 0.012, -0.45, 0.45);

        ctx2d.save();
        ctx2d.translate(hudX + hudW * 0.5, hudCenterY + climbPixels);
        ctx2d.rotate(pitchRad);

        ctx2d.fillStyle = isStalled ? "#ff4d4d" : netForce > 1 ? "#00ff9d" : netForce < -1 ? "#ffb84d" : "#00e5ff";
        ctx2d.beginPath();
        ctx2d.moveTo(-26, 0);
        ctx2d.lineTo(24, 0);
        ctx2d.lineTo(14, -6);
        ctx2d.lineTo(-16, -4);
        ctx2d.lineTo(-24, -13);
        ctx2d.lineTo(-28, -13);
        ctx2d.closePath();
        ctx2d.fill();
        ctx2d.restore();

        ctx2d.fillStyle = "#9fb3cc";
        ctx2d.font = "11px sans-serif";
        const stateLabel = isStalled ? "STALL DROP" : netForce > 1.5 ? "CLIMBING ↑" : netForce < -1.5 ? "DESCENDING ↓" : "LEVEL CRUISE →";
        ctx2d.fillText(`${stateLabel} (${netForce >= 0 ? "+" : ""}${netForce.toFixed(1)} N)`, hudX + 14, h - 22);
    }

    // ======================================
    // INTERACTIVE CLICK-TO-RELEASE SMOKE RIBBONS
    // ======================================
    const smokeRibbons = [];
    const raycaster = new THREE.Raycaster();
    const pointerNDC = new THREE.Vector2();
    const tunnelPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.4);

    function spawnSmokeRibbon(spanX, startZ = 0.4) {
        const segs = 36;
        const pts = new Float32Array(segs * 3);
        for (let j = 0; j < segs; j++) {
            pts[j * 3] = spanX;
            pts[j * 3 + 1] = -2.0 + (j / (segs - 1)) * 8.5;
            pts[j * 3 + 2] = startZ;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
        const mat = new THREE.LineBasicMaterial({ color: 0x00ff9d, transparent: true, opacity: 0.9 });
        const line = new THREE.Line(geo, mat);
        line.userData = { spanX, startZ, segs };
        scene.add(line);
        smokeRibbons.push(line);
    }

    renderer.domElement.addEventListener("dblclick", (e) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNDC, camera);
        const hit = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(tunnelPlane, hit)) {
            spawnSmokeRibbon(THREE.MathUtils.clamp(hit.x, -6.8, 6.8), THREE.MathUtils.clamp(hit.z, -1.2, 1.5));
        }
    });

    // ======================================
    // 3D LIFT & DRAG FORCE VECTORS + CP SHIFT
    // ======================================
    const vectorOrigin = new THREE.Vector3(0, 1.35, 0);
    const liftArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), vectorOrigin, 1.5, 0x00e5ff, 0.55, 0.35);
    const dragArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), vectorOrigin, 0.8, 0xff6b4a, 0.45, 0.28);
    scene.add(liftArrow, dragArrow);

    function updateForceVectors(liftForce, dragForce, alphaDeg) {
        const cpShiftY = isStalled ? 1.75 : 1.45 - Math.min(0.45, Math.max(-0.15, alphaDeg * 0.025));
        liftArrow.position.set(0, cpShiftY, 0);
        dragArrow.position.set(0, cpShiftY, 0);

        const liftLength = Math.min(5.5, Math.max(0.25, liftForce * 0.08));
        const dragLength = Math.min(5.5, Math.max(0.25, dragForce * 0.35));

        liftArrow.setDirection(new THREE.Vector3(0, 0, liftForce >= 0 ? 1 : -1));
        liftArrow.setLength(liftLength, Math.min(0.65, liftLength * 0.35), Math.min(0.4, liftLength * 0.22));
        dragArrow.setLength(dragLength, Math.min(0.65, dragLength * 0.35), Math.min(0.4, dragLength * 0.22));
    }

    // ======================================
    // GLOWING ANIMATED AIRFLOW STREAM-RIBBONS
    // ======================================
    const flowRibbons = [];
    const ribbonCount = 14;
    const ribbonSpanSegs = 44;

    for (let i = 0; i < ribbonCount; i++) {
        const spanX = -6.5 + (i / (ribbonCount - 1)) * 13;
        for (const direction of [1, -1]) {
            const geo = new THREE.BufferGeometry();
            const posArr = new Float32Array(ribbonSpanSegs * 2 * 3);
            const colArr = new Float32Array(ribbonSpanSegs * 2 * 3);
            const ribbonIndices = [];

            for (let j = 0; j < ribbonSpanSegs - 1; j++) {
                const a = j * 2;
                const b = j * 2 + 1;
                const c = (j + 1) * 2;
                const d = (j + 1) * 2 + 1;
                ribbonIndices.push(a, c, b, b, c, d);
            }

            geo.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
            geo.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
            geo.setIndex(ribbonIndices);

            const mat = new THREE.MeshBasicMaterial({
                vertexColors: true,
                transparent: true,
                opacity: 0.42,
                side: THREE.DoubleSide,
                depthWrite: false
            });

            const mesh = new THREE.Mesh(geo, mat);
            mesh.userData = { spanX, direction, phase: i * 0.45 };
            scene.add(mesh);
            flowRibbons.push(mesh);
        }
    }

    function updateFlowRibbons(elapsed, visualSpeed) {
        const alphaRad = (angleOfAttack * Math.PI) / 180;
        const downwashFactor = (isStalled ? 0.15 : Math.sin(alphaRad) * 1.4) * getGroundEffectFactor();
        const ribbonHalfWidth = 0.055;

        flowRibbons.forEach(mesh => {
            const { spanX, direction, phase } = mesh.userData;
            const pos = mesh.geometry.attributes.position.array;
            const col = mesh.geometry.attributes.color.array;

            for (let j = 0; j < ribbonSpanSegs; j++) {
                const t = j / (ribbonSpanSegs - 1);
                const y = -2.0 + t * 8.2;
                const wingCurve = 0.24 * Math.exp(-Math.pow((y - 1.5) / 1.4, 2));
                const downwash = y > 1.5
                    ? -downwashFactor * ((y - 1.5) / 4.5)
                    : 0.12 * downwashFactor * Math.exp(-Math.pow(y - 0.5, 2));
                const stallWave = (isStalled && direction === 1 && y > 1.5)
                    ? 0.16 * Math.sin(y * 3.5 - elapsed * 11 + phase)
                    : 0;
                const z = direction * (0.68 + wingCurve) + downwash + stallWave;

                // Two vertices per chord station to form a glowing 3D ribbon strip
                const idxL = (j * 2) * 3;
                const idxR = (j * 2 + 1) * 3;
                pos[idxL] = spanX - ribbonHalfWidth;
                pos[idxL + 1] = y;
                pos[idxL + 2] = z;

                pos[idxR] = spanX + ribbonHalfWidth;
                pos[idxR + 1] = y;
                pos[idxR + 2] = z;

                // Animated traveling pulse along the ribbon
                const pulse = 0.45 + 0.55 * Math.max(0, Math.sin(t * 14.0 - elapsed * (2.5 + visualSpeed * 0.35) + phase));
                const taper = Math.sin(t * Math.PI);
                const r = (isStalled && direction === 1 && y > 1.5) ? 1.0 * pulse : (direction === 1 ? 0.05 : 0.12) * pulse;
                const g = (isStalled && direction === 1 && y > 1.5) ? 0.32 * pulse : (direction === 1 ? 0.88 : 0.56) * pulse * taper;
                const b = (isStalled && direction === 1 && y > 1.5) ? 0.25 * pulse : (direction === 1 ? 1.0 : 0.88) * pulse * taper;

                col[idxL] = r; col[idxL + 1] = g; col[idxL + 2] = b;
                col[idxR] = r; col[idxR + 1] = g; col[idxR + 2] = b;
            }
            mesh.geometry.attributes.position.needsUpdate = true;
            mesh.geometry.attributes.color.needsUpdate = true;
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
    const particleMaterial = new THREE.PointsMaterial({ color: 0x00e5ff, size: 0.12, transparent: true, opacity: 0.95 });
    const airflowParticles = new THREE.Points(particleGeometry, particleMaterial);
    scene.add(airflowParticles);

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
    const vortexMaterial = new THREE.PointsMaterial({ color: 0x7ceeff, size: 0.11, transparent: true, opacity: 0.85 });
    const wingtipVortices = new THREE.Points(vortexGeometry, vortexMaterial);
    scene.add(wingtipVortices);

    // ======================================
    // AERODYNAMIC COEFFICIENTS & POLAR LOGIC
    // ======================================
    function getGroundEffectFactor() {
        if (!groundEffectEnabled) return 1.0;
        const hb = Math.max(0.05, groundHeightRatio);
        const term = Math.pow(16 * hb, 2);
        return term / (1 + term);
    }

    function computeAeroAtAngle(alphaDeg, nacaCode, flapDeg, mach = 0) {
        const { m } = parseNaca4(nacaCode);
        const zeroLiftAoA = -m * 105;
        const flapBonusCL = (flapDeg / 30) * 0.55;
        const effectiveAlpha = alphaDeg - zeroLiftAoA;
        const criticalAoA = 16.0 - (flapDeg / 30) * 2.5;
        const alphaRad = (effectiveAlpha * Math.PI) / 180;

        const sweepFactor = Math.cos((sweepDeg * Math.PI) / 180);
        const geFactor = getGroundEffectFactor();
        const groundLiftCushion = groundEffectEnabled ? 1 + 0.14 * (1 - geFactor) : 1.0;
        const inducedDragFactor = (wingletsEnabled ? 0.035 : 0.045) * geFactor;

        let cl, cd, stalled;

        if (effectiveAlpha <= criticalAoA && effectiveAlpha >= -14) {
            stalled = false;
            cl = (2 * Math.PI * alphaRad + flapBonusCL) * sweepFactor * groundLiftCushion;
            cd = 0.012 + inducedDragFactor * cl * cl + (flapDeg / 30) * 0.025;
        } else {
            stalled = true;
            const excess = effectiveAlpha > criticalAoA ? effectiveAlpha - criticalAoA : -14 - effectiveAlpha;
            const peakCL = (2 * Math.PI * ((criticalAoA * Math.PI) / 180) + flapBonusCL) * sweepFactor * groundLiftCushion;
            cl = Math.sign(effectiveAlpha) * Math.max(0.25, peakCL - excess * 0.14);
            cd = 0.18 + excess * 0.065;
        }

        let waveDragCd = 0;
        if (mach >= 0.80 && mach < 1.0) {
            waveDragCd = 0.08 * Math.pow((mach - 0.80) / 0.20, 2);
        } else if (mach >= 1.0) {
            const safeMach = Math.max(1.05, mach);
            const beta = Math.sqrt(safeMach * safeMach - 1);
            const aoaRadRaw = (alphaDeg * Math.PI) / 180;
            waveDragCd = (4 * aoaRadRaw * aoaRadRaw + 0.025) / beta;
        }

        cd += waveDragCd;

        return {
            cl: Math.max(0, cl),
            cd,
            stalled,
            peakCL: (2 * Math.PI * ((criticalAoA * Math.PI) / 180) + flapBonusCL) * sweepFactor * groundLiftCushion
        };
    }

    function updateCoefficientsFromState() {
        const currentMach = airflowSpeed / speedOfSound;
        const res = computeAeroAtAngle(angleOfAttack, currentNacaCode, flapDeflection, currentMach);
        isStalled = res.stalled;

        const clInput = document.getElementById("lift-coefficient");
        const cdInput = document.getElementById("drag-coefficient");
        if (clInput) clInput.value = res.cl.toFixed(3);
        if (cdInput) cdInput.value = res.cd.toFixed(3);

        const stallBadge = document.getElementById("stall-badge");
        if (stallBadge) {
            if (currentMach >= 1.0) {
                const machAngle = (Math.asin(1 / currentMach) * 180 / Math.PI).toFixed(1);
                stallBadge.textContent = `⚡ SUPERSONIC SHOCK (μ = ${machAngle}°)`;
                stallBadge.style.color = "#f59e0b";
            } else if (currentMach >= 0.80) {
                stallBadge.textContent = "🌊 TRANSONIC SHOCK WAVE";
                stallBadge.style.color = "#38bdf8";
            } else if (isStalled) {
                stallBadge.textContent = "⚠️ STALL / KARMAN VORTEX WAKE";
                stallBadge.style.color = "#ff4d4d";
            } else if (groundEffectEnabled && groundHeightRatio <= 0.35) {
                stallBadge.textContent = "🛬 GROUND EFFECT CUSHION ACTIVE";
                stallBadge.style.color = "#00ff9d";
            } else {
                stallBadge.textContent = wingletsEnabled ? "LAMINAR FLOW (WINGLETS ACTIVE)" : "LAMINAR FLOW";
                stallBadge.style.color = "#00e5ff";
            }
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
                const chordPos = isUpper ? j / (chordSegments - 1) : (j - chordSegments) / (chordSegments - 1);
                const chordPeak = Math.exp(-Math.pow((chordPos - 0.25) / 0.35, 2));

                if (schlierenMode) {
                    const grad = isUpper ? (0.25 + 0.72 * dynamicFactor * chordPeak) : (0.18 + 0.45 * dynamicFactor * chordPeak);
                    color.setRGB(grad, grad * 0.94, grad * 0.82);
                } else if (isStalled && isUpper && chordPos > 0.3) {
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

    function updateWorkingPrincipleHUD(lift, weight, ratio) {
        const { m } = parseNaca4(currentNacaCode);
        const upperBoostPct = Math.round(Math.max(0, angleOfAttack * 2.2 + m * 220 + (flapDeflection / 30) * 14));

        const bernoulliEl = document.getElementById("bernoulli-hud-text");
        if (bernoulliEl) {
            bernoulliEl.textContent = upperBoostPct > 2
                ? `Upper air accelerates (+${upperBoostPct}% faster than lower) → Low-pressure suction on top → Upward lift.`
                : `Symmetric zero-lift flow: upper and lower air speeds are equal → Zero net pressure difference.`;
        }

        const newtonEl = document.getElementById("newton-hud-text");
        if (newtonEl) {
            const netF = lift - weight;
            const action = isStalled
                ? "Flow separated; lift collapsed → Losing altitude."
                : netF > 1.5
                    ? `Net Force (L - W) = +${netF.toFixed(1)} N → Aircraft climbs.`
                    : netF < -1.5
                        ? `Net Force (L - W) = ${netF.toFixed(1)} N → Descending.`
                        : `Net Force (L - W) ≈ 0 N → Steady level cruise.`;
            newtonEl.textContent = `Downwash pushes air downward; ${action}`;
        }

        const stagEl = document.getElementById("stagnation-hud-text");
        if (stagEl) {
            stagEl.textContent = isStalled
                ? "⚠️ Critical AoA exceeded! Boundary layer detached → Karman vortex eddies shedding in wake."
                : `Red nose dot marks Stagnation Point (V = 0, max pressure); smooth laminar attachment.`;
        }

        const challengeBadge = document.getElementById("challenge-rank-badge");
        if (challengeBadge) {
            if (isStalled) {
                challengeBadge.textContent = "❌ Stalled! Lower Angle of Attack";
                challengeBadge.style.color = "#ff4d4d";
            } else if (lift >= 40 && ratio >= 20) {
                challengeBadge.textContent = `🥇 GOLD AERO ENGINEER! (Lift ${lift.toFixed(0)}N | L/D ${ratio.toFixed(1)})`;
                challengeBadge.style.color = "#00ff9d";
            } else if (lift >= 40 && ratio >= 16) {
                challengeBadge.textContent = `🥈 SILVER ENGINEER! (Lift ${lift.toFixed(0)}N | L/D ${ratio.toFixed(1)})`;
                challengeBadge.style.color = "#00e5ff";
            } else if (lift >= 40) {
                challengeBadge.textContent = `🥉 BRONZE! Lift ≥ 40N met — raise L/D (${ratio.toFixed(1)} → 16+)`;
                challengeBadge.style.color = "#ffd166";
            } else {
                challengeBadge.textContent = `Lift: ${lift.toFixed(1)} / 40 N | L/D: ${ratio.toFixed(1)} / 16`;
                challengeBadge.style.color = "#ffd166";
            }
        }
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

    function syncAllVisuals() {
        wingAssembly.rotation.x = -(angleOfAttack * Math.PI) / 180;
        wingAssembly.rotation.y = (aileronDeg * 0.4 * Math.PI) / 180;
        updateStagnationMarker();
        rebuildWingGeometry(currentNacaCode, flapDeflection);
        updateCoefficientsFromState();
        updateWingHeatmap(angleOfAttack, airflowSpeed);
        updateRunwayPosition();
        calculateAerodynamics();
        draw2DAirfoilAndCp();
    }

    if (speedSlider) {
        speedSlider.addEventListener("input", () => {
            airflowSpeed = Number(speedSlider.value);
            if (speedDisplay) speedDisplay.textContent = airflowSpeed.toFixed(1) + " m/s";
            updateCoefficientsFromState();
            updateWingHeatmap(angleOfAttack, airflowSpeed);
            updatePressureArrows();
            calculateAerodynamics();
            draw2DAirfoilAndCp();
        });
    }

    if (aoaSlider) {
        aoaSlider.addEventListener("input", () => {
            angleOfAttack = Number(aoaSlider.value);
            if (aoaDisplay) aoaDisplay.textContent = angleOfAttack.toFixed(1) + "°";
            syncAllVisuals();
        });
    }

    if (flapSlider) {
        flapSlider.addEventListener("input", () => {
            flapDeflection = Number(flapSlider.value);
            if (flapDisplay) flapDisplay.textContent = flapDeflection + "°";
            syncAllVisuals();
        });
    }

    const sweepSlider = document.getElementById("sweep-slider");
    const sweepDisplay = document.getElementById("sweep-value");
    if (sweepSlider) {
        sweepSlider.addEventListener("input", () => {
            sweepDeg = Number(sweepSlider.value);
            if (sweepDisplay) sweepDisplay.textContent = sweepDeg + "°";
            syncAllVisuals();
        });
    }

    const aileronSlider = document.getElementById("aileron-slider");
    const aileronDisplay = document.getElementById("aileron-value");
    if (aileronSlider) {
        aileronSlider.addEventListener("input", () => {
            aileronDeg = Number(aileronSlider.value);
            if (aileronDisplay) aileronDisplay.textContent = aileronDeg + "°";
            syncAllVisuals();
        });
    }

    const wingletToggle = document.getElementById("winglet-toggle");
    if (wingletToggle) {
        wingletToggle.addEventListener("click", () => {
            wingletsEnabled = !wingletsEnabled;
            wingletToggle.textContent = wingletsEnabled ? "Winglets: ON" : "Winglets: OFF";
            wingletToggle.classList.toggle("active-preset", wingletsEnabled);
            syncAllVisuals();
        });
    }

    const ghostToggle = document.getElementById("ghost-toggle");
    if (ghostToggle) {
        ghostToggle.addEventListener("click", () => {
            ghostEnabled = !ghostEnabled;
            ghostWing.visible = ghostEnabled;
            ghostToggle.textContent = ghostEnabled ? "Ghost Wing (0012): ON" : "Ghost Wing (0012): OFF";
            ghostToggle.classList.toggle("active-preset", ghostEnabled);
            calculateAerodynamics();
        });
    }

    // Auto-Orbit Showcase Toggle
    const autoOrbitBtn = document.getElementById("auto-orbit-btn");
    if (autoOrbitBtn) {
        autoOrbitBtn.addEventListener("click", () => {
            controls.autoRotate = !controls.autoRotate;
            controls.autoRotateSpeed = 1.4;
            camTransitionActive = false;
            autoOrbitBtn.textContent = controls.autoRotate ? "🎥 Auto-Orbit: ON" : "🎥 Auto-Orbit: OFF";
            autoOrbitBtn.classList.toggle("active-preset", controls.autoRotate);
        });
    }

    // Bernoulli Race Toggle
    const bernoulliToggle = document.getElementById("bernoulli-race-toggle");
    if (bernoulliToggle) {
        bernoulliToggle.addEventListener("click", () => {
            bernoulliRaceEnabled = !bernoulliRaceEnabled;
            bernoulliGroup.visible = bernoulliRaceEnabled;
            bernoulliToggle.textContent = bernoulliRaceEnabled ? "🏎 Bernoulli Race: ON" : "🏎 Bernoulli Race: OFF";
            bernoulliToggle.classList.toggle("active-preset", bernoulliRaceEnabled);
        });
    }

    // Exhibition Visitor Challenge Toggle
    const challengeToggleBtn = document.getElementById("challenge-toggle-btn");
    const challengeCard = document.getElementById("visitor-challenge-card");
    if (challengeToggleBtn && challengeCard) {
        challengeToggleBtn.addEventListener("click", () => {
            challengeActive = challengeCard.style.display !== "flex";
            challengeCard.style.display = challengeActive ? "flex" : "none";
            challengeToggleBtn.classList.toggle("active-preset", challengeActive);
            if (challengeActive) {
                applyControlSnapshot({ naca: "0012", speed: 9, aoa: 3.0, flap: 0, sweep: 10, aileron: 0, winglets: false, ground: false, hb: 1.0, density: "1.225", visc: 0.0000181, sos: 343 });
            }
        });
        document.getElementById("challenge-close-btn")?.addEventListener("click", () => {
            challengeActive = false;
            challengeCard.style.display = "none";
            challengeToggleBtn.classList.remove("active-preset");
        });
    }

    // Schlieren Optics, Tunnel Chamber & PNG Snapshot
    const schlierenToggle = document.getElementById("schlieren-toggle");
    if (schlierenToggle) {
        schlierenToggle.addEventListener("click", () => {
            schlierenMode = !schlierenMode;
            scene.background = new THREE.Color(schlierenMode ? 0x050507 : 0x071426);
            schlierenToggle.textContent = schlierenMode ? "🔬 Schlieren: ON" : "🔬 Schlieren: OFF";
            schlierenToggle.classList.toggle("active-preset", schlierenMode);
            updateWingHeatmap(angleOfAttack, airflowSpeed);
        });
    }

    const tunnelBoxToggle = document.getElementById("tunnel-box-toggle");
    if (tunnelBoxToggle) {
        tunnelBoxToggle.addEventListener("click", () => {
            tunnelChamber.visible = !tunnelChamber.visible;
            tunnelBoxToggle.textContent = tunnelChamber.visible ? "🧊 Tunnel Box: ON" : "🧊 Tunnel Box: OFF";
            tunnelBoxToggle.classList.toggle("active-preset", tunnelChamber.visible);
        });
    }

    const snapshotBtn = document.getElementById("snapshot-btn");
    if (snapshotBtn) {
        snapshotBtn.addEventListener("click", () => {
            renderer.render(scene, camera);
            const dataUrl = renderer.domElement.toDataURL("image/png");
            const link = document.createElement("a");
            link.href = dataUrl;
            link.download = `AEROVISION_NACA${currentNacaCode}_Mach${(airflowSpeed / speedOfSound).toFixed(2)}.png`;
            link.click();
        });
    }

    // Ground Effect, Structural Flex & Pressure Vectors
    const groundHeightSlider = document.getElementById("ground-height-slider");
    const groundHeightDisplay = document.getElementById("ground-height-value");
    if (groundHeightSlider) {
        groundHeightSlider.addEventListener("input", () => {
            groundHeightRatio = Number(groundHeightSlider.value);
            if (groundHeightDisplay) {
                groundHeightDisplay.textContent = groundHeightRatio >= 0.95 ? "1.00 (Free Air)" : `${groundHeightRatio.toFixed(2)} b`;
            }
            if (!groundEffectEnabled && groundHeightRatio < 0.95) {
                groundEffectEnabled = true;
                const rBtn = document.getElementById("runway-toggle");
                if (rBtn) {
                    rBtn.textContent = "Ground Effect Runway: ON";
                    rBtn.classList.add("active-preset");
                }
            }
            syncAllVisuals();
        });
    }

    const runwayToggle = document.getElementById("runway-toggle");
    if (runwayToggle) {
        runwayToggle.addEventListener("click", () => {
            groundEffectEnabled = !groundEffectEnabled;
            runwayToggle.textContent = groundEffectEnabled ? "Ground Effect Runway: ON" : "Ground Effect Runway: OFF";
            runwayToggle.classList.toggle("active-preset", groundEffectEnabled);
            syncAllVisuals();
        });
    }

    const flexToggle = document.getElementById("flex-toggle");
    if (flexToggle) {
        flexToggle.addEventListener("click", () => {
            aeroelasticEnabled = !aeroelasticEnabled;
            flexToggle.textContent = aeroelasticEnabled ? "Aeroelastic Flex: ON" : "Aeroelastic Flex: OFF";
            flexToggle.classList.toggle("active-preset", aeroelasticEnabled);
        });
    }

    const vectorsToggle = document.getElementById("vectors-toggle");
    if (vectorsToggle) {
        vectorsToggle.addEventListener("click", () => {
            pressureVectorsEnabled = !pressureVectorsEnabled;
            pressureArrowGroup.visible = pressureVectorsEnabled;
            vectorsToggle.textContent = pressureVectorsEnabled ? "3D Pressure Vectors: ON" : "3D Pressure Vectors: OFF";
            vectorsToggle.classList.toggle("active-preset", pressureVectorsEnabled);
            updatePressureArrows();
        });
    }

    const smokeClearBtn = document.getElementById("smoke-clear-btn");
    if (smokeClearBtn) {
        smokeClearBtn.addEventListener("click", () => {
            while (smokeRibbons.length > 0) {
                const line = smokeRibbons.pop();
                scene.remove(line);
                line.geometry.dispose();
            }
        });
    }

    // Optimize Angle for Max L/D
    const maxLdBtn = document.getElementById("maxld-btn");
    if (maxLdBtn) {
        maxLdBtn.addEventListener("click", () => {
            const currentMach = airflowSpeed / speedOfSound;
            let bestAoA = 4.0;
            let bestRatio = -Infinity;
            for (let a = -2; a <= 15; a += 0.25) {
                const pt = computeAeroAtAngle(a, currentNacaCode, flapDeflection, currentMach);
                const r = pt.cl / Math.max(0.001, pt.cd);
                if (r > bestRatio && !pt.stalled) {
                    bestRatio = r;
                    bestAoA = a;
                }
            }
            angleOfAttack = Number(bestAoA.toFixed(1));
            if (aoaSlider) aoaSlider.value = angleOfAttack;
            if (aoaDisplay) aoaDisplay.textContent = angleOfAttack.toFixed(1) + "°";
            syncAllVisuals();
        });
    }

    // Auto-Trim Level Flight (L = W)
    const autotrimBtn = document.getElementById("autotrim-btn");
    if (autotrimBtn) {
        autotrimBtn.addEventListener("click", () => {
            const density = Number(document.getElementById("air-density").value) || 1.225;
            const area = Number(document.getElementById("wing-area").value) || 10;
            const weight = Number(document.getElementById("aircraft-weight")?.value || 25);
            const q = 0.5 * density * airflowSpeed * airflowSpeed * area;
            if (q <= 0) return;

            const requiredCL = weight / q;
            const { m } = parseNaca4(currentNacaCode);
            const zeroLiftAoA = -m * 105;
            const flapBonusCL = (flapDeflection / 30) * 0.55;
            const sweepFactor = Math.max(0.5, Math.cos((sweepDeg * Math.PI) / 180));

            const targetAlphaRad = (requiredCL / sweepFactor - flapBonusCL) / (2 * Math.PI);
            const solvedAoA = THREE.MathUtils.clamp(zeroLiftAoA + (targetAlphaRad * 180) / Math.PI, -5, 22);

            angleOfAttack = Number(solvedAoA.toFixed(1));
            if (aoaSlider) aoaSlider.value = angleOfAttack;
            if (aoaDisplay) aoaDisplay.textContent = angleOfAttack.toFixed(1) + "°";
            syncAllVisuals();
        });
    }

    // One-Click Experiment Scenarios
    const scenarioConfigs = {
        takeoff:     { naca: "4415", speed: 12, aoa: 9.0, flap: 25, sweep: 5, aileron: 0, winglets: true, ground: true, hb: 0.25, density: "1.225", visc: 0.0000181, sos: 343 },
        supersonic:  { naca: "0008", speed: 686, aoa: 3.0, flap: 0, sweep: 35, aileron: 0, winglets: false, ground: false, hb: 1.0, density: "0.380", visc: 0.0000143, sos: 295 },
        mars:        { naca: "4415", speed: 45, aoa: 11.0, flap: 15, sweep: 0, aileron: 0, winglets: true, ground: false, hb: 1.0, density: "0.020", visc: 0.0000113, sos: 240 },
        groundflare: { naca: "2412", speed: 9, aoa: 7.5, flap: 20, sweep: 8, aileron: 0, winglets: true, ground: true, hb: 0.10, density: "1.225", visc: 0.0000181, sos: 343 },
        stall:       { naca: "0012", speed: 8, aoa: 21.0, flap: 0, sweep: 10, aileron: 0, winglets: false, ground: false, hb: 1.0, density: "1.225", visc: 0.0000181, sos: 343 }
    };

    function applyControlSnapshot(cfg) {
        currentNacaCode = cfg.naca;
        airflowSpeed = cfg.speed;
        angleOfAttack = cfg.aoa;
        flapDeflection = cfg.flap;
        sweepDeg = cfg.sweep;
        aileronDeg = cfg.aileron;
        wingletsEnabled = cfg.winglets;
        groundEffectEnabled = cfg.ground;
        groundHeightRatio = cfg.hb;

        if (cfg.density) {
            const dEl = document.getElementById("air-density");
            if (dEl) dEl.value = cfg.density;
            fluidViscosity = cfg.visc;
            speedOfSound = cfg.sos;
        }

        if (speedSlider) speedSlider.value = airflowSpeed;
        if (speedDisplay) speedDisplay.textContent = airflowSpeed.toFixed(1) + " m/s";
        if (aoaSlider) aoaSlider.value = angleOfAttack;
        if (aoaDisplay) aoaDisplay.textContent = angleOfAttack.toFixed(1) + "°";
        if (flapSlider) flapSlider.value = flapDeflection;
        if (flapDisplay) flapDisplay.textContent = flapDeflection + "°";
        if (sweepSlider) sweepSlider.value = sweepDeg;
        if (sweepDisplay) sweepDisplay.textContent = sweepDeg + "°";
        if (aileronSlider) aileronSlider.value = aileronDeg;
        if (aileronDisplay) aileronDisplay.textContent = aileronDeg + "°";
        if (groundHeightSlider) groundHeightSlider.value = groundHeightRatio;
        if (groundHeightDisplay) groundHeightDisplay.textContent = groundHeightRatio >= 0.95 ? "1.00 (Free Air)" : `${groundHeightRatio.toFixed(2)} b`;

        const nacaIn = document.getElementById("naca-input");
        if (nacaIn) nacaIn.value = currentNacaCode;
        if (wingletToggle) {
            wingletToggle.textContent = wingletsEnabled ? "Winglets: ON" : "Winglets: OFF";
            wingletToggle.classList.toggle("active-preset", wingletsEnabled);
        }
        if (runwayToggle) {
            runwayToggle.textContent = groundEffectEnabled ? "Ground Effect Runway: ON" : "Ground Effect Runway: OFF";
            runwayToggle.classList.toggle("active-preset", groundEffectEnabled);
        }

        syncAllVisuals();
    }

    document.querySelectorAll(".scenario-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            const cfg = scenarioConfigs[btn.dataset.scenario];
            if (cfg) applyControlSnapshot(cfg);
        });
    });

    // Guided 6-Step Lab Tour with Smooth Camera Glide
    const tourSteps = [
        {
            title: "Step 1/6: Bernoulli Pressure Differential (NACA 4415)",
            desc: "Watch the cyan upper air parcels sprint ahead of the amber lower parcels: faster flow over the curved upper camber drops static pressure, sucking the wing upward.",
            cfg: { naca: "4415", speed: 10, aoa: 4.0, flap: 0, sweep: 10, aileron: 0, winglets: false, ground: false, hb: 1.0, density: "1.225", visc: 0.0000181, sos: 343 },
            cam: [10, 9, 13]
        },
        {
            title: "Step 2/6: Aerodynamic Stall & Karman Vortex Shedding",
            desc: "Exceeding 21° Angle of Attack detaches the boundary layer—spawning swirling Karman wake vortices, collapsing lift, and dropping the Flight Horizon HUD.",
            cfg: scenarioConfigs.stall,
            cam: [13, 1.8, 1.2]
        },
        {
            title: "Step 3/6: Winglets & Induced-Drag Reduction",
            desc: "Blended winglets block high-pressure air from spilling around the wingtips, shrinking tip vortex diameter and pushing spanwise loading toward an ideal ellipse.",
            cfg: { naca: "2412", speed: 12, aoa: 7.0, flap: 0, sweep: 12, aileron: 0, winglets: true, ground: false, hb: 1.0, density: "1.225", visc: 0.0000181, sos: 343 },
            cam: [11, 8, 11]
        },
        {
            title: "Step 4/6: Ground Effect Runway Cushion (h/b = 0.10)",
            desc: "Near the runway during landing flare, the ground interrupts downwash and tip vortices—boosting lift cushion while cutting induced drag.",
            cfg: scenarioConfigs.groundflare,
            cam: [12, 2.5, 2.5]
        },
        {
            title: "Step 5/6: Transonic Normal Shock & Wave Drag (Mach 0.90)",
            desc: "At Mach 0.90 (309 m/s), local supersonic flow over the upper wing terminates in a glowing cyan normal shock wave, causing a steep wave-drag spike.",
            cfg: { naca: "0012", speed: 309, aoa: 3.0, flap: 0, sweep: 25, aileron: 0, winglets: false, ground: false, hb: 1.0, density: "1.225", visc: 0.0000181, sos: 343 },
            cam: [12, 3.0, 3.0]
        },
        {
            title: "Step 6/6: Supersonic Mach Cones & Aeroelastic Flex (Mach 2.3)",
            desc: "Above Mach 1.0, oblique bow and trailing shock waves sweep backward at μ = arcsin(1/M), while extreme lift bends the wingtips upward.",
            cfg: scenarioConfigs.supersonic,
            cam: [11, 7, 11]
        }
    ];

    let tourIndex = 0;
    const tourCard = document.getElementById("guided-tour-card");
    const tourToggleBtn = document.getElementById("tour-toggle-btn");

    function loadTourStep(idx) {
        tourIndex = (idx + tourSteps.length) % tourSteps.length;
        const step = tourSteps[tourIndex];
        const titleEl = document.getElementById("tour-step-title");
        const descEl = document.getElementById("tour-step-desc");
        if (titleEl) titleEl.textContent = step.title;
        if (descEl) descEl.textContent = step.desc;
        applyControlSnapshot(step.cfg);

        // Smooth camera glide to step viewpoint
        targetCamPos.set(...step.cam);
        targetCamLookAt.set(0, 1.5, 0);
        camTransitionActive = true;
    }

    if (tourToggleBtn && tourCard) {
        tourToggleBtn.addEventListener("click", () => {
            const opening = tourCard.style.display !== "flex";
            tourCard.style.display = opening ? "flex" : "none";
            tourToggleBtn.classList.toggle("active-preset", opening);
            if (opening) loadTourStep(0);
        });
        document.getElementById("tour-next-btn")?.addEventListener("click", () => loadTourStep(tourIndex + 1));
        document.getElementById("tour-prev-btn")?.addEventListener("click", () => loadTourStep(tourIndex - 1));
        document.getElementById("tour-close-btn")?.addEventListener("click", () => {
            tourCard.style.display = "none";
            tourToggleBtn.classList.remove("active-preset");
        });
    }

    // Flight Recorder & Replay
    const recordBtn = document.getElementById("record-btn");
    const replayBtn = document.getElementById("replay-btn");

    if (recordBtn && replayBtn) {
        recordBtn.addEventListener("click", () => {
            isRecording = !isRecording;
            isReplaying = false;
            if (isRecording) {
                recordedFrames = [];
                recordBtn.textContent = "■ Stop";
                recordBtn.style.background = "#5c1922";
                replayBtn.disabled = true;
            } else {
                recordBtn.textContent = "● Rec";
                recordBtn.style.background = "";
                const secs = (recordedFrames.length / 60).toFixed(1);
                replayBtn.textContent = `▶ Replay (${secs}s)`;
                replayBtn.disabled = recordedFrames.length === 0;
            }
        });

        replayBtn.addEventListener("click", () => {
            if (recordedFrames.length === 0) return;
            isReplaying = !isReplaying;
            replayIndex = 0;
            replayBtn.textContent = isReplaying
                ? "⏸ Stop"
                : `▶ Replay (${(recordedFrames.length / 60).toFixed(1)}s)`;
        });
    }

    if (airflowButton) {
        airflowButton.addEventListener("click", () => {
            airflowRunning = !airflowRunning;
            airflowButton.textContent = airflowRunning ? "Stop Airflow" : "Start Airflow";
        });
    }

    function applyNacaMorph(code) {
        const parsed = parseNaca4(code);
        currentNacaCode = parsed.code;
        const nacaInput = document.getElementById("naca-input");
        const dashNaca = document.getElementById("dash-card-naca");
        if (nacaInput) nacaInput.value = currentNacaCode;
        if (dashNaca) dashNaca.textContent = "NACA " + currentNacaCode;
        syncAllVisuals();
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

    // Smooth Camera Presets & Fullscreen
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
                targetCamPos.set(...preset.pos);
                targetCamLookAt.set(...preset.target);
                camTransitionActive = true;
            }
        });
    });

    // Cancel automatic camera glide if user grabs the mouse to orbit manually
    controls.addEventListener("start", () => {
        camTransitionActive = false;
    });

    const fullscreenBtn = document.getElementById("fullscreen-btn");
    if (fullscreenBtn) {
        fullscreenBtn.addEventListener("click", () => {
            if (!document.fullscreenElement) container.requestFullscreen().catch(() => {});
            else document.exitFullscreen();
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
            updateCoefficientsFromState();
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
            speedSlider.value = Math.min(Number(speedSlider.max || 900), Number(speedSlider.value) + 5);
            speedSlider.dispatchEvent(new Event("input"));
        } else if (e.key === "ArrowLeft" && speedSlider) {
            e.preventDefault();
            speedSlider.value = Math.max(0.5, Number(speedSlider.value) - 5);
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

        // Smooth camera glide interpolation
        if (camTransitionActive) {
            const camStep = Math.min(1.0, delta * 5.0);
            camera.position.lerp(targetCamPos, camStep);
            controls.target.lerp(targetCamLookAt, camStep);
            if (camera.position.distanceTo(targetCamPos) < 0.04) {
                camTransitionActive = false;
            }
        }

        if (isRecording && recordedFrames.length < 1800) {
            recordedFrames.push({
                naca: currentNacaCode,
                speed: airflowSpeed,
                aoa: angleOfAttack,
                flap: flapDeflection,
                sweep: sweepDeg,
                aileron: aileronDeg,
                winglets: wingletsEnabled,
                ground: groundEffectEnabled,
                hb: groundHeightRatio
            });
        } else if (isReplaying && recordedFrames.length > 0) {
            applyControlSnapshot(recordedFrames[replayIndex]);
            replayIndex = (replayIndex + 1) % recordedFrames.length;
        }

        const currentMach = airflowSpeed / speedOfSound;
        shockSystem.update(currentMach, angleOfAttack, delta);
        updateWingMorphAndAeroelastic(elapsed, delta);

        if (airflowRunning) {
            const visualSpeed = Math.min(airflowSpeed, 25);
            const positions = airflowParticles.geometry.attributes.position.array;

            // 1. Main Wind Tunnel Stream + Karman Vortex Street when Stalled
            for (let i = 0; i < particleCount; i++) {
                const px = i * 3;
                const py = i * 3 + 1;
                const pz = i * 3 + 2;

                positions[py] += particleSpeeds[i] * visualSpeed * 0.5 * delta;

                if (schlierenMode) {
                    particleMaterial.color.setHex(0xffd166);
                } else if (isStalled && positions[py] > 1.3 && positions[pz] > 0) {
                    const vortexSign = (i % 2 === 0 ? 1 : -1);
                    const shedPhase = elapsed * 10.0 - positions[py] * 2.2;
                    positions[pz] += vortexSign * Math.sin(shedPhase) * 2.6 * delta;
                    positions[py] += vortexSign * Math.cos(shedPhase) * 1.1 * delta;
                    particleMaterial.color.setHex(0xff5252);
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

            // 2. Glowing Stream-Ribbons
            updateFlowRibbons(elapsed, visualSpeed);

            // 3. Bernoulli Air-Parcel Race
            if (bernoulliRaceEnabled) {
                const { m } = parseNaca4(currentNacaCode);
                const upperSpeedMultiplier = 1.0 + Math.max(0, angleOfAttack * 0.032 + m * 3.5 + (flapDeflection / 30) * 0.25);
                const alphaRad = (angleOfAttack * Math.PI) / 180;
                const downwashFactor = isStalled ? 0.1 : Math.sin(alphaRad) * 1.3;

                racePairs.forEach(pair => {
                    const baseCycle = (elapsed * (0.35 + visualSpeed * 0.045) + pair.phase) % 1.0;
                    const yLow = -2.0 + baseCycle * 8.2;
                    const yUp = Math.min(6.2, -2.0 + Math.min(1.0, baseCycle * upperSpeedMultiplier) * 8.2);

                    const bumpUp = 0.42 * Math.exp(-Math.pow((yUp - 1.3) / 1.35, 2));
                    const bumpLow = -0.25 * Math.exp(-Math.pow((yLow - 1.3) / 1.35, 2));
                    const dwUp = yUp > 1.5 ? -downwashFactor * ((yUp - 1.5) / 4.5) : 0;
                    const dwLow = yLow > 1.5 ? -downwashFactor * ((yLow - 1.5) / 4.5) : 0;

                    pair.upperDot.position.set(pair.spanX, yUp, 0.32 + bumpUp + dwUp);
                    pair.lowerDot.position.set(pair.spanX, yLow, -0.32 + bumpLow + dwLow);
                });
            }

            // 4. Wingtip Vortices
            const vPos = wingtipVortices.geometry.attributes.position.array;
            const baseVortexRadius = Math.min(0.65, Math.max(0.05, Math.abs(angleOfAttack) * 0.03));
            const geVortexScale = getGroundEffectFactor();
            const vortexRadius = baseVortexRadius * (wingletsEnabled ? 0.45 : 1.0) * geVortexScale;
            const swirlSpeed = 4.0 + visualSpeed * 1.2;

            for (let i = 0; i < vortexCount; i++) {
                const { tipSign, phase } = vortexMeta[i];
                vPos[i * 3 + 1] += visualSpeed * 0.65 * delta;
                if (vPos[i * 3 + 1] > 6.5) vPos[i * 3 + 1] = 1.3;

                const distBehind = vPos[i * 3 + 1] - 1.3;
                const angle = elapsed * swirlSpeed + phase + distBehind * 2.5;
                const radius = vortexRadius * (1 + distBehind * 0.12);

                vPos[i * 3] = tipSign * 7.0 + Math.cos(angle * tipSign) * radius;
                vPos[i * 3 + 2] = (wingletsEnabled ? 1.05 : 0) + Math.sin(angle * tipSign) * radius;
            }
            wingtipVortices.geometry.attributes.position.needsUpdate = true;

            // 5. User-Spawned Smoke Ribbons
            const alphaRad = (angleOfAttack * Math.PI) / 180;
            const downwashFactor = (isStalled ? 0.15 : Math.sin(alphaRad) * 1.5) * geVortexScale;
            smokeRibbons.forEach(line => {
                const { spanX, startZ, segs } = line.userData;
                const arr = line.geometry.attributes.position.array;
                for (let j = 0; j < segs; j++) {
                    const y = -2.0 + (j / (segs - 1)) * 8.5;
                    const bump = 0.25 * Math.exp(-Math.pow((y - 1.5) / 1.3, 2));
                    const wave = 0.06 * Math.sin(y * 3.0 - elapsed * visualSpeed * 1.6);
                    const downwash = y > 1.5 ? -downwashFactor * ((y - 1.5) / 4.5) : 0;
                    arr[j * 3] = spanX;
                    arr[j * 3 + 1] = y;
                    arr[j * 3 + 2] = startZ + bump + wave + downwash;
                }
                line.geometry.attributes.position.needsUpdate = true;
            });
        }

        controls.update();
        renderer.render(scene, camera);
    }

    animate();

    // ======================================
    // CHARTS & LIVE PHYSICS CALCULATIONS
    // ======================================
    const subsonicVelLabels = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    const supersonicVelLabels = [20, 80, 150, 220, 275, 310, 343, 380, 450, 550, 650, 750, 850, 900];

    const aoaLabels = [];
    for (let a = -5; a <= 25; a += 1) aoaLabels.push(a + "°");

    const spanLabels = [];
    for (let s = -100; s <= 100; s += 10) spanLabels.push(s + "%");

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
            labels: subsonicVelLabels,
            datasets: [{ label: "Lift Force (N)", data: [], borderColor: "#00d9ff", backgroundColor: "rgba(0, 217, 255, 0.15)", fill: true, tension: 0.3 }]
        },
        options: chartCommonOptions
    });

    const dragChart = new Chart(document.getElementById("drag-chart"), {
        type: "line",
        data: {
            labels: subsonicVelLabels,
            datasets: [{ label: "Drag Force (N)", data: [], borderColor: "#ff6b4a", backgroundColor: "rgba(255, 107, 74, 0.15)", fill: true, tension: 0.3 }]
        },
        options: chartCommonOptions
    });

    const chartRegimeToggle = document.getElementById("chart-regime-toggle");
    if (chartRegimeToggle) {
        chartRegimeToggle.addEventListener("click", () => {
            supersonicChartMode = !supersonicChartMode;
            chartRegimeToggle.textContent = supersonicChartMode
                ? "📊 Chart Scale: Supersonic (20–900 m/s)"
                : "📊 Chart Scale: Subsonic (1–15 m/s)";
            chartRegimeToggle.classList.toggle("active-preset", supersonicChartMode);
            calculateAerodynamics();
        });
    }

    const aoaPolarChart = new Chart(document.getElementById("aoa-polar-chart"), {
        type: "line",
        data: {
            labels: aoaLabels,
            datasets: [
                { label: "Active Airfoil CL", data: [], borderColor: "#00e5ff", tension: 0.25, pointRadius: 1 },
                { label: "Current Operating Point", data: [], borderColor: "#ff4d4d", backgroundColor: "#ff4d4d", pointRadius: 7, showLine: false },
                { label: "Ghost Reference (NACA 0012)", data: [], borderColor: "#a855f7", borderDash: [5, 5], tension: 0.25, pointRadius: 0 }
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

    const spanwiseChart = new Chart(document.getElementById("spanwise-chart"), {
        type: "line",
        data: {
            labels: spanLabels,
            datasets: [
                { label: "Active Wing Spanwise Lift (Cl)", data: [], borderColor: "#00e5ff", backgroundColor: "rgba(0, 229, 255, 0.14)", fill: true, tension: 0.35 },
                { label: "Ideal Elliptical Distribution", data: [], borderColor: "#00ff9d", borderDash: [5, 5], tension: 0.35, pointRadius: 0 }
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

        const mach = velocity / speedOfSound;
        const machAngleDeg = mach >= 1.0 ? (Math.asin(1 / mach) * 180 / Math.PI).toFixed(1) + "°" : "Subsonic";
        const dynamicPressure = 0.5 * density * velocity * velocity;

        let waveDragCd = 0;
        if (mach >= 0.80 && mach < 1.0) {
            waveDragCd = 0.08 * Math.pow((mach - 0.80) / 0.20, 2);
        } else if (mach >= 1.0) {
            const safeMach = Math.max(1.05, mach);
            const beta = Math.sqrt(safeMach * safeMach - 1);
            const aoaRad = (angleOfAttack * Math.PI) / 180;
            waveDragCd = (4 * aoaRad * aoaRad + 0.025) / beta;
        }
        const effectiveCD = CD + waveDragCd;

        const lift = dynamicPressure * area * CL;
        const drag = dynamicPressure * area * effectiveCD;
        const ratio = lift / drag;
        currentLiftN = lift;
        currentDragN = drag;

        updateWorkingPrincipleHUD(lift, weight, ratio);

        const meanChord = 2.4;
        const reynolds = (density * velocity * meanChord) / fluidViscosity;
        updateBoundaryLayerLine(reynolds);

        const { peakCL } = computeAeroAtAngle(angleOfAttack, currentNacaCode, flapDeflection, mach);
        const vStall = Math.sqrt((2 * weight) / (density * area * Math.max(0.5, peakCL)));

        updateForceVectors(lift, drag, angleOfAttack);

        const statusEl = document.getElementById("flight-status-text");
        if (statusEl) {
            if (mach >= 1.0) {
                statusEl.textContent = `⚡ SUPERSONIC FLIGHT (Mach ${mach.toFixed(2)} | Cone ${machAngleDeg})`;
                statusEl.style.color = "#f59e0b";
            } else if (mach >= 0.80) {
                statusEl.textContent = `🌊 TRANSONIC WAVE DRAG RISE (Mach ${mach.toFixed(2)})`;
                statusEl.style.color = "#38bdf8";
            } else if (isStalled) {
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
        document.getElementById("mach-result").textContent = mach >= 1.0 ? `${mach.toFixed(3)} (μ=${machAngleDeg})` : mach.toFixed(3);

        const dynEl = document.getElementById("dyn-pressure-result");
        if (dynEl) {
            dynEl.textContent = dynamicPressure >= 1000
                ? `${(dynamicPressure / 1000).toFixed(2)} kPa`
                : `${dynamicPressure.toFixed(1)} Pa`;
        }

        const boomEl = document.getElementById("sonic-boom-result");
        if (boomEl) {
            if (mach >= 1.0) {
                const overpressurePa = 140 * Math.pow(mach * mach - 1, 0.25);
                const db = (20 * Math.log10(overpressurePa / 2e-5)).toFixed(0);
                boomEl.textContent = `💥 ${overpressurePa.toFixed(0)} Pa (${db} dB)`;
                boomEl.style.color = "#ff9e00";
            } else if (mach >= 0.80) {
                boomEl.textContent = "Transonic Buffet";
                boomEl.style.color = "#38bdf8";
            } else {
                boomEl.textContent = "Subsonic (Quiet)";
                boomEl.style.color = "#8292aa";
            }
        }

        const activeVelLabels = supersonicChartMode ? supersonicVelLabels : subsonicVelLabels;
        liftChart.data.labels = activeVelLabels;
        dragChart.data.labels = activeVelLabels;

        liftChart.data.datasets[0].data = activeVelLabels.map(v => {
            const mAtV = v / speedOfSound;
            const aero = computeAeroAtAngle(angleOfAttack, currentNacaCode, flapDeflection, mAtV);
            return 0.5 * density * v * v * area * aero.cl;
        });
        dragChart.data.datasets[0].data = activeVelLabels.map(v => {
            const mAtV = v / speedOfSound;
            const aero = computeAeroAtAngle(angleOfAttack, currentNacaCode, flapDeflection, mAtV);
            return 0.5 * density * v * v * area * aero.cd;
        });
        liftChart.update();
        dragChart.update();

        const clCurve = [];
        const activeDot = [];
        const ghostCurve = [];
        const polarPts = [];

        for (let a = -5; a <= 25; a += 1) {
            const pt = computeAeroAtAngle(a, currentNacaCode, flapDeflection, mach);
            clCurve.push(Number(pt.cl.toFixed(3)));
            activeDot.push(Math.abs(a - angleOfAttack) < 0.5 ? Number(CL.toFixed(3)) : null);
            polarPts.push({ x: Number(pt.cd.toFixed(4)), y: Number(pt.cl.toFixed(3)) });

            if (ghostEnabled) {
                const gpt = computeAeroAtAngle(a, "0012", 0, mach);
                ghostCurve.push(Number(gpt.cl.toFixed(3)));
            }
        }

        aoaPolarChart.data.datasets[0].data = clCurve;
        aoaPolarChart.data.datasets[1].data = activeDot;
        aoaPolarChart.data.datasets[2].data = ghostEnabled ? ghostCurve : [];
        aoaPolarChart.update();

        dragPolarChart.data.datasets[0].data = polarPts;
        dragPolarChart.data.datasets[1].data = [{ x: Number(effectiveCD.toFixed(4)), y: Number(CL.toFixed(3)) }];
        dragPolarChart.update();

        const actualSpanCl = [];
        const idealSpanCl = [];
        const tipRetention = wingletsEnabled ? 0.32 : 0.0;
        for (let s = -100; s <= 100; s += 10) {
            const eta = Math.abs(s) / 100;
            const elliptical = CL * 1.273 * Math.sqrt(Math.max(0, 1 - eta * eta));
            const taperLoad = CL * 1.22 * (1 - 0.42 * eta) * Math.sqrt(Math.max(tipRetention * 0.25, 1 - Math.pow(eta, wingletsEnabled ? 2.6 : 1.8)));
            idealSpanCl.push(Number(elliptical.toFixed(3)));
            actualSpanCl.push(Number(taperLoad.toFixed(3)));
        }
        spanwiseChart.data.datasets[0].data = actualSpanCl;
        spanwiseChart.data.datasets[1].data = idealSpanCl;
        spanwiseChart.update();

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
            csv += `Sweep Angle (deg),${sweepDeg}\n`;
            csv += `Winglets,${wingletsEnabled ? "Enabled" : "Disabled"}\n`;
            csv += `Ground Effect (h/b),${groundEffectEnabled ? groundHeightRatio : "Free Air"}\n`;
            csv += `Fluid Density (kg/m3),${density}\n`;
            csv += `Wing Area (m2),${area}\n`;
            csv += `CL,${CL}\nCD,${CD}\n\n`;
            csv += "Velocity (m/s),Lift (N),Drag (N),L/D Ratio\n";

            const exportVels = supersonicChartMode ? supersonicVelLabels : subsonicVelLabels;
            exportVels.forEach(v => {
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

    const calculateButton = document.getElementById("calculate-aero");
    if (calculateButton) calculateButton.addEventListener("click", calculateAerodynamics);

    ["air-density", "wing-area", "aircraft-weight", "lift-coefficient", "drag-coefficient"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("input", calculateAerodynamics);
    });

    // Initial boot
    syncAllVisuals();
}