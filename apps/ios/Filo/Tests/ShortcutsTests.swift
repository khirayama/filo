import Foundation
import Testing
@testable import Filo

struct ShortcutsTests {
    private func articles(_ ids: Int...) -> [ArticleListItem] {
        ids.map { id in
            ArticleListItem(
                id: id, title: "Article \(id)", fetchedAt: "",
                feed: .init(id: 1, title: "Feed"),
                subscriptionContext: .init(subscriptionIds: [1], tagIds: []),
                userState: .init(isRead: false, inReadingList: false, isBookmarked: false)
            )
        }
    }

    @Test func movingStartsAtTheFirstVisibleRowAndStopsAtTheEnds() {
        let list = articles(1, 2, 3)
        var selection = ArticleSelection()
        selection.visibleIds = [2, 3]
        selection.move(1, in: list)
        #expect(selection.id == 2)
        selection.move(1, in: list)
        selection.move(1, in: list)
        #expect(selection.id == 3)
        selection.move(-1, in: list)
        #expect(selection.id == 2)
        // Scrolled out of sight: starts again from what is on screen.
        selection.visibleIds = [3]
        selection.move(1, in: list)
        #expect(selection.id == 3)
    }

    @Test func theRowThatTakesThePlaceOfARemovedOneIsNext() {
        var selection = ArticleSelection()
        selection.select(2, in: articles(1, 2, 3))
        selection.update(articles(1, 3))
        #expect(selection.id == 3)
        selection.update(articles(1))
        #expect(selection.id == 1)
        selection.update([])
        #expect(selection.id == nil)
    }

    @Test func aReorderedRowStaysSelected() {
        var selection = ArticleSelection()
        selection.select(2, in: articles(1, 2, 3))
        selection.update(articles(3, 1, 2))
        #expect(selection.id == 2)
    }

    @Test func actionsFallBackToTheFirstRow() {
        var selection = ArticleSelection()
        #expect(selection.selectedOrFirst(in: []) == nil)
        #expect(selection.selectedOrFirst(in: articles(4, 5))?.id == 4)
        #expect(selection.id == 4)
    }

    @Test func digitsFollowTheSidebar() {
        #expect(AppDestination.allCases.map(\.rawValue) == Array(1...7))
        #expect(AppDestination.tags.key.character == "5")
    }

    // A missing entry would show the Japanese source in the other languages.
    @Test(arguments: ["en", "zh-Hans", "ko", "es"])
    func everyLanguageHasTheSameStrings(language: String) throws {
        func keys(_ name: String) throws -> Set<String> {
            let path = try #require(Bundle.main.path(forResource: "Localizable", ofType: "strings", inDirectory: nil, forLocalization: name))
            return Set(try #require(NSDictionary(contentsOfFile: path) as? [String: String]).keys)
        }
        #expect(try keys("en").symmetricDifference(keys(language)).isEmpty)
    }
}
