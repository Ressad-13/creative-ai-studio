// swift-tools-version:6.0
// Creative AI Studio native iOS application (SwiftUI), DEC-014.
//
// CreativeAIStudioCore: view models, validation, upload queue, token storage. Pure Swift
//   with Observation: builds and is tested on Linux (`swift test`).
// CreativeAIStudioUI: SwiftUI views. Every file is wrapped in `#if canImport(SwiftUI)`, so
//   on Linux the target compiles to nothing; it is only built on the owner's Mac (Xcode).
// App/CreativeAIStudioApp.swift: the @main entry, compiled by the Xcode app target
//   (project.yml, XcodeGen), not by this package.
import PackageDescription

let package = Package(
    name: "CreativeAIStudio",
    defaultLocalization: "en",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "CreativeAIStudioCore", targets: ["CreativeAIStudioCore"]),
        .library(name: "CreativeAIStudioUI", targets: ["CreativeAIStudioUI"]),
    ],
    dependencies: [
        .package(path: "../CreativeAIStudioAPI"),
    ],
    targets: [
        .target(
            name: "CreativeAIStudioCore",
            dependencies: [
                .product(name: "CreativeAIStudioClient", package: "CreativeAIStudioAPI"),
                // The generated client, for the operation log list (GET .../operations),
                // which the hand-written StudioService does not wrap.
                .product(name: "CreativeAIStudioAPI", package: "CreativeAIStudioAPI"),
            ]
        ),
        .target(
            name: "CreativeAIStudioUI",
            dependencies: ["CreativeAIStudioCore"]
        ),
        .testTarget(
            name: "CreativeAIStudioCoreTests",
            dependencies: [
                "CreativeAIStudioCore",
                .product(name: "CreativeAIStudioClient", package: "CreativeAIStudioAPI"),
            ]
        ),
    ]
)
