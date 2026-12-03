//! Searching the index: file names, note contents and PDF text, with several
//! words (all must appear), case and whole-word options, regular expressions
//! and include/exclude patterns. The trigram index narrows the candidates;
//! every candidate is then checked exactly with regular expressions.

use crate::index_db::{self, prefix_clause, root_prefix};
use crate::indexer::{IndexState, IndexStatus};
use crate::workspace::{self, WorkspaceState};
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use regex::{Regex, RegexBuilder};
use rusqlite::{params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, State};

const MIN_TRIGRAM_WORD: usize = 3;
const SNIPPET_BEFORE: usize = 50;
const SNIPPET_AFTER: usize = 110;
const LINE_PREVIEW_CHARS: usize = 240;
const MATCHED_CHARS: usize = 200;

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchOptions {
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub regex: bool,
    /// Comma-separated patterns such as `*.md, notes`; empty means everything.
    pub include: String,
    pub exclude: String,
}

pub struct Limits {
    pub max_results: usize,
    pub max_candidates: usize,
    pub deadline: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_results: 300,
            max_candidates: 5000,
            deadline: Duration::from_secs(5),
        }
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    /// 1-based line of a note match.
    pub line: Option<usize>,
    /// 1-based page of a PDF match.
    pub page: Option<u32>,
    pub preview: String,
    /// The text that matched, for highlighting in a PDF.
    pub matched: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchFile {
    pub name: String,
    pub path: String,
    pub kind: &'static str,
    /// The file name itself matches.
    pub name_match: bool,
    pub hits: Vec<SearchHit>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchOutput {
    pub files: Vec<SearchFile>,
    pub result_count: usize,
    /// Why the list is incomplete, if it is.
    pub truncated: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    #[serde(flatten)]
    output: SearchOutput,
    index: IndexStatus,
}

/// Words of the query; "double quotes" keep a phrase together.
fn split_terms(query: &str) -> Vec<String> {
    let mut terms = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for c in query.chars() {
        match c {
            '"' => {
                if quoted && !current.trim().is_empty() {
                    terms.push(current.trim().to_string());
                    current.clear();
                }
                quoted = !quoted;
            }
            c if c.is_whitespace() && !quoted => {
                if !current.is_empty() {
                    terms.push(std::mem::take(&mut current));
                }
            }
            c => current.push(c),
        }
    }
    if !current.trim().is_empty() {
        terms.push(current.trim().to_string());
    }
    terms
}

struct Matcher {
    terms: Vec<Regex>,
}

impl Matcher {
    fn new(terms: &[String], options: &SearchOptions) -> Result<Self, String> {
        let mut regexes = Vec::new();
        for term in terms {
            // Spaces in a phrase match any whitespace, so a phrase can cross a line break.
            let pattern = if options.regex {
                term.clone()
            } else {
                term.split_whitespace()
                    .map(regex::escape)
                    .collect::<Vec<_>>()
                    .join(r"\s+")
            };
            let pattern = if options.whole_word {
                format!(r"\b(?:{pattern})\b")
            } else {
                pattern
            };
            let regex = RegexBuilder::new(&pattern)
                .case_insensitive(!options.case_sensitive)
                .size_limit(10 * 1024 * 1024)
                .build()
                .map_err(|err| {
                    format!(
                        "Invalid regular expression: {}",
                        err.to_string().lines().last().unwrap_or("").trim()
                    )
                })?;
            regexes.push(regex);
        }
        Ok(Self { terms: regexes })
    }

    fn matches_all(&self, text: &str) -> bool {
        self.terms.iter().all(|term| term.is_match(text))
    }

    fn first_match(&self, text: &str) -> Option<(usize, usize)> {
        self.terms
            .iter()
            .find_map(|term| term.find(text))
            .map(|found| (found.start(), found.end()))
    }
}

/// The index query for the words the trigram index can narrow down.
fn fts_query(terms: &[String], options: &SearchOptions) -> Option<String> {
    if options.regex {
        return None;
    }
    let words: Vec<String> = terms
        .iter()
        .flat_map(|term| term.split_whitespace())
        .filter(|word| word.chars().count() >= MIN_TRIGRAM_WORD)
        .map(|word| format!("\"{}\"", word.replace('"', "\"\"")))
        .collect();
    (!words.is_empty()).then(|| words.join(" AND "))
}

fn globs(patterns: &str) -> Result<Option<GlobSet>, String> {
    let mut builder = GlobSetBuilder::new();
    let mut any = false;
    for pattern in patterns
        .split(',')
        .map(str::trim)
        .filter(|pattern| !pattern.is_empty())
    {
        let pattern = pattern.replace('\\', "/");
        let pattern = pattern.trim_matches('/');
        for variant in [
            pattern.to_string(),
            format!("**/{pattern}"),
            format!("**/{pattern}/**"),
            format!("{pattern}/**"),
        ] {
            let glob = GlobBuilder::new(&variant)
                .case_insensitive(true)
                .build()
                .map_err(|err| format!("Invalid file pattern \"{pattern}\": {err}"))?;
            builder.add(glob);
        }
        any = true;
    }
    if !any {
        return Ok(None);
    }
    builder.build().map(Some).map_err(|err| err.to_string())
}

struct PathFilter {
    include: Option<GlobSet>,
    exclude: Option<GlobSet>,
}

impl PathFilter {
    fn new(options: &SearchOptions) -> Result<Self, String> {
        Ok(Self {
            include: globs(&options.include)?,
            exclude: globs(&options.exclude)?,
        })
    }

    fn allows(&self, path: &str) -> bool {
        let path = path.replace('\\', "/");
        self.include.as_ref().is_none_or(|set| set.is_match(&path))
            && self.exclude.as_ref().is_none_or(|set| !set.is_match(&path))
    }
}

/// A short piece of `text` around the byte range `start..end`.
fn snippet(text: &str, start: usize, end: usize) -> String {
    let from = text[..start]
        .char_indices()
        .rev()
        .take(SNIPPET_BEFORE)
        .last()
        .map(|(index, _)| index)
        .unwrap_or(start);
    let to = text[end..]
        .char_indices()
        .nth(SNIPPET_AFTER)
        .map(|(index, _)| end + index)
        .unwrap_or(text.len());
    format!(
        "{}{}{}",
        if from > 0 { "…" } else { "" },
        &text[from..to],
        if to < text.len() { "…" } else { "" }
    )
}

fn limit_chars(text: &str, chars: usize) -> String {
    text.chars().take(chars).collect()
}

fn note_hits(text: &str, matcher: &Matcher) -> Vec<SearchHit> {
    let mut hits: Vec<SearchHit> = text
        .lines()
        .enumerate()
        .filter_map(|(index, line)| {
            let (start, end) = matcher.first_match(line)?;
            Some(SearchHit {
                line: Some(index + 1),
                page: None,
                preview: limit_chars(line.trim(), LINE_PREVIEW_CHARS),
                matched: Some(limit_chars(&line[start..end], MATCHED_CHARS))
                    .filter(|matched| !matched.is_empty()),
            })
        })
        .collect();
    if hits.is_empty() {
        // A regular expression that spans several lines.
        if let Some((start, end)) = matcher.first_match(text) {
            hits.push(SearchHit {
                line: Some(text[..start].matches('\n').count() + 1),
                page: None,
                preview: limit_chars(text[start..end].trim(), LINE_PREVIEW_CHARS),
                matched: None,
            });
        }
    }
    hits
}

fn pdf_hit(text: &str, page: u32, matcher: &Matcher) -> SearchHit {
    let (start, end) = matcher.first_match(text).unwrap_or((0, 0));
    SearchHit {
        line: None,
        page: Some(page),
        preview: snippet(text, start, end),
        matched: Some(limit_chars(&text[start..end], MATCHED_CHARS))
            .filter(|matched| !matched.is_empty()),
    }
}

struct Found {
    score: f64,
    name_match: bool,
    hits: Vec<SearchHit>,
}

fn file_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string())
}

