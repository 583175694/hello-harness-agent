import Foundation

struct ComposerModelOption: Identifiable, Equatable {
    let id: String
    let label: String
    let reasoningOptions: [String]
}

struct ComposerSkillOption: Identifiable, Equatable {
    let id: String
    let name: String
    let description: String
}

enum ComposerCatalogDefaults {
    static let previewModels: [ComposerModelOption] = [
        ComposerModelOption(id: "deepseek-chat", label: "DeepSeek Chat", reasoningOptions: ["off", "low", "high"]),
        ComposerModelOption(id: "deepseek-reasoner", label: "DeepSeek Reasoner", reasoningOptions: ["low", "high", "max"]),
        ComposerModelOption(id: "fast", label: "快速", reasoningOptions: ["off"]),
    ]

    static let previewSkills = ["research", "code-review", "summarize"]

    static let previewSkillItems: [ComposerSkillOption] = [
        ComposerSkillOption(id: "research", name: "research", description: "检索资料并整理结构化调研报告"),
        ComposerSkillOption(id: "code-review", name: "code-review", description: "审查代码改动、潜在缺陷与边界情况"),
        ComposerSkillOption(id: "summarize", name: "summarize", description: "提炼长文、会议或报告核心要点"),
    ]

    static func skillDescription(for name: String) -> String {
        previewSkillItems.first(where: { $0.name == name })?.description ?? ""
    }
}
