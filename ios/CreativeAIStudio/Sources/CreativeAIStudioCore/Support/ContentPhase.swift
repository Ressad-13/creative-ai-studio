import Foundation

/// The state of a screen's content, shared by the lists (projects, media, history): the
/// UI shows a spinner, an empty state, an error with a retry button, or the content.
public enum ContentPhase: Equatable, Sendable {
    /// Nothing requested yet.
    case idle
    /// First load in progress (nothing to show yet).
    case loading
    /// Loaded, with at least one item.
    case loaded
    /// Loaded, without any item.
    case empty
    /// The first load failed: nothing to show, the message explains why.
    case failed(UserMessage)

    /// Derives the phase of a list from its loading state.
    public static func of(hasLoaded: Bool, isLoading: Bool, isEmpty: Bool, error: UserMessage?) -> ContentPhase {
        if !isEmpty { return .loaded }
        if isLoading { return .loading }
        if let error { return .failed(error) }
        return hasLoaded ? .empty : .idle
    }
}
