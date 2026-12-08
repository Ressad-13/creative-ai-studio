import CreativeAIStudioClient
import Foundation
import Observation

/// A generation request written by the user, validated like the backend
/// (ImageGenerationCreate / VideoGenerationCreate) before it is sent.
public struct GenerationDraft: Equatable, Sendable {
    public var kind: GenerationKind
    public var prompt: String
    public var inputMediaIDs: [String]
    public var projectID: String?
    public var image: ImageGenerationParameters?
    public var video: VideoGenerationParameters?

    public init(
        kind: GenerationKind, prompt: String, inputMediaIDs: [String] = [], projectID: String? = nil,
        image: ImageGenerationParameters? = nil, video: VideoGenerationParameters? = nil
    ) {
        self.kind = kind
        self.prompt = prompt
        self.inputMediaIDs = inputMediaIDs
        self.projectID = projectID
        self.image = image
        self.video = video
    }

    public enum Problem: Hashable, Sendable {
        case emptyPrompt, promptTooLong, tooManyInputs, duplicateInputs, invalidInput, invalidParameter(String)
    }

    public var trimmedPrompt: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }

    public var problems: [Problem] {
        var p: [Problem] = []
        let prompt = trimmedPrompt
        if prompt.isEmpty { p.append(.emptyPrompt) }
        if prompt.unicodeScalars.count > 2000 { p.append(.promptTooLong) }
        if inputMediaIDs.count > 4 { p.append(.tooManyInputs) }
        if Set(inputMediaIDs.map { $0.lowercased() }).count != inputMediaIDs.count { p.append(.duplicateInputs) }
        if inputMediaIDs.contains(where: { UUID(uuidString: $0) == nil }) { p.append(.invalidInput) }
        func size(_ name: String, _ value: Int?, max: Int) {
            if let value, !(64...max).contains(value) || value % 8 != 0 { p.append(.invalidParameter(name)) }
        }
        func range(_ name: String, _ value: Int?, _ r: ClosedRange<Int>) {
            if let value, !r.contains(value) { p.append(.invalidParameter(name)) }
        }
        func common(steps: Int?, seed: Int?, guidance: Double?, negative: String?) {
            range("steps", steps, 1...150)
            range("seed", seed, 0...4_294_967_295)
            if let guidance, !(guidance.isFinite && (0...30).contains(guidance)) { p.append(.invalidParameter("guidance_scale")) }
            if let negative, !(1...1000).contains(negative.unicodeScalars.count) { p.append(.invalidParameter("negative_prompt")) }
        }
        switch kind {
        case .image:
            if let i = image {
                size("width", i.width, max: 2048)
                size("height", i.height, max: 2048)
                common(steps: i.steps, seed: i.seed, guidance: i.guidanceScale, negative: i.negativePrompt)
            }
        case .video:
            if let v = video {
                size("width", v.width, max: 1920)
                size("height", v.height, max: 1920)
                range("duration_ms", v.durationMs, 500...30_000)
                range("fps", v.fps, 1...60)
                common(steps: v.steps, seed: v.seed, guidance: v.guidanceScale, negative: v.negativePrompt)
            }
        }
        return p
    }

    public var isValid: Bool { problems.isEmpty }

    /// The body of POST /api/v1/generations.
    public var request: GenerationRequest {
        let inputs = inputMediaIDs.isEmpty ? nil : inputMediaIDs.map { $0.lowercased() }
        switch kind {
        case .image:
            return .image(.init(prompt: trimmedPrompt, inputMediaIds: inputs, projectId: projectID, kind: .image, parameters: image))
        case .video:
            return .video(.init(prompt: trimmedPrompt, inputMediaIds: inputs, projectId: projectID, kind: .video, parameters: video))
        }
    }
}

/// The generation screen: what this server can generate, the user's generations,
/// creation and cancellation. Without an engine (the default) it says so and shows no
/// result: nothing is ever simulated.
@Observable @MainActor
public final class GenerationModel {
    public enum Availability: Equatable, Sendable {
        case unknown
        /// No engine is configured on this server.
        case notAvailable
        case available(kinds: [GenerationKind], engines: [String])
    }

    public private(set) var availability: Availability = .unknown
    public private(set) var generations: [Generation] = []
    public private(set) var nextCursor: String?
    public private(set) var isLoading = false
    public private(set) var isSubmitting = false
    /// A submission lost to the network, resent with the same idempotency key by `retrySubmission()`.
    public private(set) var failedDraft: GenerationDraft?
    public var message: UserMessage?

