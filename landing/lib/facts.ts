/**
 * Single source of truth for every claim, metric, caveat, and link on the RipeCheck landing site.
 * Every fact records its verification status and repository source so nothing is invented.
 */

export type FactStatus = "VERIFIED" | "PLANNED";

export interface Fact<T = string> {
  readonly value: T;
  readonly label: string;
  readonly status: FactStatus;
  readonly source: string;
  readonly caveat?: string;
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

const DEFAULT_WEB_APP_ORIGIN = "https://ripecheck-ashy.vercel.app";
const DEV_SITE_ORIGIN = "http://localhost:3000";

const ALLOWED_SITE_VERCEL_HOSTS = new Set([
  "ripecheck-landing.vercel.app",
  "ripecheck.vercel.app",
]);

const ALLOWED_WEB_APP_VERCEL_HOSTS = new Set(["ripecheck-ashy.vercel.app"]);

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const PREVIEW_SUBDOMAIN_RE = /(?:^|\.)preview\.|-preview\./;
const VERCEL_PREVIEW_HASH_RE = /-git-|-[a-z0-9]{9}(?:-|$)/;

function isDisallowedProductionHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    IPV4_RE.test(host) ||
    host.startsWith("[") ||
    !host.includes(".")
  ) {
    return true;
  }
  if (PREVIEW_SUBDOMAIN_RE.test(host)) return true;
  if (host.endsWith(".vercel.app")) {
    const label = host.slice(0, -".vercel.app".length);
    if (label.includes(".") || VERCEL_PREVIEW_HASH_RE.test(label)) return true;
  }
  return false;
}

function parseVerifiedHttpsOrigin(
  raw: string,
  envName: string,
  allowedVercelHosts: ReadonlySet<string>,
): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${envName} must be a valid absolute https:// origin (received "${raw}").`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`${envName} must use https:// (received "${raw}").`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${envName} must be a bare origin without credentials, query, or hash.`);
  }
  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    throw new Error(`${envName} must be a bare origin without a path (received "${raw}").`);
  }

  const host = parsed.hostname.toLowerCase();
  if (isDisallowedProductionHost(host)) {
    throw new Error(
      `${envName} rejected preview, local, or unverified host "${host}". Use a verified production https:// origin.`,
    );
  }
  if (host.endsWith(".vercel.app") && !allowedVercelHosts.has(host)) {
    throw new Error(
      `${envName} host "${host}" is not in the allowed production Vercel host allowlist.`,
    );
  }

  return trimSlash(parsed.origin);
}

function resolveWebAppOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_WEB_APP_URL?.trim();
  if (!raw) return DEFAULT_WEB_APP_ORIGIN;
  return parseVerifiedHttpsOrigin(
    raw,
    "NEXT_PUBLIC_WEB_APP_URL",
    ALLOWED_WEB_APP_VERCEL_HOSTS,
  );
}

function resolveSiteOrigin(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const candidate =
    explicit ||
    (vercelProd
      ? /^https?:\/\//i.test(vercelProd)
        ? vercelProd
        : `https://${vercelProd}`
      : "");

  const isProd = process.env.NODE_ENV === "production";

  if (!candidate) {
    if (isProd) {
      throw new Error(
        "Missing production landing origin: set NEXT_PUBLIC_SITE_URL or VERCEL_PROJECT_PRODUCTION_URL to a verified https:// production origin (not a preview URL).",
      );
    }
    return DEV_SITE_ORIGIN;
  }

  if (!isProd && trimSlash(candidate) === DEV_SITE_ORIGIN) {
    return DEV_SITE_ORIGIN;
  }

  return parseVerifiedHttpsOrigin(
    candidate,
    explicit ? "NEXT_PUBLIC_SITE_URL" : "VERCEL_PROJECT_PRODUCTION_URL",
    ALLOWED_SITE_VERCEL_HOSTS,
  );
}

