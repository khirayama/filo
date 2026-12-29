import SwiftUI

// Results that appear away from the VoiceOver cursor are silent unless they
// are announced (web `lib/announce.ts`).
enum Announcer {
    static func announce(_ message: String) {
        var text = AttributedString(message)
        // Kept when the cursor moves at the same moment, as it does with a row
        // that leaves the list.
        text.accessibilitySpeechAnnouncementPriority = .high
        AccessibilityNotification.Announcement(text).post()
    }

    static func articleState(isRead: Bool?, inReadingList: Bool?, isBookmarked: Bool?) {
        if let isRead {
            announce(L10n.string(isRead ? "既読にしました。" : "未読にしました。"))
        } else if let inReadingList {
            announce(L10n.string(inReadingList ? "リーディングリストに追加しました。" : "リーディングリストから削除しました。"))
        } else if let isBookmarked {
            announce(L10n.string(isBookmarked ? "ブックマークしました。" : "ブックマークを解除しました。"))
        }
    }

    static func moved(_ name: String, to position: Int, of total: Int) {
        announce(L10n.format("%1$@を%3$ld件中%2$ld番目に移動しました。", name, position, total))
    }
}

extension View {
    // Speaks a message when it appears and when it changes.
    func announces(_ message: String?) -> some View {
        onChange(of: message, initial: true) { _, message in
            if let message, !message.isEmpty { Announcer.announce(message) }
        }
    }
}

extension Text {
    // Read aloud in the language it is written in, not the app's.
    init(_ value: String, language: String?) {
        var text = AttributedString(value)
        text.languageIdentifier = language
        self.init(text)
    }
}

private struct FiloFieldLabelKey: EnvironmentKey {
    static let defaultValue: String? = nil
}

extension EnvironmentValues {
    // The label of the `FiloField` around a text field, which has no text of
    // its own to say what it is.
    var filoFieldLabel: String? {
        get { self[FiloFieldLabelKey.self] }
        set { self[FiloFieldLabelKey.self] = newValue }
    }
}
