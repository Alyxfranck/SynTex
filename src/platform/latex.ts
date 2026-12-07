import { invoke } from "@tauri-apps/api/core";
import { requireDesktop } from "@/platform/workspace";
import type { LatexCompileResult } from "@/core/types";

export function compileLatex(path: string, fast = false): Promise<LatexCompileResult> {
  requireDesktop();
  return invoke<LatexCompileResult>("compile_latex", { path, fast });
}
