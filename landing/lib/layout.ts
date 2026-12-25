/** Shared container across every section. */
export const CONTAINER = "mx-auto w-full max-w-[1296px] px-5 sm:px-8 lg:px-12";

/** One-viewport frame for sections below the hero on laptop screens. */
export const FRAME =
  "desk:flex desk:min-h-[min(100svh,61.25rem)] desk:flex-col desk:justify-center";

export const SECTION = `relative w-full py-20 sm:py-24 lg:pb-14 lg:pt-[6.5rem] ${FRAME}`;

export const EDIT: [number, number, number, number] = [0.22, 1, 0.36, 1];