pub fn run_search(
    db: &Path,
    roots: &[PathBuf],
    query: &str,
    options: &SearchOptions,
    limits: &Limits,
) -> Result<SearchOutput, String> {
    let terms = split_terms(query);
    let empty = SearchOutput {
        files: Vec::new(),
        result_count: 0,
        truncated: None,
    };
    if terms.is_empty() {
        return Ok(empty);
    }
    let matcher = Matcher::new(&terms, options)?;
    let filter = PathFilter::new(options)?;
    if roots.is_empty() || !db.exists() {
        return Ok(empty);
    }
    let started = Instant::now();
    let conn = index_db::open_db(db)?;
    let prefixes: Vec<String> = roots.iter().map(|root| root_prefix(root)).collect();
    let (prefix_sql, prefix_values) = prefix_clause("p.path", &prefixes);
    let mut found: BTreeMap<String, Found> = BTreeMap::new();
    let mut result_count = 0usize;
    let mut truncated: Option<String> = None;
    let sql_err = |err: rusqlite::Error| err.to_string();
    let limit_message = format!("Showing the first {} results.", limits.max_results);

    // File names.
    {
        let (clause, values) = prefix_clause("path", &prefixes);
        let mut statement = conn
            .prepare(&format!("SELECT path FROM files WHERE {clause}"))
            .map_err(sql_err)?;
        let mut rows = statement.query(params_from_iter(values)).map_err(sql_err)?;
        while let Some(row) = rows.next().map_err(sql_err)? {
            let path: String = row.get(0).map_err(sql_err)?;
            if matcher.matches_all(&file_name(&path)) && filter.allows(&path) {
                found.insert(
                    path,
                    Found {
                        score: f64::MIN,
                        name_match: true,
                        hits: Vec::new(),
                    },
                );
                result_count += 1;
                if result_count >= limits.max_results {
                    truncated = Some(limit_message.clone());
                    break;
                }
            }
        }
    }

    // Contents.
    if truncated.is_none() {
        let fts = fts_query(&terms, options);
        let sql = if fts.is_some() {
            format!(
                "SELECT p.path, p.page, p.text, bm25(pages_fts) FROM pages_fts
                 JOIN pages p ON p.id = pages_fts.rowid
                 WHERE pages_fts MATCH ? AND {prefix_sql} ORDER BY bm25(pages_fts)"
            )
        } else {
            format!(
                "SELECT p.path, p.page, p.text, 0.0 FROM pages p WHERE {prefix_sql} ORDER BY p.path, p.page"
            )
        };
        let mut values: Vec<Value> = fts.iter().map(|query| Value::Text(query.clone())).collect();
        values.extend(prefix_values);
        let mut statement = conn.prepare(&sql).map_err(sql_err)?;
        let mut rows = statement.query(params_from_iter(values)).map_err(sql_err)?;
        let mut seen = 0usize;
        while let Some(row) = rows.next().map_err(sql_err)? {
            seen += 1;
            if fts.is_some() && seen > limits.max_candidates {
                truncated = Some(
                    "Many pages match. Showing the best ones; refine your search to see others."
                        .to_string(),
                );
                break;
            }
            if seen % 64 == 0 && started.elapsed() > limits.deadline {
                truncated = Some(format!(
                    "The search was stopped after {} seconds.",
                    limits.deadline.as_secs()
                ));
                break;
            }
            let path: String = row.get(0).map_err(sql_err)?;
            let page: u32 = row.get(1).map_err(sql_err)?;
            let text: String = row.get(2).map_err(sql_err)?;
            let score: f64 = row.get(3).map_err(sql_err)?;
            if !filter.allows(&path) || !matcher.matches_all(&text) {
                continue;
            }
            let hits = if page == 0 {
                note_hits(&text, &matcher)
            } else {
                vec![pdf_hit(&text, page, &matcher)]
            };
            let entry = found.entry(path).or_insert(Found {
                score,
                name_match: false,
                hits: Vec::new(),
            });
            if !entry.name_match {
                entry.score = entry.score.min(score);
            }
            let room = limits.max_results.saturating_sub(result_count);
            let added = hits.len().min(room);
            result_count += added;
            // A file that was found by name was already counted once.
            if entry.name_match && entry.hits.is_empty() && added > 0 {
                result_count -= 1;
            }
            entry.hits.extend(hits.into_iter().take(room));
            if result_count >= limits.max_results {
                truncated = Some(limit_message.clone());
                break;
            }
        }
    }

    let mut files: Vec<(String, Found)> = found.into_iter().collect();
    files.sort_by(|a, b| a.1.score.total_cmp(&b.1.score).then_with(|| a.0.cmp(&b.0)));
    for (_, file) in &mut files {
        file.hits.sort_by_key(|hit| (hit.page, hit.line));
    }
    let files = files
        .into_iter()
        .map(|(path, found)| SearchFile {
            name: file_name(&path),
            kind: workspace::file_kind(Path::new(&path)).unwrap_or("markdown"),
            path,
            name_match: found.name_match,
            hits: found.hits,
        })
        .collect();
    Ok(SearchOutput {
        files,
        result_count,
        truncated,
    })
}