/** Live web scanner origin and camera root URL (allowlisted; override via NEXT_PUBLIC_WEB_APP_URL). */
export const WEB_SCANNER_URL = resolveWebAppOrigin();
export const WEB_SCANNER_ROOT_URL = `${WEB_SCANNER_URL}/`;
export const WEB_APP_URL = WEB_SCANNER_ROOT_URL;
export const WEB_SCANNER_SIMULATION_URL = `${WEB_SCANNER_URL}/?mode=simulation`;

/**
 * Build-time verified TestFlight invite URL. Remains null (PLANNED, disabled UI) unless
 * NEXT_PUBLIC_TESTFLIGHT_URL matches a real https://testflight.apple.com/join/<8+ alnum> link.
 */
const TESTFLIGHT_INVITE_RE = /^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]{8,}$/;
const rawTestFlightUrl = process.env.NEXT_PUBLIC_TESTFLIGHT_URL?.trim() || "";
export const TESTFLIGHT_URL: string | null = TESTFLIGHT_INVITE_RE.test(rawTestFlightUrl)
  ? rawTestFlightUrl
  : null;

/**
 * Absolute landing origin used to encode the /get QR code.
 * Requires a verified https:// non-preview origin via NEXT_PUBLIC_SITE_URL or
 * VERCEL_PROJECT_PRODUCTION_URL in production builds; allows http://localhost:3000 in development.
 */
export const SITE_URL = resolveSiteOrigin();
export const GET_URL = `${SITE_URL}/get`;
export const GET_URL_DISPLAY = `${SITE_URL.replace(/^https?:\/\//, "")}/get`;

/**
 * Optional engineering case study link (for example a personal-portfolio page).
 * Fails closed: anything other than a credential-free https:// URL on a public,
 * non-preview host resolves to null and the page shows a disabled "coming soon" chip.
 */
function resolveCaseStudyUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_CASE_STUDY_URL?.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  if (isDisallowedProductionHost(parsed.hostname)) return null;
  return parsed.toString();
}

export const CASE_STUDY_URL: string | null = resolveCaseStudyUrl();

/**
 * Mandatory caption beside every placeholder avocado image. They are renders, so the label says
 * so outright. Retire it only when real photographs replace them (docs/UI_AUDIT.md, P2).
 */
export const EDITORIAL_LABEL = "Editorial studio render, not a real photo";

export type StageId = "firm" | "breaking" | "ripe" | "overripe";

export interface StageGuideItem {
  readonly id: StageId;
  readonly name: string;
  readonly image: string;
  readonly imageAlt: string;
  /** Skin colour of this stage's render; the four together colour the ripeness slider. */
  readonly skin: string;
  readonly tip: string;
  readonly looksAt: string;
  readonly sampleUrl: string;
}

/** Web scanner deep link that runs one built-in drawn sample (`?sample=<id>`, web/src/main.tsx). */
export const sampleUrl = (id: StageId) => `${WEB_SCANNER_URL}/?sample=${id}`;

/**
 * Where laptops go. The scanner's bare address shows them a phone QR code, while a sample link
 * skips it and opens straight on a finished scan.
 */
export const WEB_SCANNER_SAMPLE_URL = sampleUrl("ripe");

/** Public source repository (MIT). */
export const REPO_URL = "https://github.com/ChristenJacquottet/ripecheck";
/** Support and privacy contact, also linked from the iPhone app's settings. */
export const CONTACT_EMAIL = "info@christenjacquottet.com";
export const PRIVACY_POLICY_PATH = "/privacy";

/**
 * The four-stage guide. Photos are editorial studio renders; tips are general kitchen
 * knowledge, never RipeCheck output. Each sample link ends in the scanner's honest
 * "No ripeness model yet" state today.
 */
