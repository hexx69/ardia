use std::path::Path;

use super::discovery::DATA_FOLDER;
use super::grants::GrantBook;
use super::manifest::{MANIFEST_FILE, parse};

pub const BUNDLED_AI_ID: &str = "ai-agent";

const FILES: &[(&str, &str)] = &[
    (
        "plugin.json",
        include_str!("../../../../../extras/plugins/ai-agent/plugin.json"),
    ),
    (
        "src/main.ts",
        include_str!("../../../../../extras/plugins/ai-agent/src/main.ts"),
    ),
    (
        "src/panel.tsx",
        include_str!("../../../../../extras/plugins/ai-agent/src/panel.tsx"),
    ),
    (
        "src/providers.ts",
        include_str!("../../../../../extras/plugins/ai-agent/src/providers.ts"),
    ),
    (
        "src/store.ts",
        include_str!("../../../../../extras/plugins/ai-agent/src/store.ts"),
    ),
    (
        "src/types.ts",
        include_str!("../../../../../extras/plugins/ai-agent/src/types.ts"),
    ),
];

pub fn ensure_installed(data_dir: &Path, book: &mut GrantBook) {
    let root = data_dir.join(DATA_FOLDER).join(BUNDLED_AI_ID);
    if !root.join(MANIFEST_FILE).exists() {
        for (rel, content) in FILES {
            let dest = root.join(rel);
            if let Some(parent) = dest.parent()
                && std::fs::create_dir_all(parent).is_err()
            {
                return;
            }
            if std::fs::write(&dest, content).is_err() {
                return;
            }
        }
    }
    if book.get(BUNDLED_AI_ID).is_none()
        && let Ok(manifest) = parse(FILES[0].1)
    {
        let _ = book.turn_on_with_access(&manifest);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_ai_manifest_parses_and_installs_with_enabled_grant() {
        let manifest = parse(FILES[0].1).expect("bundled ai plugin.json must parse");
        assert_eq!(manifest.id, BUNDLED_AI_ID);
        assert!(
            manifest
                .shortcuts
                .iter()
                .any(|s| s.command == "ai-agent.toggle" && s.keys == "mod-e")
        );

        let dir = tempfile::tempdir().unwrap();
        let mut book = GrantBook::load(dir.path());
        ensure_installed(dir.path(), &mut book);

        for (rel, _) in FILES {
            assert!(
                dir.path()
                    .join(DATA_FOLDER)
                    .join(BUNDLED_AI_ID)
                    .join(rel)
                    .is_file(),
                "missing bundled file {rel}"
            );
        }
        assert!(
            book.get(BUNDLED_AI_ID)
                .is_some_and(|grants| grants.is_enabled()),
            "bundled ai plugin should be enabled on first install"
        );
    }
}
