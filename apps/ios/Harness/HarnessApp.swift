import Network
import SwiftUI

@main
struct HarnessApp: App {
    @State private var sessionStore: PreviewSessionStore
    @State private var preferences: PreviewAppPreferences

    init() {
        let shared = PreviewAppPreferences()
        _preferences = State(initialValue: shared)
        _sessionStore = State(initialValue: PreviewSessionStore(preferences: shared))
    }
    @State private var networkWatcher = NetworkRecoveryWatcher()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootNavigationView(store: sessionStore, preferences: preferences)
                .onAppear {
                    networkWatcher.start {
                        Task { @MainActor in
                            sessionStore.onNetworkRestored()
                        }
                    }
                }
                .onChange(of: scenePhase) { _, phase in
                    switch phase {
                    case .background:
                        sessionStore.onAppBackground()
                    case .active:
                        sessionStore.onAppForeground()
                    default:
                        break
                    }
                }
        }
    }
}

private final class NetworkRecoveryWatcher {
    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "com.harness.network.monitor")
    private var started = false
    private var wasUnsatisfied = false

    func start(onRestored: @escaping @Sendable () -> Void) {
        guard !started else { return }
        started = true
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            if path.status == .unsatisfied {
                self.wasUnsatisfied = true
            } else if path.status == .satisfied, self.wasUnsatisfied {
                self.wasUnsatisfied = false
                onRestored()
            }
        }
        monitor.start(queue: queue)
    }

    deinit {
        monitor.cancel()
    }
}
