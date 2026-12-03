//! Reading the text of PDFs. PDFium parses files from unknown sources, so the
//! app never does this in its own process: it starts itself again in a small
//! "helper" mode (see `run_helper_if_requested`) and reads the result from the
//! helper's output. A crash, hang or huge file in PDFium then only costs one
//! helper process, which is killed after a timeout.

use pdfium_render::prelude::*;
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

pub const HELPER_FLAG: &str = "--syntex-pdf-helper";
/// Only this many pages of a scanned PDF are recognized with OCR.
pub const OCR_MAX_PAGES: u32 = 100;
pub const TEXT_TIMEOUT: Duration = Duration::from_secs(120);
pub const OCR_TIMEOUT: Duration = Duration::from_secs(20 * 60);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExtractMode {
    /// The text layer of the PDF.
    Text,
    /// Recognized text of the page images.
    Ocr,
}

impl ExtractMode {
    fn as_arg(self) -> &'static str {
        match self {
            ExtractMode::Text => "text",
            ExtractMode::Ocr => "ocr",
        }
    }

    fn from_arg(arg: &str) -> Option<Self> {
        match arg {
            "text" => Some(ExtractMode::Text),
            "ocr" => Some(ExtractMode::Ocr),
            _ => None,
        }
    }
}

/// Pages that have text, as (1-based page number, text with single spaces).
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
pub struct Extraction {
    pub pages: Vec<(u32, String)>,
}

/// Why a PDF could not be read.
#[derive(Debug, Clone, PartialEq)]
pub enum ExtractError {
    /// The reader itself cannot work right now (no PDFium library, no OCR language).
    /// Nothing should be remembered about the file.
    Unavailable(String),
    /// This file is damaged, protected, or took too long.
    Failed(String),
}

impl std::fmt::Display for ExtractError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ExtractError::Unavailable(message) | ExtractError::Failed(message) => {
                f.write_str(message)
            }
        }
    }
}

pub fn normalize(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The PDFium library is loaded once per process; later calls reuse it.
pub fn bind_pdfium(dirs: &[PathBuf]) -> Result<Pdfium, ExtractError> {
    for dir in dirs {
        let library = Pdfium::pdfium_platform_library_name_at_path(dir);
        if library.exists() {
            return match Pdfium::bind_to_library(&library) {
                Ok(bindings) => Ok(Pdfium::new(bindings)),
                Err(PdfiumError::PdfiumLibraryBindingsAlreadyInitialized) => Ok(Pdfium::default()),
                Err(err) => Err(ExtractError::Unavailable(format!(
                    "Could not load the PDFium library: {err}"
                ))),
            };
        }
    }
    match Pdfium::bind_to_system_library() {
        Ok(bindings) => Ok(Pdfium::new(bindings)),
        Err(PdfiumError::PdfiumLibraryBindingsAlreadyInitialized) => Ok(Pdfium::default()),
        Err(_) => Err(ExtractError::Unavailable(
            "The PDFium library was not found. Run `pnpm fetch:pdfium` or reinstall SynTex."
                .to_string(),
        )),
    }
}

fn extract_text(pdfium: &Pdfium, path: &Path) -> Result<Extraction, ExtractError> {
    let failed = |err: PdfiumError| ExtractError::Failed(err.to_string());
    let document = pdfium.load_pdf_from_file(path, None).map_err(failed)?;
    let mut pages = Vec::new();
    for (index, page) in document.pages().iter().enumerate() {
        let text = normalize(&page.text().map_err(failed)?.all());
        if !text.is_empty() {
            pages.push((index as u32 + 1, text));
        }
    }
    Ok(Extraction { pages })
}

/// Reads a PDF in this process. Used by the helper, and directly by tests.
pub fn extract_in_process(
    mode: ExtractMode,
    path: &Path,
    lib_dirs: &[PathBuf],
) -> Result<Extraction, ExtractError> {
    let pdfium = bind_pdfium(lib_dirs)?;
    match mode {
        ExtractMode::Text => extract_text(&pdfium, path),
        ExtractMode::Ocr => crate::ocr::recognize_pdf(&pdfium, path, OCR_MAX_PAGES),
    }
}

/// When the app was started as a helper, does that job and returns the exit
/// code (0 done, 1 this file failed, 2 the reader is unavailable). Returns
/// `None` for a normal start.
pub fn run_helper_if_requested() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != HELPER_FLAG {
        return None;
    }
    let result = (|| {
        let mode = args
            .next()
            .and_then(|arg| ExtractMode::from_arg(&arg.to_string_lossy()))
            .ok_or_else(|| ExtractError::Failed("Missing or unknown mode".to_string()))?;
        let pdf = PathBuf::from(
            args.next()
                .ok_or_else(|| ExtractError::Failed("Missing PDF path".to_string()))?,
        );
        let mut lib_dirs = Vec::new();
        while let Some(flag) = args.next() {
            if flag != "--lib-dir" {
                return Err(ExtractError::Failed(format!(
                    "Unknown argument {}",
                    flag.to_string_lossy()
                )));
            }
            let dir = args
                .next()
                .ok_or_else(|| ExtractError::Failed("Missing library folder".to_string()))?;
            lib_dirs.push(PathBuf::from(dir));
        }
        extract_in_process(mode, &pdf, &lib_dirs)
    })();
    match result {
        Ok(extraction) => match serde_json::to_writer(std::io::stdout().lock(), &extraction) {
            Ok(()) => Some(0),
            Err(err) => {
                eprintln!("Could not write the result: {err}");
                Some(1)
            }
        },
        Err(err) => {
            eprintln!("{err}");
            Some(if matches!(err, ExtractError::Unavailable(_)) {
                2
            } else {
                1
            })
        }
    }
}

