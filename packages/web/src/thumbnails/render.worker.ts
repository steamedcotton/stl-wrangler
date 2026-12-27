import {
  AmbientLight,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { FOV, THUMBNAIL_SIZE, VIEW_DIRECTION, fitDistance } from './camera';

// Renders one STL at a time into an OffscreenCanvas, off the main thread, so
// large meshes don't freeze the page. See CLAUDE.md: thumbnails are rendered
// in the browser, never on the server.

export interface RenderRequest {
  id: number;
  url: string;
}
export type RenderResponse = { id: number; png: Blob } | { id: number; error: string };

const canvas = new OffscreenCanvas(THUMBNAIL_SIZE, THUMBNAIL_SIZE);
let renderer: WebGLRenderer | undefined;

function getRenderer(): WebGLRenderer {
  if (!renderer) {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, false);
  }
  return renderer;
}

async function render(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const geometry = new STLLoader().parse(await res.arrayBuffer());
  const material = new MeshStandardMaterial({ color: '#9aa7b8', roughness: 0.55, metalness: 0.1 });
  try {
    // STLs are usually Z-up; three.js is Y-up.
    geometry.rotateX(-Math.PI / 2);
    geometry.center();
    geometry.computeBoundingSphere();
    const radius = geometry.boundingSphere?.radius || 1;

    const direction = new Vector3(...VIEW_DIRECTION);
    const camera = new PerspectiveCamera(FOV, 1, radius / 100, radius * 100);
    camera.position.copy(direction).multiplyScalar(fitDistance(radius));
    camera.lookAt(0, 0, 0);

    const key = new DirectionalLight('#ffffff', 2.2);
    key.position.copy(camera.position).add(new Vector3(radius, radius * 2, 0));
    const rim = new DirectionalLight('#c8d4ff', 0.8);
    rim.position.set(-radius * 2, radius, -radius * 2);

    const scene = new Scene();
    scene.add(
      new Mesh(geometry, material),
      new AmbientLight('#ffffff', 0.35),
      new HemisphereLight('#ffffff', '#445', 0.8),
      key,
      rim,
    );
    getRenderer().render(scene, camera);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    geometry.dispose();
    material.dispose();
  }
}

self.onmessage = async (e: MessageEvent<RenderRequest>) => {
  const { id, url } = e.data;
  let response: RenderResponse;
  try {
    response = { id, png: await render(url) };
  } catch (err) {
    response = { id, error: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(response);
};
