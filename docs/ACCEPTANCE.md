# Acceptance criteria

## Automated checks
- Camera state machine handles idle, requesting, streaming, captured, analyzing, result, unavailable and error without overlapping capture sessions.
- Track stop and animation/tensor cleanup occur on retry, source change and unmount; repeated capture does not accumulate active streams.
- Crop coordinates map correctly to original pixels across scaling/orientation. Overlay pixels are absent from inference input.
- Image uploads reject invalid files and zero-size content and recover without a full reload.
- The adapter refuses absent model metadata, unknown class order, incompatible dimensions, malformed shape, NaN values and inference errors.
- Missing model never displays a ripe/unripe conclusion. Fixture results carry a simulation label.
- Color statistics, if implemented, are labeled experimental measurements, never classifier confidence or food-quality advice.
- No image upload/network request occurs in default local mode; record how this was tested.

## Browser/device checks
Test upload → crop → analyze unavailable → retry on a desktop browser. Test camera permission acceptance and denial, rotation, rear camera selection and repeated captures on a real supported mobile browser where available. Browser mocks are not real camera acceptance. If hardware is unavailable, report the device check as unverified.

## Model evaluation gate
Model readiness remains blocked until weights, class mapping, preprocessing contract and data provenance exist. Real-world accuracy requires a fresh documented evaluation with ground truth and representative conditions. Do not manufacture that evaluation during UI implementation or use the historic training transcript as new evidence.

## Delivery
Fresh-clone setup and actual commands; screenshots of capture, crop and unavailable states; tests and verification report separating software checks, hardware checks and model evaluation. An honest working capture experiment with unavailable inference is an acceptable scoped delivery; a fake working detector is not.
