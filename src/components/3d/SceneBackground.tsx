"use client";

import { useSyncExternalStore } from "react";
import { Canvas } from "@react-three/fiber";
import { Preload } from "@react-three/drei";
import { Particles } from "./Particles";

const subscribeClient = () => () => {};
const getIsClient = () => true;
const getServerIsClient = () => false;

const subscribeReducedMotion = (callback: () => void) => {
  const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  mediaQuery.addEventListener("change", callback);
  return () => mediaQuery.removeEventListener("change", callback);
};
const getReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const getServerReducedMotion = () => false;

export function SceneBackground() {
  const isClient = useSyncExternalStore(subscribeClient, getIsClient, getServerIsClient);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotion,
    getServerReducedMotion
  );

  if (!isClient) return null;

  return (
    <div className="fixed inset-0 z-0 pointer-events-none bg-[#050507]">
      <Canvas
        camera={{ position: [0, 0, 15], fov: 50 }}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
        dpr={[1, 2]}
      >
        <Particles reducedMotion={reducedMotion} />
        <Preload all />
      </Canvas>
    </div>
  );
}