export const STAGE_GUIDE: readonly StageGuideItem[] = [
  {
    id: "firm",
    name: "Firm",
    image: "/editorial/stage-firm.jpg",
    imageAlt: "Studio render of a bright emerald-green unripe Hass avocado on a cream studio background.",
    skin: "#3F9B3A",
    tip: "Leave firm ones on the counter for a few days.",
    looksAt: "Bright, even green skin inside the square.",
    sampleUrl: sampleUrl("firm"),
  },
  {
    id: "breaking",
    name: "Breaking",
    image: "/editorial/stage-breaking.jpg",
    imageAlt: "Studio render of a forest-green Hass avocado starting to darken, on a cream studio background.",
    skin: "#2F6B32",
    tip: "Turning colour? Check it again tomorrow.",
    looksAt: "Where green gives way to darker skin.",
    sampleUrl: sampleUrl("breaking"),
  },
  {
    id: "ripe",
    name: "Ripe",
    image: "/editorial/stage-ripe.jpg",
    imageAlt: "Studio render of a dark greenish-black ripe Hass avocado on a cream studio background.",
    skin: "#24301F",
    tip: "A slight give near the stem usually means ready.",
    looksAt: "Deep, even skin colour inside the square.",
    sampleUrl: sampleUrl("ripe"),
  },
  {
    id: "overripe",
    name: "Overripe",
    image: "/editorial/stage-overripe.jpg",
    imageAlt: "Studio render of a deep matte overripe Hass avocado with a soft dimple, on a cream studio background.",
    skin: "#1C1418",
    tip: "Very soft? Cut it open and trust your eyes and nose.",
    looksAt: "Very dark skin and dull, sunken patches.",
    sampleUrl: sampleUrl("overripe"),
  },
] as const;

export const KITCHEN_TIP_LABEL = "General kitchen tip, not a RipeCheck result";

/** All evidence links route through one map, to the on-site record of the committed reports. */
export const EVIDENCE = {
  overview: "/evidence",
  lighting: "/evidence#lighting",
  gate: "/evidence#gate",
  parity: "/evidence#parity",
  privacy: "/evidence#privacy",
  licence: "/evidence#licence",
} as const;

export const BRAND = {
  name: "RipeCheck",
  owner: "Christen Jacquottet",
  year: "2026",
  eyebrow: "ON-DEVICE ML · RESEARCH PROTOTYPE",
  headline: {
    value: "An on-device avocado camera that refuses to guess.",
    label: "Project promise",
    status: "VERIFIED",
    source: "README.md, introduction",
  } satisfies Fact,
  lead: {
    value:
      "The camera, crop, quality check and model all run in your browser, and the page is not allowed to send a pixel anywhere. A ripeness model may only answer after it passes a release gate on real fruit. None has, so today it says so.",
    label: "Architecture and refusal summary",
    status: "VERIFIED",
    source: "README.md, introduction and Privacy architecture",
  } satisfies Fact,
  safetyNotice: {
    value: "Research prototype. Not a food-quality or safety tool. No photo is uploaded.",
    label: "Safety disclaimer",
    status: "VERIFIED",
    source: "README.md, What is missing and Privacy architecture",
  } satisfies Fact,
  datasetCredit: {
    value:
      "Dataset: Xavier, Rodrigues and Silva (2024), 'Hass' Avocado Ripening Photographic Dataset, CC\u00a0BY\u00a04.0.",
    label: "Third-party training data attribution",
    status: "VERIFIED",
    source: "README.md, Provenance and licence",
  } satisfies Fact,
  licence: {
    value: "MIT © 2026 Christen Jacquottet",
    label: "Code licence",
    status: "VERIFIED",
    source: "LICENSE",
  } satisfies Fact,
} as const;

