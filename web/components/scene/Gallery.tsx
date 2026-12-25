"use client";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildBowl, type Mesh } from "@/lib/fracture";
import { getPose, useExhibits, type Exhibit } from "@/lib/stage";
import { GAP } from "./Bowl";
import { glazeMaterial, glazeUniforms, goldMaterial } from "./materials";
import { calm, damp, geometry, placeShard, type Shared } from "./shared";

type Piece = { glaze: THREE.BufferGeometry; clay: THREE.BufferGeometry; seam: THREE.BufferGeometry | null; hurt: THREE.BufferGeometry | null; flow: number };

/** One finished bowl, with its shards baked in place so it costs four draw calls instead of fifty. */
function bake(e: Exhibit): Piece {
  const bowl = buildBowl(e.seed, 26, 0.085), node = new THREE.Object3D(), m = new THREE.Matrix4();
  const ranked = [...bowl.shards].sort((a, b) => b.area - a.area);
  const place = (mesh: Mesh, rank: number) => {
    const s = ranked[rank], c = new THREE.Vector3(...s.center);
    placeShard(node, c, new THREE.Vector3(...s.out), rank, e.spread);
    node.updateMatrix();
    return geometry(mesh).applyMatrix4(m.makeTranslation(-c.x, -c.y, -c.z).premultiply(node.matrix));
  };
  const join = (list: THREE.BufferGeometry[]) => { const g = mergeGeometries(list); list.forEach((x) => x.dispose()); return g; };
  const hurt = e.flow === 0 ? e.bug : null;
  let seam: THREE.BufferGeometry | null = null;
  if (e.flow > 0) {
    seam = geometry(bowl.seam);
    seam.setAttribute("aOffset", new THREE.BufferAttribute(bowl.seam.offset, 3));
    seam.setAttribute("aDist", new THREE.BufferAttribute(bowl.seam.dist, 1));
  }
  return {
    glaze: join(ranked.map((s, i) => ({ s, i })).filter(({ i }) => i !== hurt).map(({ s, i }) => place(s.glaze, i))),
    clay: join(ranked.map((s, i) => place(s.clay, i))),
    hurt: hurt === null ? null : place(ranked[hurt].glaze, hurt), seam, flow: e.flow,
  };
}

/** The other recorded runs, in a row beside the bowl the visitor has just watched. */
export default function Gallery({ shared }: { shared: Shared }) {
  const exhibits = useExhibits();
  const [pieces, setPieces] = useState<Piece[]>([]);
  const refs = useRef<(THREE.Group | null)[]>([]);
  const reveal = useRef(0);
  const mats = useMemo(() => {
    const plain = glazeUniforms(shared), hurt = glazeUniforms(shared);
    hurt.uBug.value = 1; hurt.uGlow.value = 0.9;
    return { glaze: glazeMaterial(plain), hurt: glazeMaterial(hurt), clay: new THREE.MeshStandardMaterial({ color: 0x8d7f70, roughness: 0.95, side: THREE.DoubleSide }) };
  }, [shared]);
  const golds = useMemo(() => pieces.map((p) => goldMaterial({ uFlow: { value: p.flow }, uDusk: shared.dusk, uCool: { value: 1 } })), [pieces, shared]);
  useEffect(() => () => golds.forEach((g) => g.dispose()), [golds]);
  useEffect(() => {
    // Built one at a time while the visitor is still reading, so no frame is held up for long.
    setPieces([]);
    const done: Piece[] = [];
    let id = 0;
    const next = () => {
      if (done.length >= exhibits.length) return;
      done.push(bake(exhibits[done.length]));
      if (done.length === exhibits.length) setPieces(done);
      else id = window.setTimeout(next, 120);
    };
    id = window.setTimeout(next, 2500);
    return () => { clearTimeout(id); done.forEach((p) => { p.glaze.dispose(); p.clay.dispose(); p.seam?.dispose(); p.hurt?.dispose(); }); };
  }, [exhibits]);

  useFrame(({ size }, raw) => {
    const dt = Math.min(raw, 0.05), pose = getPose(), open = pose.gallery >= 0;
    reveal.current = damp(reveal.current, open ? 1 : 0, open ? 2.2 : 5, dt);
    refs.current.forEach((g, i) => {
      if (!g) return;
      const d = i + 1 - Math.max(pose.gallery, 0), far = Math.abs(d);
      g.visible = reveal.current > 0.02 && far < 4;
      if (!g.visible) return;
      const ease = 1 - Math.exp(-7 * dt), y = size.width < 820 ? 0.27 : 0.1;
      g.position.x += (d * GAP + (1 - reveal.current) * 7 - g.position.x) * ease;
      g.position.z += (-Math.min(far, 4) * 0.7 - g.position.z) * ease;
      g.position.y = y + (exhibits[i].spread > 0.3 ? 0.14 : 0); g.rotation.x = 0.22;
      g.scale.setScalar(shared.group.scale.x * (exhibits[i].spread > 0.3 ? 0.86 : 1));
      g.rotation.order = "XYZ";
      if (!calm) g.rotation.y += dt * (0.1 + 0.25 * Math.max(0, 1 - far));
    });
  });
  return (
    <>
      {pieces.map((p, i) => (
        <group key={i} ref={(n) => { refs.current[i] = n; }} visible={false} position={[9, 0, 0]}>
          <mesh geometry={p.glaze} material={mats.glaze} />
          <mesh geometry={p.clay} material={mats.clay} />
          {p.hurt && <mesh geometry={p.hurt} material={mats.hurt} />}
          {p.seam && <mesh geometry={p.seam} material={golds[i]} />}
        </group>
      ))}
    </>
  );
}
