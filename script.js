// AEROVISION - Stage 1 Dashboard & Workspace Controller

// Navigation system
const navigationLinks = document.querySelectorAll(".nav-link");
const pages = document.querySelectorAll(".page");
const pageTitle = document.getElementById("page-title");

const pageNames = {
    dashboard: "Simulation Dashboard",
    laboratory: "3D Wing Laboratory",
    windtunnel: "Virtual Wind Tunnel",
    physics: "Aerodynamics Physics Engine",
    performance: "Performance Analytics"
};

const wingViewer = document.querySelector(".wing-viewer");
const wingContainer = document.getElementById("wing-3d-container");
const windControls = document.querySelector(".wind-controls");
const windtunnelStage = document.getElementById("windtunnel-stage");
const physicsPanel = document.querySelector(".physics-panel");
const physicsStage = document.getElementById("physics-stage");
const graphsSection = document.querySelector(".graphs-section");
const performanceStage = document.getElementById("performance-stage");

function syncPerformanceCards() {
    const liftVal = document.getElementById("lift-result");
    const dragVal = document.getElementById("drag-result");
    const ldVal = document.getElementById("ld-result");

    const perfLift = document.getElementById("perf-lift");
    const perfDrag = document.getElementById("perf-drag");
    const perfLd = document.getElementById("perf-ld");

    if (liftVal && perfLift) perfLift.textContent = liftVal.textContent;
    if (dragVal && perfDrag) perfDrag.textContent = dragVal.textContent;
    if (ldVal && perfLd) perfLd.textContent = ldVal.textContent;
}

navigationLinks.forEach(link => {

    link.addEventListener("click", function(event) {

        event.preventDefault();

        const selectedPage = this.dataset.page;

        navigationLinks.forEach(item => {
            item.classList.remove("active");
        });

        this.classList.add("active");

        pages.forEach(page => {
            page.classList.remove("active-page");
        });

        document.getElementById(selectedPage)
            .classList.add("active-page");

        pageTitle.textContent = pageNames[selectedPage];

        // Move components to the active page
        if (selectedPage === "windtunnel" && windtunnelStage && wingContainer && windControls) {
            windtunnelStage.appendChild(wingContainer);
            windtunnelStage.appendChild(windControls);
        } else if (selectedPage === "physics" && physicsStage && physicsPanel) {
            if (graphsSection) physicsPanel.appendChild(graphsSection);
            physicsStage.appendChild(physicsPanel);
        } else if (selectedPage === "performance" && performanceStage && graphsSection) {
            performanceStage.appendChild(graphsSection);
            syncPerformanceCards();
        } else if (selectedPage === "laboratory" && wingViewer) {
            if (wingContainer && windControls) {
                wingViewer.prepend(windControls);
                wingViewer.prepend(wingContainer);
            }
            if (physicsPanel) {
                if (graphsSection) physicsPanel.appendChild(graphsSection);
                wingViewer.appendChild(physicsPanel);
            }
        }

    });

});

// Dashboard demonstration chart
const chartCanvas = document.getElementById("performanceChart");

if (chartCanvas && typeof Chart !== "undefined") {

    new Chart(chartCanvas, {

        type: "line",

        data: {

            labels: ["0°", "4°", "8°", "12°", "16° (Stall)", "20°", "24°"],

            datasets: [{

                label: "NACA 0012 Lift Coefficient (CL) with Stall",

                data: [0, 0.44, 0.88, 1.32, 1.75, 1.19, 0.63],

                borderColor: "#36d9e8",

                backgroundColor: "rgba(54,217,232,0.12)",

                fill: true,

                tension: 0.35

            }]

        },

        options: {

            responsive: true,

            plugins: {

                legend: {

                    labels: {

                        color: "#e8effa"

                    }

                }

            },

            scales: {

                x: {

                    ticks: { color: "#8292aa" },

                    grid: { color: "#223149" }

                },

                y: {

                    ticks: { color: "#8292aa" },

                    grid: { color: "#223149" }

                }

            }

        }

    });

}

