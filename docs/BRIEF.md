# Build brief

## User and purpose
Explore what a browser camera can reveal about an avocado image. The first useful deliverable is a dependable mobile camera/upload interface with a separately testable inference boundary. Treat ripeness prediction as an unvalidated research question.

## First journey
Start Camera → permission prompt → live rear-camera preview → align fruit → capture → adjust crop → analyze → inspect result or explicit unavailable state → try again. Upload Image provides the same crop/analyze flow when a camera is unavailable. Keep image pixels local in the default mode.

## Capture requirements
Only start capture after a user action. Stop media tracks when leaving/resetting; cancel animation loops and dispose intermediate tensors. Capture raw video pixels separately from decorative overlays. Handle mobile orientation, zero-size media, denied permission, absent camera, unsupported image types and decode failures. Use an explicit crop rectangle before preprocessing. Do not assume the guide ellipse segments the fruit.

## Model boundary
Define a documented adapter contract for preprocessing, model metadata, class labels, output shape and uncertainty. Metadata must specify normalization, input dimensions, class order and version. A missing/invalid model, unknown class map, malformed output or failed inference returns unavailable/error; none can map to “unripe.” A confidence threshold is not validated accuracy. Reject empty/NaN/out-of-range results. Allow an explicit uncertain result where supported; do not invent a probability from a color heuristic.

The historic UI attempted TensorFlow.js 224×224 RGB inference. Use that as context, not a verified specification for missing weights. No weights or compatible class map are supplied. Do not download random weights and call them the recovered model. If the owner later provides a documented model, add it behind the adapter and separately test compatibility and real-world performance.

## Experimental baseline (optional after core journey)
A color inspector can display crop hue, saturation and brightness under a label such as “Color experiment — not a ripeness result.” Do not reproduce the old fixed hue thresholds as a reliable classifier. A fake model adapter is permitted only in tests or an unmistakably labeled simulation mode.

## Design direction
A compact mobile-first camera tool, generous framing, clear capture/reset controls and restrained avocado-green accents. Keep results legible. Put the missing-model explanation where the result would appear; avoid an impressive-looking success screen backed by a mock. Respect reduced motion and keyboard operation for upload/crop actions.

## Not in v1
Model training, gathering/scraping datasets, field-accuracy claims, edible/safe-to-eat advice, store integration, paid vision APIs, cloud image storage and a production classification service.
