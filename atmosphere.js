// atmosphere.js — ISA Atmospheric Condition Solver & Aerodynamic Heating / TPS Simulator

const altSlider = document.getElementById("isa-alt-slider");
const tempOffsetSlider = document.getElementById("isa-temp-offset-slider");
const machSlider = document.getElementById("heat-mach-slider");
const tpsSelect = document.getElementById("tps-material-select");
const noseRadSlider = document.getElementById("nose-rad-slider");
const heatCanvas = document.getElementById("heating-wing-canvas");
const hCtx = heatCanvas ? heatCanvas.getContext("2d") : null;

const tpsLimitsC = {
    aluminum: { name: "2024-T3 Aluminum", maxC: 643 },
    titanium: { name: "Ti-6Al-4V Titanium", maxC: 800 },
    silica:   { name: "Shuttle Silica Tiles", maxC: 1260 },
    rcc:      { name: "Reinforced Carbon-Carbon", maxC: 1650 }
};

let latestISA = {
    density: 0.3639,
    speedOfSound: 295.07,
    viscosity: 0.00001422,
    tempK: 216.65,
    tempC: -56.5,
    pressureKPa: 22.63,
    densityAltM: 11000
};

let heatAnimPhase = 0;

function computeISA(altM, deltaTempC) {
    const g = 9.80665;
    const R = 287.05;
    const gamma = 1.4;
    const T0 = 288.15;
    const P0 = 101325;
    const L = 0.0065;

    let T_std, P;
    if (altM <= 11000) {
        T_std = T0 - L * altM;
        P = P0 * Math.pow(T_std / T0, g / (R * L));
    } else if (altM <= 20000) {
        const T11 = T0 - L * 11000;
        const P11 = P0 * Math.pow(T11 / T0, g / (R * L));
        T_std = T11;
        P = P11 * Math.exp((-g * (altM - 11000)) / (R * T11));
    } else {
        // Upper Stratosphere slight warming (+1 K/km above 20 km)
        const T11 = T0 - L * 11000;
        const P20 = P0 * Math.pow(T11 / T0, g / (R * L)) * Math.exp((-g * 9000) / (R * T11));
        T_std = T11 + 0.001 * (altM - 20000);
        P = P20 * Math.pow(T_std / T11, -g / (R * 0.001));
    }

    const T_actual = Math.max(180, T_std + deltaTempC);
    const density = P / (R * T_actual);
    const speedOfSound = Math.sqrt(gamma * R * T_actual);
    const viscosity = 1.458e-6 * Math.pow(T_actual, 1.5) / (T_actual + 110.4);
    const densityAltM = Math.round(altM + 36.5 * deltaTempC);

    return {
        density,
        speedOfSound,
        viscosity,
        tempK: T_actual,
        tempC: T_actual - 273.15,
        pressureKPa: P / 1000,
        densityAltM
    };
}

