// NOT COMPILED ON LINUX: ImageIO and CoreImage exist only on Apple platforms, so this file
// compiles to nothing in the Linux build and has never been built or run (needs macOS +
// Xcode). PhotoSourceLoader, which calls it through PhotoDecoder, is tested on Linux.
#if canImport(CoreImage) && canImport(ImageIO)
import CoreImage
import Foundation
import ImageIO

/// Decodes originals with ImageIO (HEIC/HEIF, JPEG, PNG, WebP, TIFF, GIF... whatever
/// this OS version reads) into a CIImage, with the EXIF orientation applied.
public struct CoreImagePhotoDecoder: PhotoDecoder {
    public init() {}

    public func canDecode(contentType: String) -> Bool {
        let type = contentType.lowercased()
        guard type.hasPrefix("image/") else { return false }
        // ImageIO's readable types are UTIs; map the common MIME types, accept other images
        // and let decode(_:) answer for them.
        let supported = (CGImageSourceCopyTypeIdentifiers() as? [String]) ?? []
        switch type {
        case "image/heic", "image/heif": return supported.contains("public.heic") || supported.contains("public.heif")
        case "image/webp": return supported.contains("org.webmproject.webp")
        default: return true
        }
    }

    public func decode(_ data: Data, contentType: String) throws -> CIImage {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0,
            let image = CIImage(data: data, options: [.applyOrientationProperty: true])
        else { throw PhotoDecodingError.unsupportedFormat }
        return image
    }
}
#endif
