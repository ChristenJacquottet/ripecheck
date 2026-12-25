# RipeCheck TestFlight & Signing Guide

This guide covers archiving and uploading `RipeCheckFieldCollector` (private owner internal TestFlight build) and `RipeCheck` (public on-device build) to App Store Connect / TestFlight.

## Configured Project Metadata

| Target | Bundle Identifier | Version / Build | Purpose | Network / Collector |
| --- | --- | --- | --- | --- |
| `RipeCheck` | `com.christenjacquottet.ripecheck` | `0.1.0` (`1`) | Public on-device consumer app | **Zero** Field Collector, Supabase, or `URLSession` upload symbols; no active model bundled |
| `RipeCheckFieldCollector` | `com.christenjacquottet.ripecheck.fieldcollector` | `0.1.0` (`1`) | Private owner field data collection (`FIELD_COLLECTOR`) | Local-first GPS-stripped capture log + opt-in Keychain-configured Owner Sync |

Both plists (`ios/RipeCheckApp/Info.plist` and `ios/RipeCheckApp/Info-FieldCollector.plist`) configure:
- `CFBundleShortVersionString = $(MARKETING_VERSION)` (`0.1.0`) and `CFBundleVersion = $(CURRENT_PROJECT_VERSION)` (`1`)
- `ITSAppUsesNonExemptEncryption = false` (avoids App Store Connect export-compliance delays on TestFlight)
- `UIRequiresFullScreen = true` (prevents `ITMS-90474` on portrait-locked universal iPhone/iPad builds)
- `NSCameraUsageDescription` and `NSPhotoLibraryUsageDescription`
- Opaque `1024x1024` RGB App Icon (`ios/RipeCheckApp/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png`)
- Automatic code signing (`CODE_SIGN_STYLE = Automatic`, `DEVELOPMENT_TEAM = 79ZMFN56R2`)

## Detected Signing Environment (MacBook Pro)

Local keychain identities verified via `security find-identity -v -p codesigning` (public metadata only; never export or commit keys):
- `Apple Development: Created via API (5DQ63Z9K2C)` — Team ID `79ZMFN56R2` (`Christen Jacquottet`, Store-capable paid Apple Developer team)

> **One-time Xcode account step required before signed archive:** If `xcodebuild archive -allowProvisioningUpdates` reports `No Accounts: Add a new account in Accounts settings` / `No profiles for 'com.christenjacquottet.ripecheck.fieldcollector' were found`, sign in once in Xcode (or supply an App Store Connect API key at archive time — never commit `.p8` keys or `.mobileprovision` profiles).

## Option A — Archive & Upload via Xcode Organizer (Fastest)

1. Create the private app record in [App Store Connect](https://appstoreconnect.apple.com) -> **Apps -> + -> New App**:
   - Platform: **iOS**
   - Name: **RipeCheck Field** (for internal testing only)
   - Bundle ID: register/select `com.christenjacquottet.ripecheck.fieldcollector`
   - SKU: e.g. `ripecheck-fieldcollector-01`
2. Open `ios/RipeCheck.xcodeproj` in Xcode on MacBook Pro.
3. Open **Xcode -> Settings -> Accounts**, sign in with your Apple ID for Team `79ZMFN56R2`, and confirm **Signing & Capabilities** on `RipeCheckFieldCollector` shows **Automatically manage signing** with Team `Christen Jacquottet (79ZMFN56R2)`.
4. Select the **`RipeCheckFieldCollector`** scheme and **Any iOS Device (arm64)**.
5. Choose **Product -> Archive**.
6. In Organizer, click **Distribute App -> TestFlight & App Store -> Upload** (internal testing only).
7. On your iPhone, install the build from the **TestFlight** app.

## Option B — CLI Archive & Upload (`xcodebuild`)

Never write `.xcarchive` or `.ipa` files inside the git repository; place build artifacts under `/tmp/`.

### 1. Signed archive (after Xcode account sign-in)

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

### 2. Upload to TestFlight using `ios/ExportOptions-TestFlight.plist`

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
