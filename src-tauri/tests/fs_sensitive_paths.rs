mod common;

use common::FsFixture;
use tarex_lib::modules::fs::grep::{fs_glob_impl, fs_grep_impl};
use tarex_lib::modules::fs::search::{fs_list_files_impl, fs_search_impl};
use tarex_lib::modules::workspace::WorkspaceEnv;

/// The workspace itself can hold credential files (a project `.env` is normal).
/// Agent-facing search tools must not return them even though the root is
/// authorized, because the deny-list is about the file's nature, not location.
#[test]
fn grep_skips_sensitive_files_inside_the_workspace() {
    let fx = FsFixture::new();
    fx.write("notes.txt", "token value\n");
    fx.write("secrets.json", "token value\n");
    fx.write("server.pem", "token value\n");
    fx.write("id_rsa", "token value\n");
    fx.write("credentials", "token value\n");

    let res = fs_grep_impl(
        "token".into(),
        fx.root_str(),
        None,
        None,
        None,
        &WorkspaceEnv::Local,
    )
    .expect("grep");

    let rels: Vec<&str> = res.hits.iter().map(|h| h.rel.as_str()).collect();
    assert_eq!(rels, vec!["notes.txt"]);
}

#[test]
fn glob_skips_sensitive_files_inside_the_workspace() {
    let fx = FsFixture::new();
    fx.write("notes.txt", "");
    fx.write("server.pem", "");

    let secrets =
        fs_glob_impl("*.pem".into(), fx.root_str(), None, &WorkspaceEnv::Local).expect("glob");
    assert!(secrets.hits.is_empty(), "glob returned a sensitive path");

    let plain =
        fs_glob_impl("*.txt".into(), fx.root_str(), None, &WorkspaceEnv::Local).expect("glob");
    let rels: Vec<&str> = plain.hits.iter().map(|h| h.rel.as_str()).collect();
    assert_eq!(rels, vec!["notes.txt"]);
}

#[test]
fn fuzzy_search_skips_sensitive_names() {
    let fx = FsFixture::new();
    fx.write("notes.txt", "");
    fx.write("credentials", "");

    let listed = fs_search_impl(
        fx.root_str(),
        "notes".into(),
        None,
        &WorkspaceEnv::Local,
        None,
    )
    .expect("search");
    let rels: Vec<&str> = listed.hits.iter().map(|h| h.rel.as_str()).collect();
    assert_eq!(rels, vec!["notes.txt"]);

    let secret = fs_search_impl(
        fx.root_str(),
        "credentials".into(),
        None,
        &WorkspaceEnv::Local,
        Some(true),
    )
    .expect("search");
    assert!(secret.hits.is_empty(), "search returned a sensitive path");
}

#[test]
fn file_listing_skips_sensitive_names() {
    let fx = FsFixture::new();
    fx.write("notes.txt", "");
    fx.write("secrets.json", "");
    fx.write("src/.env", "");

    let listed = fs_list_files_impl(fx.root_str(), None, None, &WorkspaceEnv::Local, Some(true))
        .expect("list files");

    assert!(listed.files.iter().any(|f| f == "notes.txt"));
    assert!(!listed.files.iter().any(|f| f == "secrets.json"));
    assert!(!listed.files.iter().any(|f| f.ends_with(".env")));
}
