"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

// Deterministic PRNG so particle layouts stay pure and SSR/lint clean
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STAR_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute float aBoost;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vBoost;

  void main() {
    vColor = aColor;
    vBoost = aBoost;

    float twinkle = 0.75 + 0.25 * sin(uTime * 1.15 + aPhase);
    vAlpha = twinkle + aBoost * 0.4;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depthScale = 19.0 / max(-mvPosition.z, 2.2);
    float pointSize = aSize * uPixelRatio * depthScale * (1.0 + aBoost * 0.55);
    gl_PointSize = clamp(pointSize, 2.0, 38.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
  uniform float uOpacity;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vBoost;

  void main() {
    float dist = length(gl_PointCoord - vec2(0.5));
    if (dist > 0.5) discard;

    float core = exp(-dist * dist * 50.0);
    float halo = exp(-dist * dist * 12.0) * (0.48 + vBoost * 0.32);
    float alpha = clamp((core + halo) * vAlpha * uOpacity, 0.0, 1.0);

    vec3 glowTint = mix(vColor, vec3(0.76, 0.88, 1.0), vBoost * 0.4);
    vec3 finalColor = mix(glowTint, vec3(1.0), core * 0.75);
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

interface InteractiveStar {
  homeX: number;
  homeY: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  driftPhase: number;
  driftSpeed: number;
}

const MAX_CURSOR_LINES = 72;

export function Particles({ reducedMotion }: { reducedMotion: boolean }) {
  const deepGroupRef = useRef<THREE.Group>(null);
  const interactivePointsRef = useRef<THREE.Points>(null);
  const cursorGlowRef = useRef<THREE.Mesh>(null);
  const cursorLinesRef = useRef<THREE.LineSegments>(null);

  const deepShaderRef = useRef<THREE.ShaderMaterial>(null);
  const midShaderRef = useRef<THREE.ShaderMaterial>(null);
  const interactiveShaderRef = useRef<THREE.ShaderMaterial>(null);

  const mouseNdc = useRef(new THREE.Vector2(0, 0));
  const smoothNdc = useRef(new THREE.Vector2(0, 0));
  const prevCursorWorld = useRef(new THREE.Vector2(0, 0));
  const cursorVelocity = useRef(new THREE.Vector2(0, 0));
  const pointerEnergy = useRef(0);
  const hasPointerMoved = useRef(false);

  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
  const densityScale = isMobile || reducedMotion ? 0.5 : 1;

  useEffect(() => {
    const updatePointer = (clientX: number, clientY: number) => {
      mouseNdc.current.x = (clientX / window.innerWidth) * 2 - 1;
      mouseNdc.current.y = -(clientY / window.innerHeight) * 2 + 1;
      hasPointerMoved.current = true;
    };

    const handleMouseMove = (event: MouseEvent) => {
      updatePointer(event.clientX, event.clientY);
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (event.touches.length > 0) {
        updatePointer(event.touches[0].clientX, event.touches[0].clientY);
      }
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: true });
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("touchmove", handleTouchMove);
    };
  }, []);

  // 1. Deep background starfield
  const deepCount = Math.floor(650 * densityScale);
  const deepData = useMemo(() => {
    const rand = createRng(104729);
    const positions = new Float32Array(deepCount * 3);
    const colors = new Float32Array(deepCount * 3);
    const sizes = new Float32Array(deepCount);
    const phases = new Float32Array(deepCount);
    const boosts = new Float32Array(deepCount);

    const palette = [
      new THREE.Color("#ffffff"),
      new THREE.Color("#e0e7ff"),
      new THREE.Color("#c7d2fe"),
      new THREE.Color("#bae6fd"),
    ];

    for (let i = 0; i < deepCount; i++) {
      positions[i * 3] = (rand() - 0.5) * 66;
      positions[i * 3 + 1] = (rand() - 0.5) * 45;
      positions[i * 3 + 2] = -11 - rand() * 25;

      const c = palette[Math.floor(rand() * palette.length)];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;

      sizes[i] = 1.9 + rand() * 1.9;
      phases[i] = rand() * Math.PI * 2;
      boosts[i] = 0;
    }

    return { positions, colors, sizes, phases, boosts };
  }, [deepCount]);

  // 2. Midground luminous stars
  const midCount = Math.floor(260 * densityScale);
  const midData = useMemo(() => {
    const rand = createRng(224737);
    const positions = new Float32Array(midCount * 3);
    const colors = new Float32Array(midCount * 3);
    const sizes = new Float32Array(midCount);
    const phases = new Float32Array(midCount);
    const boosts = new Float32Array(midCount);

    const palette = [
      new THREE.Color("#ffffff"),
      new THREE.Color("#a5b4fc"),
      new THREE.Color("#818cf8"),
      new THREE.Color("#7dd3fc"),
      new THREE.Color("#ddd6fe"),
    ];

    for (let i = 0; i < midCount; i++) {
      positions[i * 3] = (rand() - 0.5) * 44;
      positions[i * 3 + 1] = (rand() - 0.5) * 29;
      positions[i * 3 + 2] = -12 + rand() * 11;

      const c = palette[Math.floor(rand() * palette.length)];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;

      sizes[i] = 2.6 + rand() * 2.4;
      phases[i] = rand() * Math.PI * 2;
      boosts[i] = rand() > 0.86 ? 0.3 : 0;
    }

    return { positions, colors, sizes, phases, boosts };
  }, [midCount]);

  // 3. Foreground interactive "Antigravity" stars
  const interactiveCount = Math.floor(200 * densityScale);
  const interactiveInitial = useMemo(() => {
    const rand = createRng(350377);
    const positions = new Float32Array(interactiveCount * 3);
    const colors = new Float32Array(interactiveCount * 3);
    const sizes = new Float32Array(interactiveCount);
    const phases = new Float32Array(interactiveCount);
    const boosts = new Float32Array(interactiveCount);
    const stars: InteractiveStar[] = [];

    const palette = [
      new THREE.Color("#ffffff"),
      new THREE.Color("#e0e7ff"),
      new THREE.Color("#818cf8"),
      new THREE.Color("#38bdf8"),
      new THREE.Color("#c084fc"),
    ];

    for (let i = 0; i < interactiveCount; i++) {
      const homeX = (rand() - 0.5) * 29;
      const homeY = (rand() - 0.5) * 18.5;
      const homeZ = -3 + rand() * 8.0;

      positions[i * 3] = homeX;
      positions[i * 3 + 1] = homeY;
      positions[i * 3 + 2] = homeZ;

      const c = palette[Math.floor(rand() * palette.length)];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;

      sizes[i] = 3.0 + rand() * 2.8;
      phases[i] = rand() * Math.PI * 2;
      boosts[i] = 0;

      stars.push({
        homeX,
        homeY,
        homeZ,
        x: homeX,
        y: homeY,
        z: homeZ,
        vx: 0,
        vy: 0,
        vz: 0,
        driftPhase: rand() * Math.PI * 2,
        driftSpeed: 0.12 + rand() * 0.2,
      });
    }

    return { positions, colors, sizes, phases, boosts, stars };
  }, [interactiveCount]);

  const physicsStarsRef = useRef<InteractiveStar[]>(interactiveInitial.stars);
  const linePositions = useMemo(() => new Float32Array(MAX_CURSOR_LINES * 6), []);
  const lineColors = useMemo(() => new Float32Array(MAX_CURSOR_LINES * 6), []);

  useEffect(() => {
    physicsStarsRef.current = interactiveInitial.stars.map((s) => ({ ...s }));
  }, [interactiveInitial]);

  const pixelRatio = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;

  const deepUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uOpacity: { value: 0.78 },
    }),
    [pixelRatio]
  );

  const midUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uOpacity: { value: 0.9 },
    }),
    [pixelRatio]
  );

  const interactiveUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uOpacity: { value: 0.98 },
    }),
    [pixelRatio]
  );

  const cursorGlowTexture = useMemo(() => {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, "rgba(129, 140, 248, 0.26)");
    grad.addColorStop(0.35, "rgba(56, 189, 248, 0.1)");
    grad.addColorStop(0.7, "rgba(99, 102, 241, 0.03)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }, []);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const time = state.clock.elapsedTime;

    if (deepShaderRef.current) deepShaderRef.current.uniforms.uTime.value = time;
    if (midShaderRef.current) midShaderRef.current.uniforms.uTime.value = time;
    if (interactiveShaderRef.current) interactiveShaderRef.current.uniforms.uTime.value = time;

    // Smooth, graceful cursor tracking
    const lerpFactor = reducedMotion ? 0.03 : 0.065;
    smoothNdc.current.lerp(mouseNdc.current, lerpFactor);

    // Balanced 3D camera parallax & gentle orbital tilt
    const perspectiveCam = state.camera as THREE.PerspectiveCamera;
    const targetCamX = smoothNdc.current.x * 2.6;
    const targetCamY = smoothNdc.current.y * 1.8;
    perspectiveCam.position.x = THREE.MathUtils.lerp(perspectiveCam.position.x, targetCamX, 0.06);
    perspectiveCam.position.y = THREE.MathUtils.lerp(perspectiveCam.position.y, targetCamY, 0.06);
    perspectiveCam.lookAt(smoothNdc.current.x * 0.6, smoothNdc.current.y * 0.4, 0);

    if (deepGroupRef.current) {
      deepGroupRef.current.rotation.y = THREE.MathUtils.lerp(
        deepGroupRef.current.rotation.y,
        smoothNdc.current.x * 0.11 + (reducedMotion ? 0 : time * 0.006),
        0.045
      );
      deepGroupRef.current.rotation.x = THREE.MathUtils.lerp(
        deepGroupRef.current.rotation.x,
        -smoothNdc.current.y * 0.08,
        0.045
      );
    }

    // Project cursor onto Z = 0 plane in world space
    const halfH = Math.tan(THREE.MathUtils.degToRad(perspectiveCam.fov * 0.5)) * perspectiveCam.position.z;
    const halfW = halfH * perspectiveCam.aspect;
    const cursorX = perspectiveCam.position.x + smoothNdc.current.x * halfW;
    const cursorY = perspectiveCam.position.y + smoothNdc.current.y * halfH;

    cursorVelocity.current.set(
      (cursorX - prevCursorWorld.current.x) / Math.max(dt, 0.012),
      (cursorY - prevCursorWorld.current.y) / Math.max(dt, 0.012)
    );
    prevCursorWorld.current.set(cursorX, cursorY);

    const speed = cursorVelocity.current.length();
    const targetEnergy = THREE.MathUtils.clamp(speed / 12.0, 0, 1);
    pointerEnergy.current = THREE.MathUtils.lerp(
      pointerEnergy.current,
      targetEnergy,
      targetEnergy > pointerEnergy.current ? 0.25 : 0.06
    );

    if (cursorGlowRef.current) {
      cursorGlowRef.current.position.set(cursorX, cursorY, 0.5);
      const scale = hasPointerMoved.current ? 1.0 + pointerEnergy.current * 0.35 : 0.001;
      cursorGlowRef.current.scale.setScalar(scale);
    }

    if (!interactivePointsRef.current) return;

    const posAttr = interactivePointsRef.current.geometry.attributes.position as THREE.BufferAttribute;
    const boostAttr = interactivePointsRef.current.geometry.attributes.aBoost as THREE.BufferAttribute;
    const posArray = posAttr.array as Float32Array;
    const boostArray = boostAttr.array as Float32Array;
    const stars = physicsStarsRef.current;

    const influenceRadius = 6.2;
    const nearbyIndices: number[] = [];

    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];

      // Gentle ambient zero-gravity drift
      const floatX = reducedMotion ? 0 : Math.sin(time * s.driftSpeed + s.driftPhase) * 0.42;
      const floatY = reducedMotion ? 0 : Math.cos(time * s.driftSpeed * 0.85 + s.driftPhase) * 0.35;
      const targetX = s.homeX + floatX;
      const targetY = s.homeY + floatY;
      const targetZ = s.homeZ;

      let boost = 0;

      if (hasPointerMoved.current && !reducedMotion) {
        const dx = s.x - cursorX;
        const dy = s.y - cursorY;
        const distSq = dx * dx + dy * dy;

        if (distSq < influenceRadius * influenceRadius) {
          const dist = Math.sqrt(distSq) || 0.001;
          const strength = 1 - dist / influenceRadius;
          boost = strength;

          if (nearbyIndices.length < 28) {
            nearbyIndices.push(i);
          }

          const nx = dx / dist;
          const ny = dy / dist;

          // Part gently near cursor; swirl & wake only happen while the cursor is moving
          const radialPush = (strength * 3.2) * dt;
          const swirl = strength * 4.5 * pointerEnergy.current * dt;

          s.vx += (nx * radialPush - ny * swirl) + cursorVelocity.current.x * strength * 0.008 * dt;
          s.vy += (ny * radialPush + nx * swirl) + cursorVelocity.current.y * strength * 0.008 * dt;
          s.vz += strength * (1.2 + 2.6 * pointerEnergy.current) * dt;
        }
      }

      // Smooth spring return
      s.vx += (targetX - s.x) * 2.2 * dt;
      s.vy += (targetY - s.y) * 2.2 * dt;
      s.vz += (targetZ - s.z) * 2.5 * dt;

      const damping = Math.pow(0.14, dt);
      s.vx *= damping;
      s.vy *= damping;
      s.vz *= damping;

      s.x += s.vx * dt * 3.5;
      s.y += s.vy * dt * 3.5;
      s.z += s.vz * dt * 3.5;

      posArray[i * 3] = s.x;
      posArray[i * 3 + 1] = s.y;
      posArray[i * 3 + 2] = s.z;
      boostArray[i] = THREE.MathUtils.lerp(boostArray[i], boost, 0.12);
    }

    posAttr.needsUpdate = true;
    boostAttr.needsUpdate = true;

    // Clean, sparse constellation links near cursor
    if (cursorLinesRef.current) {
      const linePosAttr = cursorLinesRef.current.geometry.attributes.position as THREE.BufferAttribute;
      const lineColAttr = cursorLinesRef.current.geometry.attributes.color as THREE.BufferAttribute;
      const linePosArr = linePosAttr.array as Float32Array;
      const lineColArr = lineColAttr.array as Float32Array;
      let segmentCount = 0;

      if (hasPointerMoved.current && !reducedMotion) {
        const linkDist = 3.8;
        const linkDistSq = linkDist * linkDist;
        for (let a = 0; a < nearbyIndices.length && segmentCount < MAX_CURSOR_LINES; a++) {
          const sa = stars[nearbyIndices[a]];
          for (let b = a + 1; b < nearbyIndices.length && segmentCount < MAX_CURSOR_LINES; b++) {
            const sb = stars[nearbyIndices[b]];
            const dx = sa.x - sb.x;
            const dy = sa.y - sb.y;
            const dz = sa.z - sb.z;
            const d2 = dx * dx + dy * dy + dz * dz;

            if (d2 < linkDistSq) {
              const fade = 1 - Math.sqrt(d2) / linkDist;
              const baseIdx = segmentCount * 6;

              linePosArr[baseIdx] = sa.x;
              linePosArr[baseIdx + 1] = sa.y;
              linePosArr[baseIdx + 2] = sa.z;
              linePosArr[baseIdx + 3] = sb.x;
              linePosArr[baseIdx + 4] = sb.y;
              linePosArr[baseIdx + 5] = sb.z;

              const r = 0.48 * fade;
              const g = 0.6 * fade;
              const bl = 0.98 * fade;
              lineColArr[baseIdx] = r;
              lineColArr[baseIdx + 1] = g;
              lineColArr[baseIdx + 2] = bl;
              lineColArr[baseIdx + 3] = r;
              lineColArr[baseIdx + 4] = g;
              lineColArr[baseIdx + 5] = bl;

              segmentCount++;
            }
          }
        }
      }

      cursorLinesRef.current.geometry.setDrawRange(0, segmentCount * 2);
      linePosAttr.needsUpdate = true;
      lineColAttr.needsUpdate = true;
    }
  });

  return (
    <group>
      {/* Distant & Mid-Depth Parallax Star Layers */}
      <group ref={deepGroupRef}>
        <points>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[deepData.positions, 3]} />
            <bufferAttribute attach="attributes-aColor" args={[deepData.colors, 3]} />
            <bufferAttribute attach="attributes-aSize" args={[deepData.sizes, 1]} />
            <bufferAttribute attach="attributes-aPhase" args={[deepData.phases, 1]} />
            <bufferAttribute attach="attributes-aBoost" args={[deepData.boosts, 1]} />
          </bufferGeometry>
          <shaderMaterial
            ref={deepShaderRef}
            vertexShader={STAR_VERTEX_SHADER}
            fragmentShader={STAR_FRAGMENT_SHADER}
            uniforms={deepUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </points>

        <points>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[midData.positions, 3]} />
            <bufferAttribute attach="attributes-aColor" args={[midData.colors, 3]} />
            <bufferAttribute attach="attributes-aSize" args={[midData.sizes, 1]} />
            <bufferAttribute attach="attributes-aPhase" args={[midData.phases, 1]} />
            <bufferAttribute attach="attributes-aBoost" args={[midData.boosts, 1]} />
          </bufferGeometry>
          <shaderMaterial
            ref={midShaderRef}
            vertexShader={STAR_VERTEX_SHADER}
            fragmentShader={STAR_FRAGMENT_SHADER}
            uniforms={midUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </points>
      </group>

      {/* Foreground Interactive Antigravity Stars */}
      <points ref={interactivePointsRef}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[interactiveInitial.positions, 3]} />
          <bufferAttribute attach="attributes-aColor" args={[interactiveInitial.colors, 3]} />
          <bufferAttribute attach="attributes-aSize" args={[interactiveInitial.sizes, 1]} />
          <bufferAttribute attach="attributes-aPhase" args={[interactiveInitial.phases, 1]} />
          <bufferAttribute attach="attributes-aBoost" args={[interactiveInitial.boosts, 1]} />
        </bufferGeometry>
        <shaderMaterial
          ref={interactiveShaderRef}
          vertexShader={STAR_VERTEX_SHADER}
          fragmentShader={STAR_FRAGMENT_SHADER}
          uniforms={interactiveUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      {/* Clean Constellation Links near Cursor */}
      <lineSegments ref={cursorLinesRef}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[linePositions, 3]} />
          <bufferAttribute attach="attributes-color" args={[lineColors, 3]} />
        </bufferGeometry>
        <lineBasicMaterial
          vertexColors
          transparent
          opacity={0.38}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </lineSegments>

      {/* Soft Cursor Radial Aura */}
      {cursorGlowTexture && (
        <mesh ref={cursorGlowRef} position={[0, 0, 0.5]}>
          <planeGeometry args={[8.5, 8.5]} />
          <meshBasicMaterial
            map={cursorGlowTexture}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      )}
    </group>
  );
}
