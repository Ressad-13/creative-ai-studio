import CreativeAIStudioClient
import Foundation

/// The video studio's editor: the shared operation-log editor over the video timeline.
public typealias VideoEditorModel = OperationLogEditor<VideoEditState>
/// The audio studio's editor: the shared operation-log editor over the audio edit state.
public typealias AudioEditorModel = OperationLogEditor<AudioEditState>

extension APIOperationLog where State == VideoEditState {
    /// The video timeline through the API (operation log + GET .../video-state).
    public static func video(operations: any OperationsService, states: any StudioStatesService) -> Self {
        APIOperationLog(operations: operations) { projectID in
            try VideoStateSnapshot(try await states.videoState(projectID: projectID))
        }
    }
}

extension APIOperationLog where State == AudioEditState {
    /// The audio edit state through the API (operation log + GET .../audio-state).
    public static func audio(operations: any OperationsService, states: any StudioStatesService) -> Self {
        APIOperationLog(operations: operations) { projectID in
            try AudioStateSnapshot(try await states.audioState(projectID: projectID))
        }
    }
}

extension VideoClip {
    /// The source point shown at a timeline position (for a split under the playhead).
    public func sourcePoint(atTimeline timelineMs: Int) -> Int { inMs + (timelineMs - startMs) }

    /// True when the clip covers the timeline position (an open-ended clip covers
    /// everything after its start).
    public func covers(timeline timelineMs: Int) -> Bool {
        timelineMs >= startMs && (endMs.map { timelineMs < $0 } ?? true)
    }
}

extension OperationLogEditor where State == VideoEditState {
    /// Places a media at the end of a track (a new client-generated clip id).
    @discardableResult
    public func appendClip(mediaID: String, track: Int = 0, clipID: String = UUID().uuidString.lowercased()) async -> Bool {
        let start = state.clips(onTrack: track).compactMap(\.endMs).max() ?? 0
        return await commit(.clipAdd(clipID: clipID, mediaID: mediaID, track: track, startMs: start))
    }

    /// Splits the clip under the playhead of `track` (nil when no clip is there).
    @discardableResult
    public func split(track: Int, atTimeline timelineMs: Int, newClipID: String = UUID().uuidString.lowercased()) async -> Bool {
        guard let clip = state.clips(onTrack: track).last(where: { $0.covers(timeline: timelineMs) }) else {
            message = UserMessage(key: "video.no_clip_here", text: "There is no clip under the playhead.")
            return false
        }
        return await commit(.clipSplit(clipID: clip.clipID, atMs: clip.sourcePoint(atTimeline: timelineMs), newClipID: newClipID))
    }
}

extension OperationLogEditor where State == AudioEditState {
    /// Adds a region with a new client-generated id.
    @discardableResult
    public func addRegion(startMs: Int, endMs: Int, label: String? = nil, regionID: String = UUID().uuidString.lowercased()) async -> Bool {
        await commit(.regionSet(regionID: regionID, startMs: startMs, endMs: endMs, label: label))
    }
}