function updateAtmosphereAndHeating() {
    if (!altSlider || !tempOffsetSlider || !machSlider) return;

    const altM = Number(altSlider.value);
    const deltaT = Number(tempOffsetSlider.value);
    latestISA = computeISA(altM, deltaT);

    const altLabel = altM === 0
        ? "0 m (Sea Level)"
        : altM >= 11000
            ? `${altM.toLocaleString()} m (Stratosphere)`
            : `${altM.toLocaleString()} m (Troposphere)`;

    document.getElementById("isa-alt-val").textContent = altLabel;
    document.getElementById("isa-temp-offset-val").textContent = `${deltaT >= 0 ? "+" : ""}${deltaT}°C`;
    document.getElementById("isa-density-out").innerHTML = `${latestISA.density.toFixed(3)} <small>kg/m³</small>`;
    document.getElementById("isa-sos-out").innerHTML = `${latestISA.speedOfSound.toFixed(1)} <small>m/s</small>`;
    document.getElementById("isa-tp-out").textContent = `${latestISA.tempC.toFixed(1)}°C | ${latestISA.pressureKPa.toFixed(1)} kPa`;
    document.getElementById("isa-dalt-out").innerHTML = `${latestISA.densityAltM.toLocaleString()} <small>m</small>`;

    // Aerodynamic Heating Calculations
    const mach = Number(machSlider.value);
    const velocity = mach * latestISA.speedOfSound;
    const noseRadius = Number(noseRadSlider?.value || 0.15);
    const matKey = tpsSelect?.value || "titanium";
    const matInfo = tpsLimitsC[matKey] || tpsLimitsC.titanium;

    document.getElementById("heat-mach-val").textContent = `Mach ${mach.toFixed(1)} (${Math.round(velocity)} m/s)`;
    if (document.getElementById("nose-rad-val")) {
        document.getElementById("nose-rad-val").textContent = `${noseRadius.toFixed(2)} m`;
    }

    // Stagnation Temperature: T0 = T_inf * (1 + (gamma - 1)/2 * M^2), with real-gas dissociation damping at extreme Mach
    const gamma = 1.4;
    const idealT0_K = latestISA.tempK * (1 + 0.5 * (gamma - 1) * mach * mach);
    const effectiveT0_K = mach > 5.0
        ? latestISA.tempK + (idealT0_K - latestISA.tempK) * (1 - 0.035 * (mach - 5.0))
        : idealT0_K;
    const stagnationC = effectiveT0_K - 273.15;

    // Sutton-Graves convective stagnation heat flux approximation (kW/m^2)
    const kSG = 1.7415e-4;
    const heatFluxKW = (kSG * Math.sqrt(latestISA.density / Math.max(0.02, noseRadius)) * Math.pow(velocity, 3)) / 1000;

    const t0El = document.getElementById("heat-t0-out");
    const fluxEl = document.getElementById("heat-flux-out");
    const statusEl = document.getElementById("heat-status-out");

    if (t0El) {
        t0El.textContent = `${Math.round(stagnationC)}°C (${Math.round(effectiveT0_K)} K)`;
        t0El.style.color = stagnationC > matInfo.maxC ? "#ff4d4d" : stagnationC > matInfo.maxC * 0.75 ? "#ffb84d" : "#00e5ff";
    }
    if (fluxEl) {
        fluxEl.textContent = heatFluxKW >= 1000
            ? `${(heatFluxKW / 1000).toFixed(2)} MW/m²`
            : `${heatFluxKW.toFixed(1)} kW/m²`;
    }
    if (statusEl) {
        if (stagnationC > matInfo.maxC) {
            statusEl.textContent = `🔥 MELTING! (> ${matInfo.maxC}°C Limit)`;
            statusEl.style.color = "#ff4d4d";
        } else if (stagnationC > matInfo.maxC * 0.75) {
            statusEl.textContent = `⚠️ HIGH THERMAL LOAD (${Math.round((stagnationC / matInfo.maxC) * 100)}%)`;
            statusEl.style.color = "#ffb84d";
        } else {
            statusEl.textContent = `✅ SAFE (${Math.round(Math.max(0, (stagnationC / matInfo.maxC) * 100))}% of Limit)`;
            statusEl.style.color = "#00ff9d";
        }
    }

    drawThermalAirfoil(mach, stagnationC, matInfo.maxC);
}

