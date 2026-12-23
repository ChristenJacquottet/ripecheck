# Handoff

*The original 2026-10-29 handoff for the first build, kept for provenance. The current state of the project is in [README.md](../README.md) and [VERIFICATION.md](VERIFICATION.md).*

Starting state: this specification packet and synthetic interface-test cases. No source implementation, model, media, dependencies or test runner is installed. Build a small React/TypeScript camera application; choose a simple maintained setup, inspect current official docs and pin dependencies during implementation.

Implement capture/upload/crop first. Keep the inference adapter unavailable by default. Test its contract with explicit synthetic adapters. Do not spend this task attempting to infer historic class order or searching for random weights. Model recovery is a separate owner follow-up.

Historic defects to avoid: returning false on missing model and displaying “not ripe”; model/camera effects retriggering from state dependencies; capturing decorative canvas overlays; leaking media tracks or animation/tensor resources; assuming a fixed hue interval proves ripeness.

No paid service or upload destination is configured. Retain local image processing. Add docs/VERIFICATION.md with real observed checks and remaining hardware/model gaps; update README maturity accurately.
