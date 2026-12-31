# RipeCheck TestFlight & Signing Guide

Two separate tracks. Do the public one first.

| Track | Target | Who can install it | Distribute as |
| --- | --- | --- | --- |
| **Public** | `RipeCheck` | Internal testers, then external testers after Beta App Review | **App Store Connect** |
| **Private** | `RipeCheckFieldCollector` | You, through internal testing only | **TestFlight Internal Only** |

Status: neither app has run on a physical iPhone, and nothing has been uploaded.

## Configured Project Metadata

| Target | Bundle Identifier | Version / Build | Purpose | Network / Collector |
| --- | --- | --- | --- | --- |
| `RipeCheck` | `com.christenjacquottet.ripecheck` | `0.1.0` (`1`) | Public on-device consumer app | **Zero** Field Collector, Supabase, or `URLSession` upload symbols; no active model bundled |
| `RipeCheckFieldCollector` | `com.christenjacquottet.ripecheck.fieldcollector` | `0.1.0` (`1`) | Private owner field data collection (`FIELD_COLLECTOR`) | Local-first GPS-stripped capture log + opt-in Keychain-configured Owner Sync |

Both plists (`ios/RipeCheckApp/Info.plist` and `ios/RipeCheckApp/Info-FieldCollector.plist`) configure:
- `CFBundleShortVersionString = $(MARKETING_VERSION)` (`0.1.0`) and `CFBundleVersion = $(CURRENT_PROJECT_VERSION)` (`1`)
- `ITSAppUsesNonExemptEncryption = false` (avoids App Store Connect export-compliance delays on TestFlight)
- `UIRequiresFullScreen = true` (prevents `ITMS-90474` on the portrait-locked universal `RipeCheckFieldCollector` build; `RipeCheck` is iPhone-only)
- `NSCameraUsageDescription` and `NSPhotoLibraryUsageDescription`
- Opaque `1024x1024` RGB App Icon (`ios/RipeCheckApp/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png`)
- Automatic code signing (`CODE_SIGN_STYLE = Automatic`, `DEVELOPMENT_TEAM = 79ZMFN56R2`)

`RipeCheck` builds for iPhone only (`TARGETED_DEVICE_FAMILY = 1`). The iPad layout has never been tested, so it is not shipped.

## Privacy Manifests

App Store Connect does not accept an app that calls a required-reason API without declaring why. Each target bundles its own `PrivacyInfo.xcprivacy`:

| Target | File | Declares |
| --- | --- | --- |
| `RipeCheck` | `ios/RipeCheckApp/PrivacyInfo.xcprivacy` | File timestamps, `C617.1`: `ModelMetadata.swift` calls `lstat` on model files inside the app |
| `RipeCheckFieldCollector` | `ios/FieldCollectorApp/PrivacyInfo.xcprivacy` | The same, plus `UserDefaults`, `CA92.1`: the owner-sync switch |