function drawThermalAirfoil(mach, stagnationC, maxLimitC) {
    if (!hCtx || !heatCanvas) return;
    const w = heatCanvas.width;
    const h = heatCanvas.height;
    hCtx.clearRect(0, 0, w, h);

    // Background grid
    hCtx.strokeStyle = "#112238";
    hCtx.lineWidth = 1;
    for (let x = 35; x < w; x += 35) {
        hCtx.beginPath(); hCtx.moveTo(x, 0); hCtx.lineTo(x, h); hCtx.stroke();
    }
    for (let y = 35; y < h; y += 35) {
        hCtx.beginPath(); hCtx.moveTo(0, y); hCtx.lineTo(w, y); hCtx.stroke();
    }

    const noseX = 115;
    const centerY = h * 0.54;
    const chordPx = 240;

    // 1. Bow Shock / Plasma Sheath when Supersonic/Hypersonic (Mach >= 1.0)
    if (mach >= 1.0) {
        const shockAngle = Math.asin(1 / mach);
        const standoff = Math.max(8, 26 / Math.sqrt(mach));
        const heatRatio = Math.min(1, Math.max(0, stagnationC / 1400));

        const shockGrad = hCtx.createLinearGradient(noseX - standoff, centerY, noseX + chordPx, centerY);
        shockGrad.addColorStop(0, heatRatio > 0.45 ? "rgba(255, 90, 20, 0.75)" : "rgba(0, 229, 255, 0.65)");
        shockGrad.addColorStop(0.5, heatRatio > 0.45 ? "rgba(255, 165, 0, 0.28)" : "rgba(0, 180, 255, 0.22)");
        shockGrad.addColorStop(1, "rgba(0, 229, 255, 0.0)");

        hCtx.strokeStyle = shockGrad;
        hCtx.lineWidth = 4 + heatRatio * 4;
        hCtx.beginPath();
        const spreadY = Math.tan(shockAngle) * (chordPx + 50);
        hCtx.moveTo(noseX + chordPx + 35, centerY - spreadY);
        hCtx.quadraticCurveTo(noseX - standoff * 1.6, centerY, noseX + chordPx + 35, centerY + spreadY);
        hCtx.stroke();
    }

    // 2. Leading-Edge Thermal Glow Halo
    const glowIntensity = Math.min(1, Math.max(0, (stagnationC - 40) / 1100));
    if (glowIntensity > 0.03) {
        const halo = hCtx.createRadialGradient(noseX + 8, centerY, 4, noseX + 18, centerY, 55 + glowIntensity * 35);
        halo.addColorStop(0, `rgba(255, 240, 180, ${0.85 * glowIntensity})`);
        halo.addColorStop(0.35, `rgba(255, 85, 0, ${0.65 * glowIntensity})`);
        halo.addColorStop(1, "rgba(255, 0, 0, 0)");
        hCtx.fillStyle = halo;
        hCtx.beginPath();
        hCtx.arc(noseX + 12, centerY, 85, 0, Math.PI * 2);
        hCtx.fill();
    }

    // 3. Airfoil Body with Chordwise Thermal Gradient (Hot Nose -> Cooler Trailing Edge)
    const bodyGrad = hCtx.createLinearGradient(noseX, centerY, noseX + chordPx, centerY);
    if (stagnationC > maxLimitC) {
        bodyGrad.addColorStop(0, "#ffffff");
        bodyGrad.addColorStop(0.25, "#ff3b1f");
        bodyGrad.addColorStop(1, "#5c1616");
    } else if (glowIntensity > 0.35) {
        bodyGrad.addColorStop(0, "#ffd166");
        bodyGrad.addColorStop(0.3, "#ff6b2b");
        bodyGrad.addColorStop(1, "#1e3a5f");
    } else {
        bodyGrad.addColorStop(0, "#38bdf8");
        bodyGrad.addColorStop(1, "#132945");
    }

    hCtx.fillStyle = bodyGrad;
    hCtx.strokeStyle = stagnationC > maxLimitC ? "#ff4d4d" : "#7ceeff";
    hCtx.lineWidth = 2;

    hCtx.beginPath();
    for (let i = 0; i <= 50; i++) {
        const xc = i / 50;
        const yt = 5 * 0.12 * (0.2969 * Math.sqrt(xc) - 0.126 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1015 * xc * xc * xc * xc);
        const px = noseX + xc * chordPx;
        const py = centerY - yt * chordPx;
        if (i === 0) hCtx.moveTo(px, py);
        else hCtx.lineTo(px, py);
    }
    for (let i = 50; i >= 0; i--) {
        const xc = i / 50;
        const yt = 5 * 0.12 * (0.2969 * Math.sqrt(xc) - 0.126 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1015 * xc * xc * xc * xc);
        hCtx.lineTo(noseX + xc * chordPx, centerY + yt * chordPx);
    }
    hCtx.closePath();
    hCtx.fill();
    hCtx.stroke();

    // Animated incoming hypersonic streamlines
    heatAnimPhase = (heatAnimPhase + 0.04 * Math.min(4, mach)) % 1;
    hCtx.strokeStyle = mach >= 3 ? "rgba(255, 180, 90, 0.55)" : "rgba(0, 229, 255, 0.45)";
    hCtx.lineWidth = 1.5;
    [-42, -20, 20, 42].forEach(offsetY => {
        const startX = 10 + heatAnimPhase * 28;
        hCtx.beginPath();
        hCtx.moveTo(startX, centerY + offsetY);
        hCtx.lineTo(startX + 45, centerY + offsetY);
        hCtx.stroke();
    });

    // Labels
    hCtx.fillStyle = "#e8effa";
    hCtx.font = "bold 11px sans-serif";
    hCtx.fillText(`Stagnation Nose: ${Math.round(stagnationC)}°C`, noseX - 18, 22);
    hCtx.fillStyle = "#8292aa";
    hCtx.font = "11px sans-serif";
    hCtx.fillText(mach >= 5 ? "REGIME: HYPERSONIC PLASMA SHEATH" : mach >= 1 ? "REGIME: SUPERSONIC COMPRESSION" : "REGIME: SUBSONIC", 14, h - 12);
}

// Altitude & Mach Preset Buttons
document.querySelectorAll(".alt-preset-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".alt-preset-btn").forEach(b => b.classList.remove("active-preset"));
        btn.classList.add("active-preset");
        if (altSlider) altSlider.value = btn.dataset.alt;
        if (machSlider) machSlider.value = btn.dataset.mach;
        updateAtmosphereAndHeating();
    });
});

// Sync ISA Atmosphere & Mach Velocity directly into the 3D Wing Laboratory
const syncIsaBtn = document.getElementById("sync-isa-to-lab-btn");
if (syncIsaBtn) {
    syncIsaBtn.addEventListener("click", () => {
        const densityInput = document.getElementById("air-density");
        if (densityInput) {
            densityInput.value = latestISA.density.toFixed(3);
            densityInput.dispatchEvent(new Event("input"));
        }
        const mach = Number(machSlider?.value || 2.0);
        const targetSpeed = Math.min(900, Math.round(mach * latestISA.speedOfSound));
        const speedSlider = document.getElementById("wind-speed");
        if (speedSlider) {
            speedSlider.value = targetSpeed;
            speedSlider.dispatchEvent(new Event("input"));
        }
        const labLink = document.querySelector('.nav-link[data-page="laboratory"]');
        if (labLink) labLink.click();
    });
}

[altSlider, tempOffsetSlider, machSlider, noseRadSlider].forEach(el => el?.addEventListener("input", updateAtmosphereAndHeating));
tpsSelect?.addEventListener("change", updateAtmosphereAndHeating);

// Initial boot
updateAtmosphereAndHeating();