    public let projectID: String?
    private let service: any GenerationsService
    private let makeKey: @Sendable () -> String
    private var failedKey: String?

    public static let notAvailableMessage = UserMessage(
        key: "generation.not_available", text: "Generation is not available on this server."
    )

    public init(service: any GenerationsService, projectID: String? = nil, makeKey: @escaping @Sendable () -> String = { UUID().uuidString.lowercased() }) {
        self.service = service
        self.projectID = projectID
        self.makeKey = makeKey
    }

    public func canGenerate(_ kind: GenerationKind) -> Bool {
        if case .available(let kinds, _) = availability { return kinds.contains(kind) }
        return false
    }

    /// True while a generation is queued or running: the screen polls `refreshActive()`.
    public var needsPolling: Bool { generations.contains { !$0.status.isFinal } }

    /// Loads the capabilities, then the first page of generations.
    public func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let capabilities = try await service.generationCapabilities()
            let kinds = capabilities.availableKinds.compactMap { GenerationKind(rawValue: $0.rawValue) }
            availability = kinds.isEmpty
                ? .notAvailable : .available(kinds: kinds, engines: capabilities.engines.map(\.name))
            let page = try await service.listGenerations(projectID: projectID, limit: 20, cursor: nil)
            generations = page.items
            nextCursor = page.nextCursor
        } catch {
            message = UserMessage.from(error)
        }
    }

    public func loadMore() async {
        guard let cursor = nextCursor, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let page = try await service.listGenerations(projectID: projectID, limit: 20, cursor: cursor)
            let known = Set(generations.map(\.id))
            generations.append(contentsOf: page.items.filter { !known.contains($0.id) })
            nextCursor = page.nextCursor
        } catch {
            message = UserMessage.from(error)
        }
    }

    /// Sends a request with a fresh idempotency key; returns the accepted generation.
    @discardableResult
    public func submit(_ draft: GenerationDraft) async -> Generation? {
        guard canGenerate(draft.kind) else {
            message = availability == .notAvailable || availability == .unknown
                ? Self.notAvailableMessage
                : UserMessage(key: "generation.kind_not_available", text: "This kind of generation is not available on this server.")
            return nil
        }
        guard draft.isValid else {
            message = UserMessage(key: "generation.invalid", text: "Check the prompt and the parameters.")
            return nil
        }
        return await send(draft, key: makeKey())
    }

    /// Resends the submission lost to the network with the same idempotency key (the
    /// server returns the stored generation if the first one had arrived).
    @discardableResult
    public func retrySubmission() async -> Generation? {
        guard let draft = failedDraft, let key = failedKey else { return nil }
        return await send(draft, key: key)
    }

    public func cancel(_ generation: Generation) async {
        guard !generation.status.isFinal else { return }
        do {
            replace(try await service.cancelGeneration(id: generation.id))
        } catch let error as APIError where error.code == .generationNotCancellable {
            message = UserMessage.from(error)
            await refresh(generation.id)
        } catch {
            message = UserMessage.from(error)
        }
    }

    /// Refreshes the generations that are not finished (progress reported by the engine).
    public func refreshActive() async {
        for generation in generations where !generation.status.isFinal {
            await refresh(generation.id)
        }
    }

    private func refresh(_ id: String) async {
        do {
            replace(try await service.generation(id: id))
        } catch {
            message = UserMessage.from(error)
        }
    }

    private func send(_ draft: GenerationDraft, key: String) async -> Generation? {
        isSubmitting = true
        defer { isSubmitting = false }
        failedDraft = nil
        failedKey = nil
        do {
            let generation = try await service.createGeneration(draft.request, idempotencyKey: key)
            replace(generation)
            return generation
        } catch let error as APIError where error.code == .generationEngineUnavailable {
            availability = .notAvailable  // the engine was removed or is down
            message = UserMessage.from(error)
        } catch let error as APIError where error.status < 500 && error.status != 429 && error.status != 0 {
            message = UserMessage.from(error)
        } catch {
            message = UserMessage.from(error)
            failedDraft = draft
            failedKey = key
        }
        return nil
    }

    private func replace(_ generation: Generation) {
        if let index = generations.firstIndex(where: { $0.id == generation.id }) {
            generations[index] = generation
        } else {
            generations.insert(generation, at: 0)
        }
    }
}

extension GenerationStatus {
    public var isFinal: Bool { self == .succeeded || self == .failed || self == .cancelled }
}
