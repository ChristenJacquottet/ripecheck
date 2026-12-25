"use client";

import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";

/** Every animation on the page stands down for visitors who prefer reduced motion. */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
