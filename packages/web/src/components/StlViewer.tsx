import { Bounds, OrbitControls } from '@react-three/drei';
import { Canvas, useLoader } from '@react-three/fiber';
import { Suspense } from 'react';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

function Model({ url }: { url: string }) {
  const geometry = useLoader(STLLoader, url);
  return (
    // STLs are usually Z-up; three.js is Y-up.
    <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]}>
      <meshStandardMaterial color="#9aa7b8" />
    </mesh>
  );
}

/** Interactive 3D view of one STL. */
export function StlViewer({ url }: { url: string }) {
  return (
    <Canvas camera={{ position: [0, 0, 100], fov: 45 }}>
      <ambientLight intensity={0.6} />
      <directionalLight position={[50, 100, 50]} intensity={1.2} />
      <Suspense fallback={null}>
        <Bounds fit clip observe margin={1.2}>
          <Model url={url} />
        </Bounds>
      </Suspense>
      <OrbitControls makeDefault />
    </Canvas>
  );
}
