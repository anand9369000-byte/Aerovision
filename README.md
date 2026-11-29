# ✈ AEROVISION — 3D Aerodynamics Simulator & Virtual Wind Tunnel

An interactive, browser-based 3D aerodynamics laboratory built with **Three.js** and **Chart.js** to visualize airfoil behavior, fluid flow, and real-time flight forces.

## Features
- **3D NACA 4-Digit Airfoil Morphing:** Procedurally generates and morphs 3D wings (`NACA 0012`, `2412`, `4415`, or custom 4-digit codes) with interactive trailing-edge flaps (`0°–30°`).
- **Live Wind Tunnel & Bernoulli Heatmap:** Visualizes low-pressure suction (cyan) and high-pressure zones (amber), dynamic upwash/downwash streamlines, and spiraling wingtip vortices.
- **Aerodynamic Stall Simulation:** Models post-stall flow separation past the critical angle of attack, triggering lift drop-off, drag spikes, and turbulent wake eddies.
- **Real-Time Physics Engine:** Calculates Lift ($L$), Drag ($D$), $L/D$ ratio, Stall Speed ($V_{\text{stall}}$), Reynolds Number ($Re$), and Mach Number across Sea Level, High-Altitude, Mars, and Underwater presets.

## Tech Stack
- **Frontend:** HTML5, CSS3, Vanilla JavaScript (ES6 Modules)
- **3D Engine:** Three.js (`OrbitControls`, `BufferGeometry`, `ArrowHelper`)
- **Data Visualization:** Chart.js

## How to Run Locally
1. Clone this repository:
   ```bash
   git clone [https://github.com/Anand/AEROVISION.git](https://github.com/Anand/AEROVISION.git)