- Both declare no tracking and no collected data.
- Both files must keep the name `PrivacyInfo.xcprivacy`, so they live in separate folders. Give each one membership in its own target only.
- Owner Sync sends the owner's photos to the owner's own Supabase project. If anyone else is ever given that build, declare photos as collected data first.
- `testPublicAppBundlesItsPrivacyManifestAndTargetsIPhoneOnly` fails if the public manifest drops out of the target.
- If you add an API from [Apple's list](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api), add its reason here too.

## Signing

Signing is automatic with Team ID `79ZMFN56R2`. Never export or commit keys.

> **One-time Xcode account step required before signed archive:** If `xcodebuild archive -allowProvisioningUpdates` reports `No Accounts: Add a new account in Accounts settings` / `No profiles for '<bundle ID>' were found`, sign in once in Xcode (or supply an App Store Connect API key at archive time — never commit `.p8` keys or `.mobileprovision` profiles).

## Public Track — `RipeCheck`

1. Run it on your iPhone first: **RipeCheck** scheme, your phone, **⌘R**. Record what you see in [`docs/VERIFICATION.md`](../docs/VERIFICATION.md).
2. In [App Store Connect](https://appstoreconnect.apple.com), choose **Apps -> + -> New App**: iOS, name `RipeCheck`, bundle ID `com.christenjacquottet.ripecheck`, SKU `ripecheck-ios-01`.
3. Select the **RipeCheck** scheme and **Any iOS Device (arm64)**, then **Product -> Archive**.
4. In Organizer, click **Validate App** and fix anything it reports.
5. Click **Distribute App -> App Store Connect**. Do **not** choose *TestFlight Internal Only*: that build can never go to external testers.
6. Add the build to an internal group and use it for a few days.
7. For external testers, fill in **Test Information**, add the build to an external group and submit it for Beta App Review.

For a command-line upload, copy `ios/ExportOptions-TestFlight.plist` and set `testFlightInternalTestingOnly` to `false`. The committed file is for the private track.

**Test Information:**

- Privacy policy: `https://ripecheck-landing.vercel.app/privacy`
- Support: `info@christenjacquottet.com`

**Tell the reviewer, in the review notes:**

- No login, purchases or special hardware. Point the camera at any fruit-sized object and tap the shutter.
- The app frames the main object and reports on photo quality. It does not identify the object.
- Without a camera: **Settings -> Try a Drawn Sample**. These are labelled drawings, not photos.
- It does not rate ripeness, by design. The evaluation is public at `https://ripecheck-landing.vercel.app/evidence`.
- Do not offer a demo of ripeness results. Simulation mode is compiled out of Release builds.

## Private Track — `RipeCheckFieldCollector`

### Option A — Xcode Organizer (Fastest)

1. Create the private app record in [App Store Connect](https://appstoreconnect.apple.com) -> **Apps -> + -> New App**:
   - Platform: **iOS**
   - Name: **RipeCheck Field** (for internal testing only)
   - Bundle ID: register/select `com.christenjacquottet.ripecheck.fieldcollector`
   - SKU: e.g. `ripecheck-fieldcollector-01`
2. Open `ios/RipeCheck.xcodeproj` in Xcode on MacBook Pro.
3. Open **Xcode -> Settings -> Accounts**, sign in with your Apple ID for Team `79ZMFN56R2`, and confirm **Signing & Capabilities** on `RipeCheckFieldCollector` shows **Automatically manage signing** with Team `Christen Jacquottet (79ZMFN56R2)`.
4. Select the **`RipeCheckFieldCollector`** scheme and **Any iOS Device (arm64)**.
5. Choose **Product -> Archive**.
6. In Organizer, click **Distribute App -> TestFlight Internal Only**.
7. On your iPhone, install the build from the **TestFlight** app.

### Option B — CLI Archive & Upload (`xcodebuild`)

Never write `.xcarchive` or `.ipa` files inside the git repository; place build artifacts under `/tmp/`.

#### 1. Signed archive (after Xcode account sign-in)

```bash
xcodebuild archive \
  -project ios/RipeCheck.xcodeproj \
  -scheme RipeCheckFieldCollector \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath /tmp/RipeCheckFieldCollector.xcarchive \
  -allowProvisioningUpdates
```

Or using an App Store Connect API key stored strictly outside the repo (never committed):

```bash
xcodebuild archive \
  -project ios/RipeCheck.xcodeproj \
  -scheme RipeCheckFieldCollector \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath /tmp/RipeCheckFieldCollector.xcarchive \
  -allowProvisioningUpdates \
  -authenticationKeyPath /path/to/AuthKey_KEYID.p8 \
  -authenticationKeyID YOUR_KEY_ID \
  -authenticationKeyIssuerID YOUR_ISSUER_UUID
```

#### 2. Upload to TestFlight using `ios/ExportOptions-TestFlight.plist`

```bash
xcodebuild -exportArchive \
  -archivePath /tmp/RipeCheckFieldCollector.xcarchive \
  -exportOptionsPlist ios/ExportOptions-TestFlight.plist \
  -exportPath /tmp/RipeCheckFieldCollector-Export \
  -allowProvisioningUpdates
```

(Pass the same `-authenticationKeyPath`, `-authenticationKeyID`, and `-authenticationKeyIssuerID` flags if authenticating headless via App Store Connect API key.)

## Pre-Upload Checklist

1. **Bump build number** (`CURRENT_PROJECT_VERSION`) for each subsequent TestFlight upload.
2. **Never distribute `RipeCheckFieldCollector` publicly** — keep it in an **Internal Testing** group only (`testFlightInternalTestingOnly = true` in `ios/ExportOptions-TestFlight.plist`).
3. **Verify public target isolation** before archiving `RipeCheck`:
   ```bash
   nm -gU /tmp/RipeCheck-unsigned.xcarchive/Products/Applications/RipeCheck.app/RipeCheck \
     | grep -iE 'FieldCollector|PrivateOwnerSync|Supabase|URLSession|KeychainCredentials' || echo "CLEAN"
   strings /tmp/RipeCheck-unsigned.xcarchive/Products/Applications/RipeCheck.app/RipeCheck \
     | grep -iE 'supabase|field-captures|field_captures|field_fruits|PrivateOwnerSync|KeychainCredentials|sb_secret_|service_role' || echo "CLEAN"
   ```
4. **Never bundle an unvalidated model** in `RipeCheck` (`ios/RipeCheckApp/Models/active/` remains empty and git-ignored until a model passes the real-fruit release gate in `docs/EVALUATION.md`).
