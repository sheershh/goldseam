"use client";
import dynamic from "next/dynamic";
import { Component, useEffect, useState, type ReactNode } from "react";

const Scene = dynamic(() => import("./Scene"), { ssr: false });

/** If the 3D view cannot run, the page still works: everything the bowl shows is also written down. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { delete document.body.dataset.gl; }
  render() { return this.state.failed ? null : this.props.children; }
}

export default function Stage() {
  const [ok, setOk] = useState(false);
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    // Nothing is drawn while solid sections hide the bowl, which saves the visitor's battery.
    const look = () => {
      const wall = document.querySelector(".limits, .after");
      setCovered(Boolean(wall && wall.getBoundingClientRect().top <= 0));
    };
    window.addEventListener("scroll", look, { passive: true });
    return () => window.removeEventListener("scroll", look);
  }, []);
  useEffect(() => {
    const probe = document.createElement("canvas").getContext("webgl2");
    // The liquid is worked out on the graphics chip, which needs float textures.
    const able = Boolean(probe?.getExtension("EXT_color_buffer_float"));
    setOk(able);
    if (able) document.body.dataset.gl = "on";
    probe?.getExtension("WEBGL_lose_context")?.loseContext();
  }, []);
  return <div className="stage" aria-hidden="true">{ok && <Quiet><Scene paused={covered} /></Quiet>}</div>;
}
