"use client";
import { useState } from "react";
import { setSound } from "@/lib/sound";

export default function Sound() {
  const [on, setOn] = useState(false);
  return <button type="button" className="sound" onClick={() => { setSound(!on); setOn(!on); }}>{on ? "Turn sound off" : "Turn sound on"}</button>;
}
