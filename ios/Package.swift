// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "RipeCheckCore",
    platforms: [
        .iOS(.v16),
        .macOS(.v13),
    ],
    products: [
        /// Public on-device core: zero networking, zero collector persistence, zero cloud sync.
        .library(
            name: "RipeCheckCore",
            targets: ["RipeCheckCore"]
        ),
        /// Private owner Field Collector core: linked ONLY by the `RipeCheckFieldCollector` target.
        .library(
            name: "RipeCheckFieldCollectorCore",
            targets: ["RipeCheckFieldCollectorCore"]
        ),
    ],
    targets: [
        .target(
            name: "RipeCheckCore",
            path: "Sources/RipeCheckCore"
        ),
        .target(
            name: "RipeCheckFieldCollectorCore",
            dependencies: ["RipeCheckCore"],
            path: "Sources/RipeCheckFieldCollectorCore"
        ),
        .testTarget(
            name: "RipeCheckCoreTests",
            dependencies: ["RipeCheckCore"],
            path: "Tests/RipeCheckCoreTests"
        ),
        .testTarget(
            name: "RipeCheckFieldCollectorCoreTests",
            dependencies: ["RipeCheckCore", "RipeCheckFieldCollectorCore"],
            path: "Tests/RipeCheckFieldCollectorCoreTests"
        ),
    ]
)