export const PLATFORMS = {
  web: {
    value: WEB_SCANNER_URL,
    label: "Web app",
    detail: "live now",
    status: "VERIFIED" as const,
    source: "Live HTTP 200 & CSP check 2026-12-17",
  },
  ios: {
    value: "Native SwiftUI + Core ML app. In the repository; no TestFlight build, not run on a phone.",
    label: "iOS app (TestFlight)",
    detail: "next",
    status: "PLANNED" as const,
    source: "ios/README.md",
  },
  coreMl: {
    value: "Core ML on iOS",
    label: "Planned native runtime",
    status: "PLANNED" as const,
    source: "ios/README.md",
    caveat: "In the repository; no TestFlight build, not run on a phone.",
  },
  phoneFieldSet: {
    value: "30–60 avocados",
    label: "Planned phone field set",
    status: "PLANNED" as const,
    source: "README.md, Roadmap",
    caveat: "Daily scans on real phones with gentle-pressure and cut checks.",
  },
} as const;

export const HERO_PHONE_CAPTION: Fact = {
  value: "The web scanner’s camera screen, redrawn for this page. The avocado photo is AI-generated.",
  label: "Hero phone provenance caption",
  status: "VERIFIED",
  source: "web/src/ui/CameraView.tsx",
};

/**
 * The web scanner's camera screen for the hero phone. The wording is copied from CameraView.tsx.
 * `frame` is where the real scanner put its brackets when shown this picture as its camera feed
 * (percent of the camera area, 393 x 852 phone).
 */
export const CAMERA_SCREEN = {
  photo: "/editorial/hero-camera.jpg",
  status: "No model · framed",
  chip: "No validated model — capture still works",
  frame: { left: 6.8, top: 26.6, width: 86.3, height: 46.8 },
  source: "web/src/ui/CameraView.tsx",
} as const;

export interface LightingRow {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly emphasised?: boolean;
  readonly studio: number;
  readonly studioCi: readonly [number, number];
  readonly store: number;
  readonly storeCi: readonly [number, number];
  readonly delta: string;
  readonly status: FactStatus;
  readonly source: string;
}

/** Fig. 1 dumbbell chart rows (exact numbers from docs/reports/2026-11-04-augmented-baselines-v1.json). */
export const LIGHTING_ROWS: readonly LightingRow[] = [
  {
    id: "cnn",
    name: "EfficientNet-B0",
    subtitle: "Pretrained CNN, augmented",
    studio: 0.764,
    studioCi: [0.751, 0.776],
    store: 0.738,
    storeCi: [0.725, 0.751],
    delta: "−0.026",
    status: "VERIFIED",
    source: "docs/RESEARCH.md:183, reports/2026-11-04-augmented-baselines-v1.json",
  },
  {
    id: "hgb-aug",
    name: "HGB + same augmentation",
    subtitle: "89 colour/texture features, K=8 copies",
    studio: 0.671,
    studioCi: [0.655, 0.685],
    store: 0.634,
    storeCi: [0.618, 0.651],
    delta: "−0.037",
    status: "VERIFIED",
    source: "docs/RESEARCH.md:187, reports/2026-11-04-augmented-baselines-v1.json",
  },
  {
    id: "hgb-clean",
    name: "HGB clean-trained",
    subtitle: "89 colour/texture features, no augmentation",
    emphasised: true,
    studio: 0.784,
    studioCi: [0.771, 0.796],
    store: 0.323,
    storeCi: [0.312, 0.335],
    delta: "−0.460",
    status: "VERIFIED",
    source: "docs/RESEARCH.md:186, reports/2026-11-04-augmented-baselines-v1.json",
  },
] as const;

