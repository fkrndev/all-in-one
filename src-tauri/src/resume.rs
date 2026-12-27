//! The text of a CV or another document the user gives the call assistant. It is read on this computer.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const MOST: u64 = 20 * 1024 * 1024;

/// The words of a Word document: paragraphs and line breaks stay, everything else in the markup goes.
fn words(xml: &str) -> String {
    let xml = regex::Regex::new(r"</w:p>|<w:br[^>]*/>").unwrap().replace_all(xml, "\n");
    let xml = regex::Regex::new(r"<w:tab[^>]*/>").unwrap().replace_all(&xml, " ");
    let text = regex::Regex::new(r"<[^>]*>").unwrap().replace_all(&xml, "");
    text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

/// Without the gaps that the layout of a page leaves behind.
fn tidy(text: &str) -> String {
    let mut out = String::new();
    let mut empty = 0;
    for line in text.lines().map(|line| line.split_whitespace().collect::<Vec<_>>().join(" ")) {
        empty = if line.is_empty() { empty + 1 } else { 0 };
        if empty < 2 {
            out.push_str(&line);
            out.push('\n');
        }
    }
    out.trim().to_owned()
}

fn word(path: &Path) -> Result<String, String> {
    // A Word document is a zip file, which the `tar` of Windows can open.
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows folder not found")?).join("System32/tar.exe");
    let mut command = Command::new(system);
    command.args(["-xOf"]).arg(path).arg("word/document.xml").stdin(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // CREATE_NO_WINDOW
    let out = command.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err("This does not look like a Word document. Save it as .docx or PDF and try again.".into());
    }
    Ok(words(&String::from_utf8_lossy(&out.stdout)))
}

fn text(path: &Path) -> Result<String, String> {
    let size = path.metadata().map_err(|e| format!("The file could not be read: {e}"))?.len();
    if size > MOST {
        return Err("This file is larger than 20 MB.".into());
    }
    let kind = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    let text = match kind.as_str() {
        // The library gives up on some damaged files with a panic, which must not reach further than here.
        "pdf" => std::panic::catch_unwind(|| pdf_extract::extract_text(path)).ok().and_then(Result::ok).ok_or("This PDF could not be read. Paste the text instead.")?,
        "docx" => word(path)?,
        "txt" | "md" => String::from_utf8_lossy(&std::fs::read(path).map_err(|e| e.to_string())?).into_owned(),
        _ => return Err("Choose a PDF, Word (.docx) or text file.".into()),
    };
    let text = tidy(&text);
    if text.chars().filter(|c| c.is_alphanumeric()).count() < 30 {
        return Err("There is no text in this file; it may be a scan. Paste the text instead.".into());
    }
    Ok(text)
}

#[tauri::command]
pub async fn document_text(path: PathBuf) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || text(&path)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// A PDF with one line, written by hand.
    fn pdf(line: &str) -> Vec<u8> {
        let stream = format!("BT /F1 12 Tf 72 720 Td ({line}) Tj ET");
        let parts = ["<< /Type /Catalog /Pages 2 0 R >>".to_owned(), "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".into(), "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".into(), format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()), "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into()];
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut places = Vec::new();
        for (i, part) in parts.iter().enumerate() {
            places.push(out.len());
            write!(out, "{} 0 obj\n{part}\nendobj\n", i + 1).unwrap();
        }
        let start = out.len();
        write!(out, "xref\n0 6\n0000000000 65535 f \n").unwrap();
        places.iter().for_each(|at| write!(out, "{at:010} 00000 n \n").unwrap());
        write!(out, "trailer << /Size 6 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF").unwrap();
        out
    }

    #[test]
    fn a_cv_is_read_whatever_it_was_written_with() {
        let room = tempfile::tempdir().unwrap();
        let at = |name: &str, data: &[u8]| { let path = room.path().join(name); std::fs::write(&path, data).unwrap(); path };
        assert_eq!(text(&at("cv.txt", b"Five years of   TypeScript and React\r\n\r\n\r\n\r\nLed a team")).unwrap(), "Five years of TypeScript and React\n\nLed a team");
        assert!(text(&at("cv.pdf", &pdf("Five years of TypeScript and React work"))).unwrap().contains("Five years of TypeScript"));
        assert_eq!(tidy(&words("<w:p><w:r><w:t>Tom &amp; Co</w:t></w:r></w:p><w:p><w:t>2020</w:t><w:tab/><w:t>Lead</w:t></w:p>")), "Tom & Co\n2020 Lead");
        for bad in [at("cv.pdf", b"%PDF-1.4 broken"), at("cv.exe", b"MZ"), at("empty.txt", b"  "), at("cv.docx", b"not a zip")] {
            assert!(text(&bad).is_err(), "{}", bad.display());
        }
    }
}
