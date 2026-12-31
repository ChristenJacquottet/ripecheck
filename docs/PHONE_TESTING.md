# Testing on your phone (and in a store)

Browsers only allow camera access on **https** pages (or `localhost`), so a phone needs one of the setups below. Nothing is uploaded in any of them: the page's Content-Security-Policy forbids it.

## Option A — your computer on the same Wi-Fi (free, private)

```bash
cd web
npm ci
npm run phone                     # builds, then serves https on your LAN and prints the URL
npm run phone -- --mode evaluation   # open the candidate-model mode directly
```

On the phone, open the printed `https://192.168.x.x:4443/` address and accept the self-signed certificate warning once:

- **iOS Safari:** tap *Show Details* → *visit this website*.
- **Android Chrome:** tap *Advanced* → *Proceed*.

Allow camera access when asked.

To try a trained candidate model, copy its directory (`model.json` + `model.onnx`) to `web/public/models/candidate/` before running `npm run phone -- --mode evaluation`. That folder is git-ignored. Every result is then labelled *Unvalidated*.

This works on Windows too (PowerShell or cmd). If the phone can't connect, allow Node through the Windows Defender Firewall for private networks.

## Option B — a hosted preview

The app is a static site (`web/dist`):

- **GitHub Pages:** works from a public repo, or from a private repo on a paid plan. The site itself is always publicly reachable. Run the manual "Deploy demo to GitHub Pages" workflow.
- **Cloudflare Pages, Netlify or Vercel:** build command `cd web && npm ci && npm run build`, output `web/dist`. Free tiers can deploy private repos; the URL is public but unlisted.

## Install it like an app

Once it's open over https:

- **iOS Safari:** *Share → Add to Home Screen*.
- **Android Chrome:** *⋮ → Install app*.

It launches full-screen with its own icon.

## What to try

1. **Scan an avocado.** The rear camera opens full-screen and the square frames the main object by itself. Only the pixels inside the rounded square are analysed.
2. **Live scan.** With a model (simulation or evaluation mode), the chip under the square updates a few times a second. The brackets turn green when the reading is stable for three frames.
3. **Capture.** Tap the white shutter. The square becomes the crop, and the result appears automatically (you can switch that off in Settings). Drag the square to re-crop (this clears the answer), then *Analyse*. *New scan* starts the next fruit.
4. **Torch.** The flashlight button appears only on phones whose browser exposes it (most Android Chrome; not iOS Safari as of writing — unverified).
5. **Settings (sliders icon).**
   - live scan on/off and rate;
   - analyse after capture;
   - scan square size;
   - debug overlay (frame size, crop pixels, inference latency);
   - field test mode;
   - model mode.

## Field test in a store or at home

This produces the **phone-domain test set** that the release gate needs (see [DATA_PROTOCOL.md](DATA_PROTOCOL.md) and [TRAINING_PLAN.md](TRAINING_PLAN.md)).

1. Settings → turn on **Field test mode**.
2. Give each fruit an ID you can track: a sticker on the bag, a tray position, or a shelf label in a store. Don't put the sticker in the square.
3. Scan or capture each fruit, then enter its **Fruit ID** and tap **Log + save photo**. The photo is downloaded to the phone, and the result, crop and model are added to a local log.
4. Settings → **Export** downloads `ripecheck-field-log-<date>.jsonl`.
5. Record the ground truth later: the day each fruit is ready by firmness or cut check.
6. Copy the photos, the log and a ground-truth CSV to the training machine and run `uv run ripecheck-ml datasets import-field …` (documented in `ml/README.md`).

**In a store** you usually can't learn the fruit's later ripeness, so store captures are good for checking robustness (lighting, backgrounds, "is this one avocado?") but not for accuracy. Accuracy needs fruit you take home and track.

## Device checklist to report back

Record your results in [VERIFICATION.md](VERIFICATION.md#2-device-checks-not-yet-run-unverified):

- [ ] Permission prompt, then allow; and the deny path
- [ ] Rear camera chosen by default; front/rear switch
- [ ] Rotate the phone while scanning, then capture
- [ ] 10 captures in a row (the camera indicator turns off after each capture or close)
- [ ] Swipe up and down on the camera view: the page behind does not move and the browser toolbars stay put; after closing, *Scan an avocado* is on screen
- [ ] VoiceOver (iOS) / TalkBack (Android): focus starts on the camera, swiping never reaches the page behind it, and after capture the answer is read first
- [ ] Torch toggle (where shown)
- [ ] Live scan latency in the debug overlay, and how warm the phone gets after 2 minutes
- [ ] Add to Home Screen, then launch full-screen
- [ ] Field log export opens in Files/Downloads