/** Complete 5-model lighting table for /evidence#lighting. */
export const LIGHTING_FULL_TABLE: readonly LightingRow[] = [
  LIGHTING_ROWS[0],
  {
    id: "color-clean",
    name: "Colour LR, clean-trained",
    subtitle: "Saturation-weighted hue histogram",
    studio: 0.760,
    studioCi: [0.746, 0.774],
    store: 0.300,
    storeCi: [0.288, 0.312],
    delta: "−0.460",
    status: "VERIFIED",
    source: "docs/RESEARCH.md:184, reports/2026-11-04-augmented-baselines-v1.json",
  },
  {
    id: "color-aug",
    name: "Colour LR, K=8 augmented",
    subtitle: "Same augmentation package as CNN",
    studio: 0.668,
    studioCi: [0.651, 0.684],
    store: 0.546,
    storeCi: [0.528, 0.563],
    delta: "−0.122",
    status: "VERIFIED",
    source: "docs/RESEARCH.md:185, reports/2026-11-04-augmented-baselines-v1.json",
  },
  LIGHTING_ROWS[2],
  LIGHTING_ROWS[1],
] as const;

export const LIGHTING_META = {
  heading: "The simple model wins in the studio, then collapses under store light.",
  honestNote:
    "Most of the gap is training augmentation, not architecture: matching the CNN's augmentation drops HGB's lighting loss from −0.460 to −0.037, at the cost of lower clean recall.",
  caption: {
    value:
      "All-scored macro recall, four stages. Out-of-fold development data, 9,518 studio photos of 277 fruit. Store light = the same photos with a warm cast, −0.5 EV, JPEG quality 60. Synthetic, not phone evidence.",
    label: "Fig. 1 provenance caption",
    status: "VERIFIED" as const,
    source: "README.md, What the research found; docs/RESEARCH.md",
  },
  constantClass: 0.25,
} as const;

export interface GateCriterion {
  readonly criterion: string;
  /** The same criterion in shopper's language, for the home page. */
  readonly plain: string;
  /** Failed criteria only: what is missing, in one plain sentence. */
  readonly gap?: string;
  readonly result: string;
  readonly gate: string;
  readonly pass: boolean;
  readonly status: FactStatus;
  readonly source: string;
}

/** Full 10-criterion release gate array mirrored from docs/reports/2026-11-04-hass-v1-evaluation.json. */
const GATE_ALL_CRITERIA: readonly GateCriterion[] = [
  { criterion: "Real (non-synthetic) data", plain: "Tested on real photos", result: "true", gate: "true", pass: true, status: "VERIFIED", source: "hass-v1-evaluation.json:188" },
  { criterion: "Min test fruits per class", plain: "Enough fruit in every stage", result: "176", gate: "≥ 30", pass: true, status: "VERIFIED", source: "hass-v1-evaluation.json:194" },
  { criterion: "Strict macro recall, CI95 low", plain: "Being right often enough", gap: "Counted cautiously, it gets 68.7% right across the four stages. It needs 70%.", result: "0.687", gate: "≥ 0.70", pass: false, status: "VERIFIED", source: "hass-v1-evaluation.json:200" },
  { criterion: "Calibration error (ECE, covered)", plain: "Knowing how sure to be", gap: "Its confidence is off by 8.9 points on average. The most we allow is 8.", result: "0.089", gate: "≤ 0.08", pass: false, status: "VERIFIED", source: "hass-v1-evaluation.json:206" },
  { criterion: "Coverage (answered vs Hard to tell)", plain: "Answers most of the time", result: "0.906", gate: "≥ 0.60", pass: true, status: "VERIFIED", source: "hass-v1-evaluation.json:212" },
  { criterion: "Severe errors (2+ stages off)", plain: "Rarely two stages off", result: "0.000", gate: "≤ 0.05", pass: true, status: "VERIFIED", source: "hass-v1-evaluation.json:218" },
  { criterion: "Browser ↔ Python argmax agreement", plain: "Browser gives the lab’s answer", result: "1.000", gate: "≥ 0.99", pass: true, status: "VERIFIED", source: "hass-v1-evaluation.json:224" },
  { criterion: "Browser ↔ Python max |Δp|", plain: "And the lab’s confidence", result: "1.6e-5", gate: "≤ 0.02", pass: true, status: "VERIFIED", source: "hass-v1-evaluation.json:230" },
  { criterion: "Δ strict macro recall vs colour baseline (CI95 low)", plain: "Beating a simple colour check", gap: "A much simpler check, based on colour alone, scored slightly higher.", result: "−0.030", gate: "> 0.0", pass: false, status: "VERIFIED", source: "hass-v1-evaluation.json:236" },
  { criterion: "Test has an unseen capture session", plain: "Tested on an unseen photo session", result: "Tam", gate: "≥ 1", pass: true, status: "VERIFIED", source: "hass-v1-evaluation.json:242" },
];