// Interactive Dashboard Controls (Synced with 3D Wing Lab & Physics Engine)
const dashWindSlider = document.getElementById("dash-wind-slider");
const dashWindVal = document.getElementById("dash-wind-val");
const dashAoaSlider = document.getElementById("dash-aoa-slider");
const dashAoaVal = document.getElementById("dash-aoa-val");
const dashDensitySlider = document.getElementById("dash-density-slider");
const dashDensityVal = document.getElementById("dash-density-val");

if (dashWindSlider && dashWindVal) {
    dashWindSlider.addEventListener("input", function() {
        dashWindVal.textContent = parseFloat(this.value).toFixed(1) + " m/s";
        const mainWindSlider = document.getElementById("wind-speed");
        if (mainWindSlider) {
            mainWindSlider.value = this.value;
            mainWindSlider.dispatchEvent(new Event("input"));
        }
        syncPerformanceCards();
    });
}

if (dashAoaSlider && dashAoaVal) {
    dashAoaSlider.addEventListener("input", function() {
        dashAoaVal.textContent = parseFloat(this.value).toFixed(1) + "°";
        const mainAoaSlider = document.getElementById("aoa-slider");
        if (mainAoaSlider) {
            mainAoaSlider.value = this.value;
            mainAoaSlider.dispatchEvent(new Event("input"));
        }
        syncPerformanceCards();
    });
}

if (dashDensitySlider && dashDensityVal) {
    dashDensitySlider.addEventListener("input", function() {
        dashDensityVal.textContent = parseFloat(this.value).toFixed(3) + " kg/m³";
        const mainDensityInput = document.getElementById("air-density");
        if (mainDensityInput) {
            mainDensityInput.value = this.value;
            mainDensityInput.dispatchEvent(new Event("input"));
        }
        syncPerformanceCards();
    });
}

// Keep Dashboard sliders synced when 3D Wing Lab sliders are adjusted directly
const mainWindSliderRef = document.getElementById("wind-speed");
if (mainWindSliderRef && dashWindSlider && dashWindVal) {
    mainWindSliderRef.addEventListener("input", function() {
        dashWindSlider.value = this.value;
        dashWindVal.textContent = parseFloat(this.value).toFixed(1) + " m/s";
        syncPerformanceCards();
    });
}

const mainAoaSliderRef = document.getElementById("aoa-slider");
if (mainAoaSliderRef && dashAoaSlider && dashAoaVal) {
    mainAoaSliderRef.addEventListener("input", function() {
        dashAoaSlider.value = this.value;
        dashAoaVal.textContent = parseFloat(this.value).toFixed(1) + "°";
        syncPerformanceCards();
    });
}

// Initialize Simulation button opens the 3D Wing Laboratory
const startBtn = document.getElementById("start-button");
if (startBtn) {
    startBtn.addEventListener("click", function() {
        const labLink = document.querySelector('.nav-link[data-page="laboratory"]');
        if (labLink) labLink.click();
    });
}

// Stage 9: Wing Profile Comparison
const wingProfiles = {
    naca0012: { name: "NACA 0012", cl: 0.55, cd: 0.015 },
    naca2412: { name: "NACA 2412", cl: 0.80, cd: 0.040 },
    naca4415: { name: "NACA 4415", cl: 1.10, cd: 0.035 },
    thin:     { name: "Thin Airfoil", cl: 0.45, cd: 0.012 }
};

const profileSelect = document.getElementById("wing-profile-select");
const applyProfileBtn = document.getElementById("apply-profile-btn");

if (applyProfileBtn && profileSelect) {
    applyProfileBtn.addEventListener("click", function() {
        const selectedKey = profileSelect.value;
        const profile = wingProfiles[selectedKey];

        if (!profile) return;

        const clInput = document.getElementById("lift-coefficient");
        const cdInput = document.getElementById("drag-coefficient");
        const calcBtn = document.getElementById("calculate-aero");

        if (clInput) clInput.value = profile.cl;
        if (cdInput) cdInput.value = profile.cd;

        // Trigger the existing calculator so results and graphs update
        if (calcBtn) calcBtn.click();

        // Update the Performance page stat cards immediately
        syncPerformanceCards();
    });
}

console.log("AEROVISION Stage 1 loaded successfully.");