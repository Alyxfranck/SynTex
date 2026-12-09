import { invoke } from "@tauri-apps/api/core";
import { requireDesktop } from "@/platform/workspace";
import type {
  LatexCompileResult,
  LatexReferences,
  SyncTexForwardResult,
  SyncTexInverseResult,
} from "@/core/types";

export function compileLatex(path: string, fast = false): Promise<LatexCompileResult> {
  requireDesktop();
  return invoke<LatexCompileResult>("compile_latex", { path, fast });
}

export function synctexForward(
  texPath: string,
  line: number,
  mainTexPath: string | null = null,
): Promise<SyncTexForwardResult | null> {
  requireDesktop();
  return invoke<SyncTexForwardResult | null>("synctex_forward", { texPath, line, mainTexPath });
}

export function synctexInverse(
  pdfPath: string,
  page: number,
  x: number,
  y: number,
  mainTexPath: string | null = null,
): Promise<SyncTexInverseResult | null> {
  requireDesktop();
  return invoke<SyncTexInverseResult | null>("synctex_inverse", { pdfPath, page, x, y, mainTexPath });
}

export function scanLatexReferences(
  texPath: string,
  mainTexPath: string | null = null,
): Promise<LatexReferences> {
  requireDesktop();
  return invoke<LatexReferences>("scan_latex_references", { texPath, mainTexPath });
}

export function clearLatexCache(path: string): Promise<void> {
  requireDesktop();
  return invoke<void>("clear_latex_cache", { path });
}

export function exportLatexPdf(pdfPath: string): Promise<string | null> {
  requireDesktop();
  return invoke<string | null>("export_latex_pdf", { pdfPath });
}
