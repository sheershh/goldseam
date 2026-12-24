"use client";
import { useEffect } from "react";
import { setPose, type Pose } from "@/lib/stage";

export default function Still({ pose }: { pose: Partial<Pose> }) {
  useEffect(() => {
    document.documentElement.style.background = "none";
    document.body.classList.add("still");
    setPose(pose);
  }, [pose]);
  return null;
}
