// NOT COMPILED ON LINUX: CoreImage, ImageIO and Photos exist only on Apple platforms, so
// this file compiles to nothing in the Linux build and has never been built or run (needs
// macOS + Xcode). PhotoExportQueue, which calls it through PhotoExportEncoder and
// PhotoLibrarySaving, is tested on Linux with fakes.
#if canImport(CoreImage) && canImport(ImageIO)
import CoreImage
import Foundation
import ImageIO

/// Renders the edit plan with CoreImagePhotoRenderer, downscales to the requested size and
/// encodes JPEG, HEIC or PNG in sRGB, on the device.
public struct CoreImagePhotoExportEncoder: PhotoExportEncoder {
    private let renderer = CoreImagePhotoRenderer()

    public init() {}

    public func supports(_ format: PhotoExportFormat) -> Bool {
        switch format {
        case .jpeg, .png: return true
        case .heic:
            let types = (CGImageDestinationCopyTypeIdentifiers() as? [String]) ?? []
            return types.contains("public.heic")
        }
    }

    public func encode(_ image: CIImage, plan: PhotoRenderPlan, settings: PhotoExportSettings) async throws -> EncodedPhoto {
        var output = try renderer.render(image, plan: plan)
        let extent = output.extent.integral
        let target = settings.outputSize(width: Int(extent.width), height: Int(extent.height))
        if target.width != Int(extent.width) {
            let scale = CGFloat(target.width) / extent.width
            output = output.applyingFilter("CILanczosScaleTransform", parameters: [
                kCIInputScaleKey: scale, kCIInputAspectRatioKey: 1.0,
            ])
        }
        let context = CIContext()
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let options: [CIImageRepresentationOption: Any] = [
            CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): settings.quality
        ]
        let data: Data?
        switch settings.format {
        case .jpeg: data = context.jpegRepresentation(of: output, colorSpace: space, options: options)
        case .heic: data = context.heifRepresentation(of: output, format: .RGBA8, colorSpace: space, options: options)
        case .png: data = context.pngRepresentation(of: output, format: .RGBA8, colorSpace: space)
        }
        guard let data else { throw PhotoExportError.encodingFailed }
        return EncodedPhoto(data: data, pixelWidth: Int(output.extent.width), pixelHeight: Int(output.extent.height))
    }
}
#endif

#if canImport(Photos)
import Photos

/// Adds an exported file to the Photos library with the add-only permission
/// (NSPhotoLibraryAddUsageDescription in the app's Info.plist).
public struct PhotoLibraryExportDestination: PhotoLibrarySaving {
    public init() {}

    public func save(fileAt url: URL) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { throw PhotoExportError.photoLibraryDenied }
        try await PHPhotoLibrary.shared().performChanges {
            PHAssetCreationRequest.forAsset().addResource(with: .photo, fileURL: url, options: nil)
        }
    }
}
#endif
