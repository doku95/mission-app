# MissionApp

A lightweight Angular + Node.js application for project process analysis.  
The app ingests activity CSV data and an adjacency matrix, computes process graph metrics, and visualizes them with responsive, interactive charts (powered by ECharts) and a custom Gantt view.

---

## Features
- **CSV Uploads** for activities & adjacency matrices.
- **Graph Analysis** (duration, degrees, violations, cycles).
- **Interactive Charts** (duration distribution, degree distribution, violation trends).
- **Custom Gantt Chart** with PNG export.
- **Filtering & Search** (by duration, degree, month, or violations).
- **Light/Dark Theme** toggle.
- **Node.js API** for dataset storage and retrieval.

---

## Setup & Installation

### Prerequisites
- [Node.js](https://nodejs.org/) >= 18.x
- npm or yarn

### Frontend (Angular)
```bash
# install dependencies
npm install

# run dev server
npm start

# build for production
npm run build
````

The frontend will run at: [http://localhost:4200](http://localhost:4200)

### Backend (Node.js API)

```bash
cd server
npm install
npm start
```

The API will run at: [http://localhost:3000](http://localhost:3000)

---

## Project Structure

```
mission-app/
├── src/                # Angular frontend
│   ├── app/            # Components & utilities
│   └── assets/         # Static assets
├── server/             # Node.js backend
├── package.json
├── README.md
```

---

## REST API Endpoints

* `GET /health` → Simple health check
* `POST /upload` → Store dataset + analysis results
* `GET /summary` → Return summary stats (activities, violations, cycles, etc.)
* `GET /violation-rate` → Returns monthly violation rate = violations / activities started
* `GET /violations-by-month` → Returns total violations per month
* `GET /degree-hist` → Returns histogram of total degree (in + out) per activity.
* `GET /duration-hist` → Returns histogram of durations, grouped by bin size (default 5 days)

---

## Known Limitations

* `summary` endpoint currently returns the **latest uploaded run** only.
* `history/<runId>` endpoint is stubbed and not implemented.
* Client assumes a local backend running at `http://localhost:3000`.

---

## Notes

* All charts are **responsive** and adjust for smaller screens (grid layout).
* PNG export ensures proper theme colors for both light & dark modes.
* Code is commented to highlight core logic and challenge tasks.

---

AI Stretch Goal

Example Prompt
You are my coding assistant. I am building an Angular + Node.js app for project management visualization.
I need:
1. A responsive Gantt chart in Angular that can export to PNG (with proper colors in light/dark themes).
2. A set of ECharts visualizations (duration histogram, degree histogram, violation rate over time).
3. A simple Node.js REST API that stores uploaded datasets and exposes chart-ready endpoints like
   /violation-rate, /violations-by-month, /degree-hist, /duration-hist.

Please generate production-ready code with:
- Angular signals + computed properties
- Modular, reusable chart components
- REST API with Express, CORS, and JSON responses
- Export/download utilities for JSON, CSV, and PNG

Reflection

I used AI to accelerate repetitive boilerplate and to experiment with visualization strategies. All architectural decisions, debugging, and final integration were mine — AI acted as a productivity tool, not a replacement for my own reasoning.

---

## Author

Developed by **Haris Psallidopoulos**