/// Runs `command` and collects its output; the process is killed when it
/// runs longer than `timeout`.
pub fn run_with_timeout(mut command: Command, timeout: Duration) -> Result<Output, ExtractError> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let unavailable = |err: std::io::Error| {
        ExtractError::Unavailable(format!("Could not start the PDF reader: {err}"))
    };
    let mut child = command.spawn().map_err(unavailable)?;
    fn drain(mut pipe: impl Read + Send + 'static) -> std::thread::JoinHandle<Vec<u8>> {
        std::thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = pipe.read_to_end(&mut buffer);
            buffer
        })
    }
    let stdout = drain(child.stdout.take().expect("stdout is piped"));
    let stderr = drain(child.stderr.take().expect("stderr is piped"));
    let started = Instant::now();
    let status = loop {
        match child.try_wait().map_err(unavailable)? {
            Some(status) => break Some(status),
            None if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    let stdout = stdout.join().unwrap_or_default();
    let stderr = stderr.join().unwrap_or_default();
    match status {
        Some(status) => Ok(Output {
            status,
            stdout,
            stderr,
        }),
        None => Err(ExtractError::Failed(format!(
            "Reading the PDF took longer than {} seconds and was stopped",
            timeout.as_secs()
        ))),
    }
}

/// Reads a PDF in a separate helper process started from `exe`.
pub fn extract_in_child(
    exe: &Path,
    mode: ExtractMode,
    pdf: &Path,
    lib_dirs: &[PathBuf],
    timeout: Duration,
) -> Result<Extraction, ExtractError> {
    let mut command = Command::new(exe);
    command.arg(HELPER_FLAG).arg(mode.as_arg()).arg(pdf);
    for dir in lib_dirs {
        command.arg("--lib-dir").arg(OsString::from(dir));
    }
    let output = run_with_timeout(command, timeout)?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let message = if message.is_empty() {
            format!("The PDF reader stopped unexpectedly ({})", output.status)
        } else {
            message
        };
        return Err(if output.status.code() == Some(2) {
            ExtractError::Unavailable(message)
        } else {
            ExtractError::Failed(message)
        });
    }
    serde_json::from_slice(&output.stdout)
        .map_err(|err| ExtractError::Failed(format!("Unreadable PDF reader output: {err}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_helper_that_runs_too_long_is_stopped() {
        let command = if cfg!(windows) {
            let mut command = Command::new("powershell");
            command.args(["-NoProfile", "-Command", "Start-Sleep -Seconds 30"]);
            command
        } else {
            let mut command = Command::new("sleep");
            command.arg("30");
            command
        };
        let started = Instant::now();
        let err = run_with_timeout(command, Duration::from_millis(300)).unwrap_err();
        assert!(err.to_string().contains("stopped"), "{err}");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn output_of_a_finished_process_is_collected() {
        let command = if cfg!(windows) {
            let mut command = Command::new("cmd");
            command.args(["/C", "echo hello"]);
            command
        } else {
            let mut command = Command::new("echo");
            command.arg("hello");
            command
        };
        let output = run_with_timeout(command, Duration::from_secs(20)).unwrap();
        assert!(output.status.success());
        assert!(String::from_utf8_lossy(&output.stdout).contains("hello"));
    }
}