#[tauri::command]
pub async fn search_workspaces(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    index: State<'_, Arc<IndexState>>,
    query: String,
    options: SearchOptions,
) -> Result<SearchResponse, String> {
    let roots = workspace::search_roots(&state)?;
    let db = index_db::db_path(&app)?;
    let status = index.snapshot();
    let output = tauri::async_runtime::spawn_blocking(move || {
        run_search(&db, &roots, &query, &options, &Limits::default())
    })
    .await
    .map_err(|err| err.to_string())??;
    Ok(SearchResponse {
        output,
        index: status,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::indexer::index_file;
    use crate::pdf_extract::{ExtractError, ExtractMode, Extraction};
    use std::fs;
    use std::time::UNIX_EPOCH;

    struct Fixture {
        dir: PathBuf,
        db: PathBuf,
    }

    impl Fixture {
        fn new(name: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let dir = std::env::temp_dir().join(format!(
                "syntex-search-{name}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(dir.join("docs")).unwrap();
            let db = dir.join("index.sqlite3");
            Self { dir, db }
        }

        fn root(&self) -> PathBuf {
            self.dir.join("docs")
        }

        fn note(&self, name: &str, text: &str) {
            let path = self.root().join(name);
            fs::write(&path, text).unwrap();
            let mut conn = index_db::open_db(&self.db).unwrap();
            let no_pdfs =
                |_: ExtractMode, _: &Path| Err(ExtractError::Failed("not a pdf".to_string()));
            index_file(&mut conn, &path, &no_pdfs).unwrap();
        }

        fn pdf(&self, name: &str, pages: &[&str]) {
            let path = self.root().join(name);
            fs::write(&path, b"%PDF").unwrap();
            let mut conn = index_db::open_db(&self.db).unwrap();
            let pages: Vec<(u32, String)> = pages
                .iter()
                .enumerate()
                .map(|(i, t)| (i as u32 + 1, t.to_string()))
                .collect();
            let fake = move |_: ExtractMode, _: &Path| {
                Ok(Extraction {
                    pages: pages.clone(),
                })
            };
            index_file(&mut conn, &path, &fake).unwrap();
        }

        fn search(&self, query: &str, options: SearchOptions) -> SearchOutput {
            run_search(
                &self.db,
                &[self.root()],
                query,
                &options,
                &Limits::default(),
            )
            .unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    fn names(output: &SearchOutput) -> Vec<&str> {
        output.files.iter().map(|file| file.name.as_str()).collect()
    }

    #[test]
    fn terms_keep_quoted_phrases_together() {
        assert_eq!(
            split_terms(r#"alpha "beta gamma"  delta"#),
            vec!["alpha", "beta gamma", "delta"]
        );
        assert!(split_terms("   ").is_empty());
    }

    #[test]
    fn all_words_must_appear_in_any_order_across_lines() {
        let fixture = Fixture::new("words");
        fixture.note("plan.md", "Quarterly\nbudget report\nfor the team");
        fixture.note("other.md", "budget only");
        fixture.pdf(
            "book.pdf",
            &["intro page", "the report about the budget is here"],
        );

        let output = fixture.search("report budget", SearchOptions::default());
        assert_eq!(output.files.len(), 2);
        let pdf = output
            .files
            .iter()
            .find(|file| file.name == "book.pdf")
            .unwrap();
        assert_eq!((pdf.hits.len(), pdf.hits[0].page), (1, Some(2)));
        assert!(pdf.hits[0].preview.contains("report"));
        assert_eq!(pdf.hits[0].matched.as_deref(), Some("report"));
        let note = output
            .files
            .iter()
            .find(|file| file.name == "plan.md")
            .unwrap();
        assert_eq!(
            note.hits.iter().map(|hit| hit.line).collect::<Vec<_>>(),
            vec![Some(2)]
        );
    }

    #[test]
    fn short_words_and_phrases_work() {
        let fixture = Fixture::new("short");
        fixture.note("a.md", "go to the next page\nsomething else");
        fixture.pdf("b.pdf", &["we go on and on"]);
        assert_eq!(
            fixture.search("go", SearchOptions::default()).files.len(),
            2
        );
        let phrase = fixture.search("\"the next\"", SearchOptions::default());
        assert_eq!(names(&phrase), vec!["a.md"]);
        assert!(
            fixture
                .search("\"next the\"", SearchOptions::default())
                .files
                .is_empty()
        );
    }

    #[test]
    fn case_and_whole_word_options() {
        let fixture = Fixture::new("options");
        fixture.note("a.md", "The Cat sat\nconcatenate it");
        let lines = |options: SearchOptions| -> Vec<Option<usize>> {
            fixture
                .search("cat", options)
                .files
                .iter()
                .flat_map(|file| file.hits.iter().map(|hit| hit.line))
                .collect()
        };
        assert_eq!(lines(SearchOptions::default()), vec![Some(1), Some(2)]);
        assert_eq!(
            lines(SearchOptions {
                case_sensitive: true,
                ..Default::default()
            }),
            vec![Some(2)]
        );
        assert_eq!(
            lines(SearchOptions {
                whole_word: true,
                ..Default::default()
            }),
            vec![Some(1)]
        );
    }

    #[test]
    fn regular_expressions_and_their_errors() {
        let fixture = Fixture::new("regex");
        fixture.note("a.md", "invoice 2024-11\nreceipt 1999");
        let options = SearchOptions {
            regex: true,
            ..Default::default()
        };
        let output = fixture.search(r"\d{4}-\d{2}", options.clone());
        assert_eq!(output.files[0].hits.len(), 1);
        let err = run_search(
            &fixture.db,
            &[fixture.root()],
            "(",
            &options,
            &Limits::default(),
        )
        .unwrap_err();
        assert!(err.starts_with("Invalid regular expression"), "{err}");
    }

    #[test]
    fn file_names_include_and_exclude_patterns() {
        let fixture = Fixture::new("names");
        fs::create_dir_all(fixture.root().join("archive")).unwrap();
        fixture.note("report.md", "nothing here");
        fixture.note("archive/old.md", "report from last year");
        fixture.pdf("report.pdf", &["a report page"]);

        let all = fixture.search("report", SearchOptions::default());
        assert_eq!(all.files.len(), 3);
        assert!(
            all.files
                .iter()
                .find(|file| file.name == "report.md")
                .unwrap()
                .name_match
        );
        let only_pdf = fixture.search(
            "report",
            SearchOptions {
                include: "*.pdf".into(),
                ..Default::default()
            },
        );
        assert_eq!(names(&only_pdf), vec!["report.pdf"]);
        let no_archive = fixture.search(
            "report",
            SearchOptions {
                exclude: "archive".into(),
                ..Default::default()
            },
        );
        assert_eq!(no_archive.files.len(), 2);
        let bad = SearchOptions {
            include: "[".into(),
            ..Default::default()
        };
        assert!(
            run_search(
                &fixture.db,
                &[fixture.root()],
                "x",
                &bad,
                &Limits::default()
            )
            .is_err()
        );
    }

    #[test]
    fn only_open_folders_are_searched() {
        let fixture = Fixture::new("roots");
        fixture.note("a.md", "needle here");
        let other = fixture.dir.join("other");
        fs::create_dir_all(&other).unwrap();
        let output = run_search(
            &fixture.db,
            &[other],
            "needle",
            &SearchOptions::default(),
            &Limits::default(),
        )
        .unwrap();
        assert!(output.files.is_empty());
    }

    #[test]
    fn results_are_limited_and_the_limit_is_reported() {
        let fixture = Fixture::new("limit");
        fixture.note("a.md", &"match\n".repeat(50));
        let limits = Limits {
            max_results: 10,
            ..Limits::default()
        };
        let output = run_search(
            &fixture.db,
            &[fixture.root()],
            "match",
            &SearchOptions::default(),
            &limits,
        )
        .unwrap();
        assert_eq!((output.result_count, output.files[0].hits.len()), (10, 10));
        assert!(output.truncated.is_some());
    }

    #[test]
    fn snippet_centers_on_the_match() {
        let text = format!("{} Needle {}", "a".repeat(200), "b".repeat(200));
        let start = text.find("Needle").unwrap();
        let preview = snippet(&text, start, start + 6);
        assert!(preview.contains("Needle"));
        assert!(preview.starts_with('…') && preview.ends_with('…'));
        assert!(preview.chars().count() < 200);
    }
}
