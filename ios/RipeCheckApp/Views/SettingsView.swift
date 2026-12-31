import RipeCheckCore
import SwiftUI
#if FIELD_COLLECTOR
import RipeCheckFieldCollectorCore
#endif

#if !FIELD_COLLECTOR
/// Pages the public app links to. They open in Safari or Mail; the app itself makes no requests.
enum AppLinks {
    static let privacyPolicy = URL(string: "https://ripecheck-landing.vercel.app/privacy")!
    static let evidence = URL(string: "https://ripecheck-landing.vercel.app/evidence")!
    static let support = URL(string: "mailto:info@christenjacquottet.com")!
}
#endif

struct SettingsView: View {
    @ObservedObject var viewModel: AppViewModel
    @Environment(\.dismiss) private var dismiss

    @State private var showingSampleDrawer: Bool = false
    #if FIELD_COLLECTOR
    @State private var syncEnabled: Bool = false
    @State private var supabaseURLText: String = ""
    @State private var accessTokenText: String = ""
    @State private var apiKeyText: String = ""
    #endif

    var body: some View {
        NavigationStack {
            Form {
                inferenceModeSection
                #if FIELD_COLLECTOR
                fieldCollectorToggleSection
                #endif
                samplesSection
                privacyPromisesSection
                #if FIELD_COLLECTOR
                privateOwnerSyncSection
                #else
                aboutSection
                #endif
            }
            .scrollContentBackground(.hidden)
            .background(RipeCheckTheme.paper.ignoresSafeArea())
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { dismiss() }
                        .foregroundStyle(RipeCheckTheme.hass)
                }
            }
            #if FIELD_COLLECTOR
            .onAppear {
                syncEnabled = viewModel.syncConfig.isEnabled
                supabaseURLText = viewModel.syncConfig.supabaseURL?.absoluteString ?? ""
                accessTokenText = viewModel.syncConfig.accessToken ?? ""
                apiKeyText = viewModel.syncConfig.apiKey ?? ""
            }
            #endif
            .sheet(isPresented: $showingSampleDrawer) {
                ProceduralSampleSheet(viewModel: viewModel)
                    .presentationDetents([.medium, .large])
            }
        }
        .presentationDetents([.large])
        .modifier(SheetCornerRadiusModifier(radius: RipeCheckTheme.radiusSheet))
    }

    private var inferenceModeSection: some View {
        Section {
            #if DEBUG || FIELD_COLLECTOR
            Picker("Mode", selection: $viewModel.appMode) {
                Text("Standard (Released only)").tag(AppMode.local)
                Text("Evaluation (Candidate · Unvalidated)").tag(AppMode.evaluation)
                Text("Simulation (Fixture · Simulated)").tag(AppMode.simulation)
            }
            .pickerStyle(.inline)
            .tint(RipeCheckTheme.hass)
            #else
            HStack {
                Text("Mode")
                Spacer()
                Text("Standard (Released only)")
                    .foregroundStyle(RipeCheckTheme.moss)
            }
            #endif

            HStack {
                Text("Active Engine")
                Spacer()
                Text(viewModel.modelStatusLabel)
                    .font(RipeCheckTheme.mono(12))
                    .foregroundStyle(RipeCheckTheme.moss)
            }
        } header: {
            Text("Model & Honesty Contract")
        } footer: {
            #if DEBUG || FIELD_COLLECTOR
            Text("Standard mode only runs a model that passed the real-fruit release gate. None has passed, so Standard mode reports \"RipeCheck doesn't rate ripeness\". Evaluation badges every answer Unvalidated; Simulation runs the synthetic fixture and badges every answer Simulated.")
            #else
            Text("Standard mode only runs a model that passed the real-fruit release gate. None has passed, so RipeCheck checks the photo and says it doesn't rate ripeness, instead of guessing.")
            #endif
        }
    }

    private var samplesSection: some View {
        Section("Pipeline Walkthrough") {
            Button {
                showingSampleDrawer = true
            } label: {
                Label("Try a Drawn Sample", systemImage: "leaf.fill")
                    .foregroundStyle(RipeCheckTheme.hass)
            }
        }
    }

    private var privacyPromisesSection: some View {
        Section("Privacy Architecture") {
            #if FIELD_COLLECTOR
            Label("Local field captures stay on this iPhone (excluded from iCloud backup). Network is used only for Owner Sync when you turn it on.", systemImage: "iphone.gen3")
            Label("Field Collector strips GPS EXIF & thumbnails before saving locally", systemImage: "location.slash.fill")
            #else
            Label("Pixels stay in memory on this device. Zero network calls.", systemImage: "iphone.gen3")
            Label("Zero analytics, remote fonts, or cross-origin requests", systemImage: "hand.raised.fill")
            #endif
            Label("ripecheck-preprocess-v1 verified against shared golden vectors", systemImage: "checkmark.seal.fill")
        }
        .font(.subheadline)
        .foregroundStyle(RipeCheckTheme.ink)
    }

    #if !FIELD_COLLECTOR
    private var aboutSection: some View {
        Section {
            Link(destination: AppLinks.privacyPolicy) {
                Label("Privacy Policy", systemImage: "hand.raised")
            }
            Link(destination: AppLinks.evidence) {
                Label("Evaluation Evidence", systemImage: "chart.bar.doc.horizontal")
            }
            Link(destination: AppLinks.support) {
                Label("Contact Support", systemImage: "envelope")
            }
        } header: {
            Text("About")
        } footer: {
            Text("These open in your browser or mail app. RipeCheck itself makes no network calls.")
        }
        .tint(RipeCheckTheme.hass)
    }
    #endif

    #if FIELD_COLLECTOR
    private var fieldCollectorToggleSection: some View {
        Section {
            Toggle("Show Field Collector in viewfinder", isOn: $viewModel.fieldCollectorEnabled)
                .tint(RipeCheckTheme.hass)
        } header: {
            Text("Private Owner Tools")
        } footer: {
            Text("Shows the Field Collector button in the top-left of the camera viewfinder and enables local photo + ground-truth logging.")
        }
    }

    private var privateOwnerSyncSection: some View {
        Section {
            HStack {
                Image(systemName: viewModel.syncConfig.isConfiguredAndEnabled ? "icloud.and.arrow.up.fill" : "iphone")
                    .foregroundStyle(viewModel.syncConfig.isConfiguredAndEnabled ? RipeCheckTheme.hass : RipeCheckTheme.moss)
                Text(viewModel.syncConfig.isConfiguredAndEnabled ? "Owner Sync configured (manual trigger)" : "Stays on this iPhone")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(viewModel.syncConfig.isConfiguredAndEnabled ? RipeCheckTheme.hass : RipeCheckTheme.moss)
            }

            Toggle("Enable Private Owner Sync", isOn: $syncEnabled)
                .tint(RipeCheckTheme.hass)

            if syncEnabled {
                TextField("Supabase Project URL (https://…)", text: $supabaseURLText)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

                SecureField("Owner Session JWT (required)", text: $accessTokenText)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()

                SecureField("Supabase Publishable Key (required)", text: $apiKeyText)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }

            Button("Save Sync Configuration") {
                let parsedURL = URL(string: supabaseURLText.trimmingCharacters(in: .whitespacesAndNewlines))
                let config = PrivateOwnerSyncConfig(
                    isEnabled: syncEnabled,
                    supabaseURL: parsedURL,
                    accessToken: accessTokenText,
                    apiKey: apiKeyText
                )
                viewModel.saveSyncConfig(config)
            }
            .foregroundStyle(RipeCheckTheme.hass)

            if viewModel.syncConfig.isEnabled || viewModel.syncConfig.supabaseURL != nil {
                Button("Clear Keychain Credentials", role: .destructive) {
                    viewModel.clearSyncCredentials()
                    syncEnabled = false
                    supabaseURLText = ""
                    accessTokenText = ""
                    apiKeyText = ""
                }
            }

            if let msg = viewModel.syncStatusMessage {
                Text(msg)
                    .font(.caption)
                    .foregroundStyle(RipeCheckTheme.moss)
            }
        } header: {
            Text("Private Owner Sync (Opt-in Only)")
        } footer: {
            Text("Compiled only into the private RipeCheckFieldCollector target and disabled by default. Credentials are stored strictly in the device Keychain.")
        }
    }
    #endif
}
