"use client";
import { useEffect } from "react";
import { trackBeta } from "@/lib/beta-events";
export function Visit() {
  useEffect(() => { void trackBeta("visit"); }, []);
  return null;
}