const GATE_TOTAL_COUNT = GATE_ALL_CRITERIA.length;
const GATE_FAILED_COUNT = GATE_ALL_CRITERIA.filter((item) => !item.pass).length;
const GATE_PASSED_COUNT = GATE_ALL_CRITERIA.filter((item) => item.pass).length;

export const GATE = {
  modelName: "hass-v1 · EfficientNet-B0",
  totalCount: GATE_TOTAL_COUNT,
  failedCount: GATE_FAILED_COUNT,
  passedCount: GATE_PASSED_COUNT,
  thresholdsAreProposals: true,
  date: "2026-11-04",
  shaShort: "dc10c00d…63bb",
  cohortNote: "Tested once, on 5,192 held-out studio photos of 201 fruit.",
  status: "VERIFIED" as const,
  source: "README.md, release gate table; docs/reports/2026-11-04-hass-v1-evaluation.json",
  /** Full 10-criterion release gate record for /evidence#gate. */
  allCriteria: GATE_ALL_CRITERIA,
  ledger: [
    { key: "Looks", value: "2 of 3 studio test looks spent", status: "VERIFIED" as const, source: "README.md, The judgement calls" },
    { key: "Phones", value: "0 phone photos scored", status: "VERIFIED" as const, source: "README.md, What is missing" },
    { key: "Devices", value: "physical-phone checks not yet run", status: "VERIFIED" as const, source: "README.md, What is missing; docs/VERIFICATION.md section 2" },
  ] as const,
} as const;

/**
 * The one criterion the home page lets visitors play with. The gate reads the low end of the
 * 95% interval, so a mean above the bar is not enough.
 */
export const RECALL_GATE = {
  mean: 0.703,
  ciLow: 0.687,
  ciHigh: 0.717,
  threshold: 0.7,
  status: "VERIFIED" as const,
  source: "README.md, release gate table; docs/reports/2026-11-04-hass-v1-evaluation.json",
} as const;

/** Exact served Content-Security-Policy from web/vite.config.ts:32-43 (web scanner production build). */
export const WEB_SCANNER_CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob: mediastream:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
] as const;

export const WEB_SCANNER_CSP = WEB_SCANNER_CSP_DIRECTIVES.join("; ");

export const CHECKED_BENTO = {
  parity: {
    value: "1.000",
    label: "Browser ↔ Python argmax agreement",
    photos: "5,192",
    maxProbDiff: "1.6e-5",
    statusMismatches: "0",
    caveat: "Run 2026-11-04 on the main-thread path. The worker path is covered by bit-identical tensor tests.",
    status: "VERIFIED" as const,
    source: "README.md, Browser = training; docs/VERIFICATION.md",
  },
  goldenVectors: {
    value: "5e-15",
    label: "TypeScript ↔ Python preprocessing",
    note: "Largest difference on shared golden vectors (ripecheck-preprocess-v1).",
    status: "VERIFIED" as const,
    source: "README.md, Browser = training; contracts/golden/",
  },
  csp: {
    value: WEB_SCANNER_CSP,
    highlight: "connect-src 'self'",
    label: "Web scanner production CSP",
    note: "The inference worker boots from a blob: module so the page's policy binds it. A test calls fetch() to another origin inside the live worker and asserts the violation.",
    status: "VERIFIED" as const,
    source: "web/vite.config.ts; README.md, Privacy architecture",
  },
  tests: {
    value: "226 · 52 · 215",
    unit: 226,
    browser: 52,
    python: 215,
    webkit: 32,
    webkitSkipped: 4,
    label: "Automated checks",
    note: "Unit, browser (Chromium) and Python tests.",
    status: "VERIFIED" as const,
    source: "docs/ROADMAP.md section 4, docs/VERIFICATION.md 2026-12-30",
  },
} as const;

