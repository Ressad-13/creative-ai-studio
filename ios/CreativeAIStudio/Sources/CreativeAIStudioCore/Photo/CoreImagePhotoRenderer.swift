// NOT COMPILED ON LINUX: CoreImage exists only on Apple platforms, so this file compiles
// to nothing in the Linux build and has never been built or run (needs macOS + Xcode).
// The plan it executes (PhotoRenderPlan) is tested on Linux; this file is not.
#if canImport(CoreImage)
import CoreImage
import Foundation

/// Executes a PhotoRenderPlan with CoreImage. Lazy and non-destructive: it returns a
/// recipe (CIImage) that a CIContext renders on demand; the original is never changed.
///
/// Geometry follows PhotoRenderPlan's conventions (CoreImage's origin is bottom-left,
/// the plan's is top-left). The slider-to-filter mappings below are a first, unverified
/// approximation; they must be tuned on a device and matched with the web renderer.
public struct CoreImagePhotoRenderer: PhotoRenderer {
    public init() {}

    public func render(_ image: CIImage, plan: PhotoRenderPlan) throws -> CIImage {
        var result = Self.atOrigin(image)
        for step in plan.steps {
            switch step {
            case .orient(let quarterTurns, let flipHorizontal, let flipVertical):
                if flipHorizontal { result = Self.atOrigin(result.transformed(by: .init(scaleX: -1, y: 1))) }
                if flipVertical { result = Self.atOrigin(result.transformed(by: .init(scaleX: 1, y: -1))) }
                for _ in 0..<quarterTurns {
                    // A negative angle turns clockwise in CoreImage's y-up space.
                    result = Self.atOrigin(result.transformed(by: .init(rotationAngle: -.pi / 2)))
                }
            case .straighten(let degrees):
                let frame = result.extent
                let scale = PhotoRenderPlan.straightenFillScale(
                    degrees: degrees, width: frame.width, height: frame.height
                )
                let transform = CGAffineTransform(translationX: frame.midX, y: frame.midY)
                    .rotated(by: -degrees * .pi / 180)
                    .scaledBy(x: scale, y: scale)
                    .translatedBy(x: -frame.midX, y: -frame.midY)
                result = result.transformed(by: transform).cropped(to: frame)
            case .crop(let rect):
                let frame = result.extent
                let target = CGRect(
                    x: frame.minX + rect.x * frame.width,
                    y: frame.minY + (1 - rect.y - rect.height) * frame.height,
                    width: rect.width * frame.width,
                    height: rect.height * frame.height
                ).integral
                result = Self.atOrigin(result.cropped(to: target))
            case .adjust(let values):
                result = Self.adjusted(result, values)
            }
        }
        return result
    }

    private static func atOrigin(_ image: CIImage) -> CIImage {
        image.transformed(by: .init(translationX: -image.extent.minX, y: -image.extent.minY))
    }

    private static func adjusted(_ image: CIImage, _ a: PhotoEditState.Adjustments) -> CIImage {
        var result = image
        if a.exposure != 0 {
            result = result.applyingFilter("CIExposureAdjust", parameters: [kCIInputEVKey: a.exposure])
        }
        if a.contrast != 0 || a.saturation != 0 {
            result = result.applyingFilter("CIColorControls", parameters: [
                kCIInputContrastKey: 1 + a.contrast / 200,  // 0.5...1.5
                kCIInputSaturationKey: 1 + a.saturation / 100,  // 0...2
            ])
        }
        if a.highlights != 0 || a.shadows != 0 {
            result = result.applyingFilter("CIHighlightShadowAdjust", parameters: [
                "inputHighlightAmount": 1 + min(0, a.highlights) / 100,  // can only recover highlights
                "inputShadowAmount": a.shadows / 100,
            ])
        }
        if a.whites != 0 || a.blacks != 0 {
            let black = max(0, min(0.25, a.blacks / 400))
            let white = max(0.75, min(1, 1 + a.whites / 400))
            result = result.applyingFilter("CIToneCurve", parameters: [
                "inputPoint0": CIVector(x: 0, y: black),
                "inputPoint1": CIVector(x: 0.25, y: 0.25),
                "inputPoint2": CIVector(x: 0.5, y: 0.5),
                "inputPoint3": CIVector(x: 0.75, y: 0.75),
                "inputPoint4": CIVector(x: 1, y: white),
            ])
        }
        if a.temperature != 0 || a.tint != 0 {
            result = result.applyingFilter("CITemperatureAndTint", parameters: [
                "inputNeutral": CIVector(x: 6500, y: 0),
                "inputTargetNeutral": CIVector(x: 6500 - a.temperature * 30, y: a.tint),
            ])
        }
        if a.vibrance != 0 {
            result = result.applyingFilter("CIVibrance", parameters: ["inputAmount": a.vibrance / 100])
        }
        return result
    }
}
#endif
