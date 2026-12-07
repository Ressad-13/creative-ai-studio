import Foundation

/// A rectangle normalized to an image (0...1, origin at the top left, y downwards).
public struct NormalizedRect: Equatable, Hashable, Sendable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    public static let full = NormalizedRect(x: 0, y: 0, width: 1, height: 1)

    /// The same region after mirroring the image left to right.
    public func flippedHorizontally() -> NormalizedRect {
        NormalizedRect(x: 1 - x - width, y: y, width: width, height: height)
    }

    /// The same region after mirroring the image top to bottom.
    public func flippedVertically() -> NormalizedRect {
        NormalizedRect(x: x, y: 1 - y - height, width: width, height: height)
    }

    /// The same region after turning the image a quarter turn clockwise: the point
    /// (u, v) moves to (1 - v, u).
    public func rotatedClockwise() -> NormalizedRect {
        NormalizedRect(x: 1 - y - height, y: x, width: height, height: width)
    }
}

/// How to render a photo from its original and its edit state: an ordered list of
/// steps, pure data. The Apple app executes it with CoreImage (CoreImagePhotoRenderer);
/// tests and other renderers read the same plan.
///
/// Geometry conventions (the backend stores values, not a pipeline; to be kept identical
/// in the web renderer):
/// 1. `orient`: mirror the source (flip), then turn it clockwise by quarter turns.
/// 2. `straighten`: rotate by `angle` degrees (positive = clockwise) around the centre,
///    scaled up just enough to fill the oriented frame, so no empty corner appears.
/// 3. `crop`: the backend's crop is normalized to the *source* image; the plan carries
///    it mapped into the oriented frame, so a crop keeps framing the same content when
///    the photo is turned or mirrored afterwards.
/// 4. `adjust`: tone and colour, only the non-neutral values.
/// Neutral steps are left out: a neutral state gives an empty plan (the original).
public struct PhotoRenderPlan: Equatable, Sendable {
    public enum Step: Equatable, Sendable {
        case orient(quarterTurns: Int, flipHorizontal: Bool, flipVertical: Bool)
        case straighten(degrees: Double)
        case crop(NormalizedRect)
        case adjust(PhotoEditState.Adjustments)
    }

    public var steps: [Step]

    public init(steps: [Step]) {
        self.steps = steps
    }

    public init(state: PhotoEditState) {
        var steps: [Step] = []
        let turns = ((state.rotation.quarterTurns % 4) + 4) % 4
        if turns != 0 || state.flip.horizontal || state.flip.vertical {
            steps.append(.orient(
                quarterTurns: turns, flipHorizontal: state.flip.horizontal, flipVertical: state.flip.vertical
            ))
        }
        if state.rotation.angle != 0 {
            steps.append(.straighten(degrees: state.rotation.angle))
        }
        if !state.crop.isFull {
            let source = NormalizedRect(
                x: state.crop.x, y: state.crop.y, width: state.crop.width, height: state.crop.height
            )
            steps.append(.crop(Self.orientedRect(
                source, quarterTurns: turns, flipHorizontal: state.flip.horizontal, flipVertical: state.flip.vertical
            )))
        }
        if !state.adjust.isNeutral {
            steps.append(.adjust(state.adjust))
        }
        self.steps = steps
    }

    /// True when the plan gives the original image back.
    public var isIdentity: Bool { steps.isEmpty }

    /// A source-normalized rectangle expressed in the oriented frame (flip, then turns).
    public static func orientedRect(
        _ rect: NormalizedRect, quarterTurns: Int, flipHorizontal: Bool, flipVertical: Bool
    ) -> NormalizedRect {
        var result = rect
        if flipHorizontal { result = result.flippedHorizontally() }
        if flipVertical { result = result.flippedVertically() }
        for _ in 0..<(((quarterTurns % 4) + 4) % 4) { result = result.rotatedClockwise() }
        return result
    }

    /// The size of the rendered image for a source of the given pixel size (the crop
    /// rounded to whole pixels, at least 1 x 1).
    public func outputSize(sourceWidth: Int, sourceHeight: Int) -> (width: Int, height: Int) {
        var width = Double(sourceWidth)
        var height = Double(sourceHeight)
        for step in steps {
            switch step {
            case .orient(let turns, _, _) where turns % 2 == 1:
                swap(&width, &height)
            case .crop(let rect):
                width *= rect.width
                height *= rect.height
            default:
                break
            }
        }
        return (max(1, Int(width.rounded())), max(1, Int(height.rounded())))
    }

    /// The scale that lets an image of this aspect, rotated by `degrees`, cover its
    /// original frame (used by the straighten step).
    public static func straightenFillScale(degrees: Double, width: Double, height: Double) -> Double {
        guard width > 0, height > 0 else { return 1 }
        let radians = abs(degrees) * .pi / 180
        let cosine = cos(radians)
        let sine = sin(radians)
        return max(cosine + sine * height / width, cosine + sine * width / height)
    }
}

/// Executes a render plan on an image type of the platform (CIImage on Apple platforms).
/// Rendering never changes the original: it returns a new image.
public protocol PhotoRenderer: Sendable {
    associatedtype Image
    func render(_ image: Image, plan: PhotoRenderPlan) throws -> Image
}
