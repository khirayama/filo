import SwiftUI

struct License: Identifiable {
    let name: String
    let license: String?
    let source: URL?
    let text: String
    var id: String { name }

    // The Swift packages, as the LicensePlist build plugin lists them.
    static func openSource() -> [License] {
        struct Acknowledgements: Decodable {
            struct Item: Decodable {
                let title: String?
                let text: String?
                enum CodingKeys: String, CodingKey {
                    case title = "Title"
                    case text = "FooterText"
                }
            }
            let items: [Item]
            enum CodingKeys: String, CodingKey { case items = "PreferenceSpecifiers" }
        }
        guard let url = Bundle.main.url(forResource: "Acknowledgements", withExtension: "plist", subdirectory: "com.mono0926.LicensePlist.Output"),
              let data = try? Data(contentsOf: url),
              let list = try? PropertyListDecoder().decode(Acknowledgements.self, from: data)
        else { return [] }
        return list.items.compactMap { item in
            guard let name = item.title, let text = item.text else { return nil }
            return License(name: name, license: nil, source: nil, text: text)
        }
    }

    // Icons and scripts that are copied into the app (shared/licenses/manual-licenses.json).
    static func bundledAssets() -> [License] {
        struct Asset: Decodable {
            let name: String
            let license: String
            let source: String
            let platforms: [String]
            let text: String
        }
        guard let url = Bundle.main.url(forResource: "manual-licenses", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let assets = try? JSONDecoder().decode([Asset].self, from: data)
        else { return [] }
        return assets.filter { $0.platforms.contains("ios") }.map {
            License(name: $0.name, license: $0.license, source: URL(string: $0.source), text: $0.text)
        }
    }
}

enum LicenseSheet: String, Identifiable {
    case openSource, bundledAssets
    var id: Self { self }
}

struct LicensesSheet: View {
    let kind: LicenseSheet

    @Environment(\.dismiss) private var dismiss
    @State private var licenses: [License]?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                FiloSheetHeader(title: kind == .openSource ? "オープンソースライセンス" : "同梱アセット") { dismiss() }
                if licenses?.isEmpty == true {
                    FiloErrorBox(message: L10n.string("ライセンス情報を読み込めませんでした。"))
                }
                ForEach(licenses ?? []) { license in
                    DisclosureGroup {
                        VStack(alignment: .leading, spacing: 12) {
                            if let source = license.source { Link(source.absoluteString, destination: source).filoFont(12) }
                            Text(verbatim: license.text)
                                .filoFont(12)
                                .foregroundStyle(FiloPalette.muted)
                                .textSelection(.enabled)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 8)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: license.name).filoFont(14)
                            if let name = license.license {
                                Text(verbatim: name).filoFont(12).foregroundStyle(FiloPalette.muted)
                            }
                        }
                    }
                }
            }
            .padding(20)
        }
        .foregroundStyle(FiloPalette.text)
        .presentationDetents([.large])
        .presentationBackground(FiloPalette.surface)
        .onAppear { licenses = kind == .openSource ? License.openSource() : License.bundledAssets() }
    }
}
