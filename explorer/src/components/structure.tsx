"use client";

import { useEffect, useRef, useState } from "react";
import type { mountAssembly } from "./assembly-view";

type Point = [number, number, number];
const layers = [
  { name: "Transactions", description: "A signature authorizes a transfer. A sequence number prevents it from being replayed. Next: check and update balances.", short: "Authorize a transfer" },
  { name: "Execution", description: "The node checks the transfer and updates balances. If a check fails, it keeps the previous state. Next: record the result.", short: "Update the balances" },
  { name: "Commitment", description: "A block records fingerprints of its transfers and resulting state. Proof-of-Work checks its header against the chain’s target.", short: "Record the result" },
];

function project([x, y, z]: Point, rotation: number): [number, number] {
  const angle = (36 + rotation * 90) * Math.PI / 180;
  const a = x * Math.cos(angle) - z * Math.sin(angle);
  const b = x * Math.sin(angle) + z * Math.cos(angle);
  return [300 + a * 69, 252 + b * 31 - y * 73];
}

function faces(rotation: number, layer: number) {
  const result: { key: string; points: string; fill: string; depth: number }[] = [];
  const side = .88;
  const normals: Point[] = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
  const angle = (36 + rotation * 90) * Math.PI / 180;
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    const center: Point = [x * 1.14, y * 1.14, z * 1.14];
    const selected = center[layer] === 0;
    normals.forEach(([nx, ny, nz], face) => {
      const view = nx * Math.sin(angle) + nz * Math.cos(angle);
      if (!ny && view < 0) return;
      const corners: Point[] = ny ? [[-1,1,-1],[1,1,-1],[1,1,1],[-1,1,1]] : nx ? [[nx,-1,-1],[nx,-1,1],[nx,1,1],[nx,1,-1]] : [[-1,-1,nz],[1,-1,nz],[1,1,nz],[-1,1,nz]];
      const points = corners.map(p => project(p.map((v, i) => center[i] + v * side / 2) as Point, rotation).map(v => v.toFixed(2)).join(",")).join(" ");
      result.push({ key: `${x}${y}${z}${face}`, points, fill: selected ? (ny ? "#ef6156" : nx ? "#b72c28" : "#E13B35") : (ny ? "#F5F4F0" : nx ? "#bdbcb6" : "#deddd7"), depth: center[0] * Math.sin(angle) + center[2] * Math.cos(angle) - center[1] * .1 });
    });
  }
  return result.sort((a, b) => a.depth - b.depth);
}

export function Structure() {
  const [rotation, setRotation] = useState(0);
  const [layer, setLayer] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<Awaited<ReturnType<typeof mountAssembly>>>();
  useEffect(() => {
    const element = canvas.current!;
    const controller = new AbortController();
    const fallback = () => { controller.abort(); setView(undefined); };
    element.addEventListener("webglcontextlost", fallback, { signal: controller.signal });
    import("./assembly-view").then(async ({mountAssembly}) => {
      controller.signal.throwIfAborted();
      const model = await mountAssembly(element, controller.signal);
      if (!controller.signal.aborted) setView(model);
    }).catch(() => { if (!controller.signal.aborted) fallback(); });
    return () => controller.abort();
  }, []);
  useEffect(() => { view?.select(layer); }, [view, layer]);
  return <div className="structure">
    <div className="structure-heading"><span>STATE ASSEMBLY</span><span>{view ? "DRAG TO ROTATE" : "CONCEPTUAL MODEL"}</span></div>
    <div className="structure-stage">
      <div className="model-frame">
      <svg className="structure-svg" viewBox="0 0 600 500" role="img" aria-labelledby="structure-title structure-description">
        <title id="structure-title">A cube assembled from interconnected parts</title>
        <desc id="structure-description">An abstract geometric model of blockchain structure. The red plane highlights {layers[layer].name.toLowerCase()}. This is an explanatory model, not network data.</desc>
        <g className="construction-lines" fill="none" stroke="currentColor" strokeWidth=".7">
          <path d="M300 24V474 M40 252H560 M88 400L512 104 M88 104L512 400" />
          <circle cx="300" cy="252" r="212" strokeDasharray="2 7" />
          <path d="M290 24h20 M290 474h20 M40 242v20 M560 242v20" />
        </g>
        {!view && <g className="cube-faces" stroke="#111111" strokeWidth="1.2" strokeLinejoin="round">
          {faces(rotation, layer).map(face => <polygon key={face.key} points={face.points} fill={face.fill} />)}
        </g>}
        <g className="axis-labels"><text x="305" y="20">Y</text><text x="570" y="256">X</text><text x="516" y="100">Z</text></g>
      </svg>
      <canvas ref={canvas} className="assembly-canvas" data-ready={!!view} tabIndex={view ? 0 : -1}
        aria-hidden={!view} aria-label="3D cube. Drag or use arrow keys to rotate. Home resets the view." />
      </div>
      <div className="model-tools">
      <button type="button" className="rotate-button" onClick={() => view ? view.turn(false) : setRotation(r => (r + 1) % 4)} aria-label="Rotate structure 90 degrees">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M19 8a8 8 0 1 0 1 8M19 3v5h-5" /></svg>
        Rotate structure
      </button>
      {view && <>
        <button type="button" onClick={() => view.turn(true)}>Turn red layer</button>
        <button type="button" onClick={view.reset}>Reset view</button>
      </>}
      </div>
    </div>
    <div className="layer-controls" role="group" aria-label="Inspect a protocol layer">
      {layers.map((item, index) => <button type="button" key={item.name} aria-pressed={index === layer} onClick={() => setLayer(index)}><span className="layer-marker" aria-hidden="true" />{item.name}</button>)}
    </div>
    <div className="layer-description" aria-live="polite" aria-atomic="true"><span className="layer-caption"><span className="stage-number">{layer + 1} / 3</span>{layers[layer].short}</span><p>{layers[layer].description}</p></div>
    <noscript><style>{`.rotate-button,.layer-controls,.structure-heading span:last-child{display:none}`}</style><p className="no-script-note">Static model. Enable JavaScript to rotate the structure and explore all three stages, or read the protocol for details.</p></noscript>
  </div>;
}
