import { Bounds, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { DirectionalLight, PerspectiveCamera, Vector3 } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { useDialogs } from '../lib/dialogs';
import { squareSnapshotFov, THUMBNAIL_SIZE } from '../thumbnails/camera';

function Model({ url }: { url: string }) {
  const geometry = useLoader(STLLoader, url);
  return (
    // STLs are usually Z-up; three.js is Y-up.
    <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]}>
      <meshStandardMaterial color="#9aa7b8" />
    </mesh>
  );
}

/**
 * A light that sits at the camera and points where it looks, so whichever
 * side the user turns the model to is lit, in the view and in a snapshot.
 */
function HeadLight() {
  const light = useRef<DirectionalLight>(null);
  useFrame(({ camera, controls }) => {
    const l = light.current;
    if (!l) return;
    l.position.copy(camera.position);
    const target = (controls as { target?: Vector3 } | null)?.target;
    if (target) l.target.position.copy(target);
    l.target.updateMatrixWorld();
  });
  return <directionalLight ref={light} intensity={1.1} />;
}

type Capture = () => Promise<Blob>;

/**
 * Lets the page take a square PNG of the view as it is now. It renders one
 * frame at Thumbnail size, copies it, and puts the canvas back in the same
 * task, so the view on screen never shows the square frame.
 */
function Snapshotter({ onReady }: { onReady: (capture: Capture | null) => void }) {
  const { gl, scene, camera, size } = useThree();
  useEffect(() => {
    onReady(
      () =>
        new Promise<Blob>((resolve, reject) => {
          const square = (camera as PerspectiveCamera).clone();
          square.aspect = 1;
          square.fov = squareSnapshotFov(square.fov, size.width / size.height);
          square.updateProjectionMatrix();
          const pixelRatio = gl.getPixelRatio();
          try {
            gl.setPixelRatio(1);
            gl.setSize(THUMBNAIL_SIZE, THUMBNAIL_SIZE, false);
            gl.render(scene, square);
            // toBlob copies the canvas now; encoding happens later.
            gl.domElement.toBlob((png) => (png ? resolve(png) : reject(new Error('Couldn’t capture the view'))));
          } finally {
            gl.setPixelRatio(pixelRatio);
            gl.setSize(size.width, size.height, false);
            gl.render(scene, camera);
          }
        }),
    );
    return () => onReady(null);
  }, [gl, scene, camera, size, onReady]);
  return null;
}

/** Interactive 3D view of one STL. With `thumbnail`, the view can become the STL's Thumbnail. */
export function StlViewer({
  url,
  thumbnail,
}: {
  url: string;
  thumbnail?: {
    /** Whether the STL has a Thumbnail now, so it can be reset. */
    exists: boolean;
    save: (png: Blob) => Promise<unknown>;
    reset: () => Promise<unknown>;
  };
}) {
  const capture = useRef<Capture | null>(null);
  const onReady = useCallback((c: Capture | null) => {
    capture.current = c;
  }, []);
  const dialogs = useDialogs();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), 2000);
    return () => clearTimeout(timer);
  }, [saved]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      setSaved(done);
    } catch (err) {
      await dialogs.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const snapshot = () =>
    run(async () => {
      if (!capture.current) throw new Error('The model hasn’t loaded yet');
      await thumbnail!.save(await capture.current());
    }, 'Thumbnail updated');

  const reset = async () => {
    const ok = await dialogs.confirm({
      title: 'Reset the thumbnail?',
      warnings: ['It will be rendered again from the standard angle.'],
      confirmLabel: 'Reset',
    });
    if (ok) await run(() => thumbnail!.reset(), 'Thumbnail reset');
  };

  return (
    <>
      <Canvas camera={{ position: [0, 0, 100], fov: 45 }}>
        <ambientLight intensity={0.5} />
        <directionalLight position={[50, 100, 50]} intensity={0.6} />
        <HeadLight />
        <Suspense fallback={null}>
          <Bounds fit clip observe margin={1.2}>
            <Model url={url} />
          </Bounds>
          <Snapshotter onReady={onReady} />
        </Suspense>
        <OrbitControls makeDefault />
      </Canvas>
      {thumbnail && (
        <div className="viewer-tools">
          {saved && (
            <span className="viewer-saved" role="status">
              {saved}
            </span>
          )}
          {thumbnail.exists && (
            <button type="button" disabled={busy} onClick={() => void reset()}>
              Reset thumbnail
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void snapshot()}
            title="Turn and zoom the model, then use what you see as its Thumbnail"
          >
            Use this view as thumbnail
          </button>
        </div>
      )}
    </>
  );
}
