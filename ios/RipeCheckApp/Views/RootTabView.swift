import SwiftUI

/// Camera-first root container: always opens to the full-screen Skin-side viewfinder,
/// with Result, Settings, and (in `RipeCheckFieldCollector` builds only) Field Collector
/// presented as system-appearance sheets.
struct RootTabView: View {
    @StateObject private var viewModel = AppViewModel()
    #if FIELD_COLLECTOR
    @State private var showingFieldCollector: Bool = false
    #endif
    @State private var showingSettings: Bool = false

    var body: some View {
        scannerRoot
        .tint(RipeCheckTheme.hass)
        .sheet(item: $viewModel.activeAnalysis) { analysis in
            AnalysisResultSheet(analysis: analysis, viewModel: viewModel)
        }
        #if FIELD_COLLECTOR
        .sheet(isPresented: $showingFieldCollector) {
            FieldCollectorView(viewModel: viewModel)
        }
        #endif
        .sheet(isPresented: $showingSettings) {
            SettingsView(viewModel: viewModel)
        }
        .alert(
            "RipeCheck",
            isPresented: Binding(
                get: { viewModel.alertErrorMessage != nil },
                set: { if !$0 { viewModel.alertErrorMessage = nil } }
            )
        ) {
            Button("OK", role: .cancel) {
                viewModel.alertErrorMessage = nil
            }
        } message: {
            Text(viewModel.alertErrorMessage ?? "")
        }
    }

    @ViewBuilder
    private var scannerRoot: some View {
        #if FIELD_COLLECTOR
        ScannerView(
            viewModel: viewModel,
            onOpenFieldCollector: { showingFieldCollector = true },
            onOpenSettings: { showingSettings = true }
        )
        #else
        ScannerView(
            viewModel: viewModel,
            onOpenSettings: { showingSettings = true }
        )
        #endif
    }
}
