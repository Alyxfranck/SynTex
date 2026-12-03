//! OCR for scanned PDFs. Pages are drawn with PDFium and recognized with the
//! text recognition built into Windows (`Windows.Media.Ocr`), so nothing extra
//! has to be shipped. Other platforms have no OCR yet.

use crate::pdf_extract::{ExtractError, Extraction};
use pdfium_render::prelude::*;
use std::path::Path;

/// Whether this build of SynTex can recognize text in images.
pub const AVAILABLE: bool = cfg!(windows);

#[cfg(not(windows))]
pub fn recognize_pdf(
    _pdfium: &Pdfium,
    _path: &Path,
    _max_pages: u32,
) -> Result<Extraction, ExtractError> {
    Err(ExtractError::Unavailable(
        "OCR is not available on this platform yet.".to_string(),
    ))
}

#[cfg(windows)]
pub fn recognize_pdf(
    pdfium: &Pdfium,
    path: &Path,
    max_pages: u32,
) -> Result<Extraction, ExtractError> {
    use crate::pdf_extract::normalize;
    use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize};

    // An already initialized thread reports a harmless mode mismatch, which is fine to ignore.
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
    let engine = windows_engine()?;
    let failed = |message: String| ExtractError::Failed(message);
    let document = pdfium
        .load_pdf_from_file(path, None)
        .map_err(|err| failed(err.to_string()))?;
    let mut pages = Vec::new();
    for (index, page) in document.pages().iter().enumerate().take(max_pages as usize) {
        let (width, height, bytes) = render_page(&page, engine.max_dimension).map_err(failed)?;
        let text =
            normalize(&windows_recognize(&engine.engine, width, height, &bytes).map_err(failed)?);
        if !text.is_empty() {
            pages.push((index as u32 + 1, text));
        }
    }
    Ok(Extraction { pages })
}

#[cfg(windows)]
struct Engine {
    engine: windows::Media::Ocr::OcrEngine,
    max_dimension: u32,
}

#[cfg(windows)]
fn windows_engine() -> Result<Engine, ExtractError> {
    use windows::Globalization::Language;
    use windows::Media::Ocr::OcrEngine;
    use windows::core::HSTRING;

    let unavailable = || {
        ExtractError::Unavailable(
            "Windows has no OCR language installed. Add one under Settings > Time & language > Language & region."
                .to_string(),
        )
    };
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .or_else(|_| {
            OcrEngine::TryCreateFromLanguage(&Language::CreateLanguage(&HSTRING::from("en-US"))?)
        })
        .map_err(|_| unavailable())?;
    let max_dimension = OcrEngine::MaxImageDimension().map_err(|_| unavailable())?;
    Ok(Engine {
        engine,
        max_dimension,
    })
}

/// Draws the page at about 200 dpi (smaller if the engine limit requires) as BGRA bytes.
#[cfg(windows)]
fn render_page(page: &PdfPage, max_dimension: u32) -> Result<(i32, i32, Vec<u8>), String> {
    const DPI: f32 = 200.0;
    let points_wide = page.width().value.max(1.0);
    let points_high = page.height().value.max(1.0);
    let limit = max_dimension.saturating_sub(1) as f32;
    let scale = (DPI / 72.0)
        .min(limit / points_wide)
        .min(limit / points_high);
    let config = PdfRenderConfig::new().scale_page_by_factor(scale);
    let bitmap = page
        .render_with_config(&config)
        .map_err(|err| err.to_string())?;
    let (width, height) = (bitmap.width() as i32, bitmap.height() as i32);
    Ok((width, height, bitmap.as_raw_bytes().to_vec()))
}

#[cfg(windows)]
fn windows_recognize(
    engine: &windows::Media::Ocr::OcrEngine,
    width: i32,
    height: i32,
    bgra: &[u8],
) -> Result<String, String> {
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Storage::Streams::DataWriter;

    let writer = DataWriter::new().map_err(|err| err.to_string())?;
    writer.WriteBytes(bgra).map_err(|err| err.to_string())?;
    let buffer = writer.DetachBuffer().map_err(|err| err.to_string())?;
    let bitmap =
        SoftwareBitmap::CreateCopyFromBuffer(&buffer, BitmapPixelFormat::Bgra8, width, height)
            .map_err(|err| err.to_string())?;
    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(|err| err.to_string())?
        .join()
        .map_err(|err| err.to_string())?;
    Ok(result
        .Text()
        .map_err(|err| err.to_string())?
        .to_string_lossy())
}
