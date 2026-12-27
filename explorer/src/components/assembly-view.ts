import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export async function mountAssembly(canvas: HTMLCanvasElement, signal: AbortSignal) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  if (!gl) throw new Error("WebGL unavailable");
  const response = await fetch("/state-assembly.glb", { signal });
  if (!response.ok) throw new Error("Model unavailable");
  const { scene: model } = await new GLTFLoader().parseAsync(await response.arrayBuffer(), "");
  signal.throwIfAborted();
  const root = model.getObjectByName("State_Assembly") ?? model.children[0];
  const modules = root.children.filter(part => part.name.startsWith("Module_"));
  if (modules.length !== 27) throw new Error("Unexpected assembly");
  const materials = new Map<string, T.MeshStandardMaterial>();
  const geometries = new Set<T.BufferGeometry>();
  model.traverse(child => {
    if (child instanceof T.Mesh) {
      materials.set(child.material.name, child.material);
      geometries.add(child.geometry);
    }
  });
  const red = materials.get("Signal")!;
  const white = materials.get("Porcelain")!;
  if (!red || !white) throw new Error("Missing finishes");
  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-3.65, 3.65, 3.04, -3.04, .1, 40);
  camera.position.z = 12;
  const key = new T.DirectionalLight(0xfffaf1, 2.1);
  key.position.set(-4, 7, 4);
  const rim = new T.DirectionalLight(0xffffff, 1.1);
  rim.position.set(3, 4, -2);
  scene.add(model, key, rim, new T.HemisphereLight(0xffffff, 0xdedbd4, 1.55));
  const initial = modules.map(part => part.position.clone());
  const axes = [new T.Vector3(1,0,0), new T.Vector3(0,1,0), new T.Vector3(0,0,1)];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let layer = 0, yaw = -.63, pitch = .49, frame = 0;
  const draw = () => {
    model.rotation.set(pitch, yaw, 0, "XYZ");
    renderer.render(scene, camera);
  };
  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    draw();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  const select = (index: number) => {
    layer = index;
    modules.forEach(part => {
      const active = Math.abs(part.position.getComponent(layer)) < .01;
      part.traverse(child => {
        if (child instanceof T.Mesh && child.material.name !== "Graphite")
          child.material = active ? red : white;
      });
    });
    draw();
  };
  function orbit(dx: number, dy: number) {
    yaw += dx;
    pitch += dy;
    draw();
  }
  let finish: (() => void) | undefined;
  function turn(slice: boolean) {
    finish?.();
    const axis = axes[layer];
    const startYaw = yaw;
    const parts = modules.filter(p => Math.abs(p.position.dot(axis)) < .01)
      .map(p => ({ p, origin: p.position.clone(), rotation: p.quaternion.clone() }));
    const update = (t: number) => {
      const angle = t * Math.PI / 2;
      if (slice) {
        const q = new T.Quaternion().setFromAxisAngle(axis, angle);
        for (const {p, origin, rotation} of parts) {
          p.position.copy(origin).applyQuaternion(q);
          p.quaternion.copy(q).multiply(rotation);
        }
      } else yaw = startYaw + angle;
      draw();
    };
    finish = () => { cancelAnimationFrame(frame); update(1); finish = undefined; };
    const start = performance.now();
    function tick(now: number) {
      const t = Math.min(1, Math.max(0, (now - start) / 440));
      if (t === 1 || reduced.matches) return finish?.();
      update(t * t * (3 - 2 * t));
      frame = requestAnimationFrame(tick);
    }
    tick(start);
  }
  let pointer: number | undefined, x = 0, y = 0;
  canvas.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0) return;
    finish?.();
    canvas.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    x = e.clientX; y = e.clientY;
  }, {signal});
  canvas.addEventListener("pointermove", e => {
    if (pointer !== e.pointerId) return;
    const scale = 5 / canvas.clientWidth;
    orbit((e.clientX - x) * scale, (e.clientY - y) * scale);
    x = e.clientX; y = e.clientY;
  }, {signal});
  canvas.addEventListener("lostpointercapture", () => { pointer = undefined; }, {signal});
  function reset() {
    finish?.();
    yaw = -.63; pitch = .49;
    modules.forEach((p,i) => { p.position.copy(initial[i]); p.quaternion.identity(); });
    select(layer);
  }
  canvas.addEventListener("keydown", e => {
    if (!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home"].includes(e.key)) return;
    e.preventDefault();
    finish?.();
    if (e.key === "Home") return reset();
    const step = Math.PI / 12;
    orbit(e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0,
      e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0);
  }, {signal});
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    geometries.forEach(g => g.dispose());
    materials.forEach(m => m.dispose());
    renderer.dispose();
  }, {once:true});
  resize();
  return { turn, reset, select(index: number) { finish?.(); select(index); } };
}
