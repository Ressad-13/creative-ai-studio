// swift-tools-version:6.0
// Creative AI Studio API client for the native iOS application.
//
// CreativeAIStudioAPI: types and client generated at build time by Apple's
//   swift-openapi-generator build plugin from Sources/CreativeAIStudioAPI/openapi.json,
//   a symbolic link to contracts/openapi.json (single source of truth, never copied).
// CreativeAIStudioClient: hand-written layer (configuration, bearer token middleware
//   with a single refresh on 401, error mapping to the ErrorResponse codes, uploads).
//
// Builds and tests on Linux with the Swift 6.4 toolchain: `swift build` and `swift test`.
import PackageDescription

let package = Package(
    name: "CreativeAIStudioAPI",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "CreativeAIStudioAPI", targets: ["CreativeAIStudioAPI"]),
        .library(name: "CreativeAIStudioClient", targets: ["CreativeAIStudioClient"]),
    ],
    dependencies: [
        // All Apache-2.0, published by Apple on GitHub; no binary dependency.
        .package(url: "https://github.com/apple/swift-openapi-generator", exact: "1.14.4"),
        .package(url: "https://github.com/apple/swift-openapi-runtime", from: "1.13.4"),
        .package(url: "https://github.com/apple/swift-openapi-urlsession", from: "1.4.0"),
        .package(url: "https://github.com/apple/swift-http-types", from: "1.8.0"),
    ],
    targets: [
        .target(
            name: "CreativeAIStudioAPI",
            dependencies: [
                .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
            ],
            plugins: [
                .plugin(name: "OpenAPIGenerator", package: "swift-openapi-generator"),
            ]
        ),
        .target(
            name: "CreativeAIStudioClient",
            dependencies: [
                "CreativeAIStudioAPI",
                .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
                .product(name: "OpenAPIURLSession", package: "swift-openapi-urlsession"),
                .product(name: "HTTPTypes", package: "swift-http-types"),
            ]
        ),
        .testTarget(
            name: "CreativeAIStudioClientTests",
            dependencies: [
                "CreativeAIStudioAPI",
                "CreativeAIStudioClient",
                .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
                .product(name: "HTTPTypes", package: "swift-http-types"),
            ],
            resources: [.copy("Samples")]
        ),
    ]
)