export const HOW_IT_WORKS = [
  {
    title: "Line it up",
    body: "Fit the avocado inside the square. Only the pixels inside it are looked at, right on your phone.",
    status: "VERIFIED" as const,
    source: "web/src/ui/CameraView.tsx, web/src/capture/",
  },
  {
    title: "Too dark? Retake",
    body: "Dark, glary or blurry photos get a nudge to try again, before anything else happens.",
    hints: ["Too dark — find more light", "Too bright — avoid glare", "Hold still"],
    status: "VERIFIED" as const,
    source: "web/src/capture/quality.ts",
  },
  {
    title: "Never a made-\u2060up answer", // word joiner: never break inside "made-up"
    body: "You get a labelled estimate, “Hard to tell”, or “No ripeness model yet”. Today it is always the last one.",
    status: "VERIFIED" as const,
    source: "web/src/ui/ShopperResult.tsx, web/src/inference/plain.ts",
  },
] as const;

export interface FaqItem {
  readonly q: string;
  readonly a: string;
  readonly status: FactStatus;
  readonly source: string;
}

/** Five plain-language consumer questions for the home page. No metrics: those live on /evidence. */
export const FAQ_ITEMS: readonly FaqItem[] = [
  {
    q: "Will it tell me if my avocado is ripe?",
    a: "Not yet. No ripeness model has passed our tests, so the scanner ends in “No ripeness model yet” instead of guessing. You can still try the real camera, crop and photo check today, or run one of the built-in drawn samples.",
    status: "VERIFIED",
    source: "README.md, introduction and Run it locally",
  },
  {
    q: "Where do my photos go?",
    a: "Nowhere. The camera, crop, photo check and model all run in your browser. The web scanner’s security policy (connect-src 'self') stops the page from sending a pixel to anyone else.",
    status: "VERIFIED",
    source: "README.md, Privacy architecture; web/vite.config.ts",
  },
  {
    q: "Do I need an account or an app?",
    a: "No. Open the web scanner in Safari or Chrome on your phone: no account, nothing to install. A native iPhone app is in the works, but there is no TestFlight build yet.",
    status: "PLANNED",
    source: "ios/README.md; web app live at ripecheck-ashy.vercel.app",
  },
  {
    q: "Why won’t it just guess?",
    a: "Our best model so far was trained and tested on studio photos, and it did not pass the release gate. No phone photos have been scored yet. A camera that guesses anyway would be easy to build and hard to trust, so RipeCheck tells you plainly instead.",
    status: "VERIFIED",
    source: "README.md, release gate table and What is missing",
  },
  {
    q: "Is this food-safety advice?",
    a: "No. RipeCheck is a research prototype, not a food-quality or food-safety tool. Always look at, feel and smell the fruit yourself.",
    status: "VERIFIED",
    source: "README.md, What is missing; web/src/ui/ShopperResult.tsx",
  },
] as const;

export const REFUSAL_COPY = {
  headline: "No ripeness model yet",
  body: "RipeCheck won't guess without a validated model. Your photo stayed on this device.",
  handCheckLead: "Meanwhile, the usual hand check:",
  handCheckBody: "press gently near the stem. A slight give usually means ready.",
  liveChipNoModel: "No validated model — capture still works",
  statusNoModel: "No model",
  status: "VERIFIED" as const,
  source: "web/src/inference/plain.ts:40, web/src/ui/ShopperResult.tsx:69, web/src/ui/CameraView.tsx:229,246",
} as const;
