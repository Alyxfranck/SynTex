//! Tests of the real PDF helper: the app's own executable started in helper
//! mode, with the bundled PDFium library (run `pnpm fetch:pdfium` first).

use pdfium_render::prelude::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use syntex_lib::pdf_extract::{
    ExtractError, ExtractMode, Extraction, bind_pdfium, extract_in_child,
};

const TIMEOUT: Duration = Duration::from_secs(120);

fn exe() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_syntex"))
}

fn lib_dirs() -> Vec<PathBuf> {
    vec![PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources")]
}

fn temp_dir(name: &str) -> PathBuf {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "syntex-helper-{name}-{}-{nonce}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn assemble(objects: &[Vec<u8>]) -> Vec<u8> {
    let mut pdf = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (index, object) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        pdf.extend(format!("{} 0 obj\n", index + 1).as_bytes());
        pdf.extend(object);
        pdf.extend(b"\nendobj\n");
    }
    let xref = pdf.len();
    pdf.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
    for offset in offsets {
        pdf.extend(format!("{offset:010} 00000 n \n").as_bytes());
    }
    pdf.extend(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        )
        .as_bytes(),
    );
    pdf
}

fn stream(dictionary: &str, data: &[u8]) -> Vec<u8> {
    let mut object = format!("<< {dictionary} /Length {} >>\nstream\n", data.len()).into_bytes();
    object.extend(data);
    object.extend(b"\nendstream");
    object
}

fn text_pdf(text: &str) -> Vec<u8> {
    let content = format!("BT /F1 28 Tf 72 700 Td ({text}) Tj ET");
    assemble(&[
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>"
            .to_vec(),
        stream("", content.as_bytes()),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec(),
    ])
}

/// A PDF that only contains a picture of the text, like a scan.
fn scanned_pdf(pdfium: &Pdfium, text_pdf_path: &Path) -> Vec<u8> {
    let document = pdfium.load_pdf_from_file(text_pdf_path, None).unwrap();
    let page = document.pages().get(0).unwrap();
    let bitmap = page
        .render_with_config(&PdfRenderConfig::new().scale_page_by_factor(2.0))
        .unwrap();
    let (width, height) = (bitmap.width() as usize, bitmap.height() as usize);
    let bgra = bitmap.as_raw_bytes();
    assert_eq!(bgra.len(), width * height * 4);
    let rgb: Vec<u8> = bgra
        .chunks_exact(4)
        .flat_map(|pixel| [pixel[2], pixel[1], pixel[0]])
        .collect();
    assemble(&[
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>"
            .to_vec(),
        stream("", b"q 612 0 0 792 0 0 cm /Im0 Do Q"),
        stream(
            &format!("/Type /XObject /Subtype /Image /Width {width} /Height {height} /ColorSpace /DeviceRGB /BitsPerComponent 8"),
            &rgb,
        ),
    ])
}

#[test]
fn the_helper_process_reads_the_text_of_a_pdf() {
    let dir = temp_dir("text");
    let pdf = dir.join("a.pdf");
    fs::write(&pdf, text_pdf("Quarterly needle report")).unwrap();
    let extraction =
        extract_in_child(&exe(), ExtractMode::Text, &pdf, &lib_dirs(), TIMEOUT).unwrap();
    assert_eq!(
        extraction,
        Extraction {
            pages: vec![(1, "Quarterly needle report".to_string())]
        }
    );
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_damaged_pdf_fails_without_harming_the_app() {
    let dir = temp_dir("broken");
    let pdf = dir.join("broken.pdf");
    fs::write(&pdf, b"this is not a pdf").unwrap();
    let err = extract_in_child(&exe(), ExtractMode::Text, &pdf, &lib_dirs(), TIMEOUT).unwrap_err();
    assert!(matches!(err, ExtractError::Failed(_)), "{err:?}");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_missing_pdfium_library_is_reported_as_unavailable() {
    let dir = temp_dir("library");
    let pdf = dir.join("a.pdf");
    fs::write(&pdf, text_pdf("text")).unwrap();
    let err = extract_in_child(
        &exe(),
        ExtractMode::Text,
        &pdf,
        &[dir.join("nowhere")],
        TIMEOUT,
    )
    .unwrap_err();
    assert!(matches!(err, ExtractError::Unavailable(_)), "{err:?}");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_scanned_pdf_has_no_text_but_ocr_reads_it() {
    let dir = temp_dir("ocr");
    let source = dir.join("source.pdf");
    fs::write(&source, text_pdf("Quarterly needle report")).unwrap();
    let pdfium = bind_pdfium(&lib_dirs()).unwrap();
    let scan = dir.join("scan.pdf");
    fs::write(&scan, scanned_pdf(&pdfium, &source)).unwrap();

    let text = extract_in_child(&exe(), ExtractMode::Text, &scan, &lib_dirs(), TIMEOUT).unwrap();
    assert!(text.pages.is_empty(), "a scan must have no text layer");

    match extract_in_child(&exe(), ExtractMode::Ocr, &scan, &lib_dirs(), TIMEOUT) {
        Ok(recognized) => {
            assert_eq!(recognized.pages.len(), 1);
            assert!(
                recognized.pages[0].1.to_lowercase().contains("needle"),
                "{:?}",
                recognized.pages
            );
        }
        // Windows without an OCR language (or another platform): nothing to verify.
        Err(ExtractError::Unavailable(message)) => eprintln!("OCR not available here: {message}"),
        Err(err) => panic!("{err:?}"),
    }
    drop(pdfium);
    fs::remove_dir_all(dir).unwrap();
}
