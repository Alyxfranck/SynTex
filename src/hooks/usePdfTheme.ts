import { useState } from "react";
import type { PdfTheme } from "@/core/types";

export function usePdfTheme() {
  const [pdfTheme, setPdfTheme] = useState<PdfTheme>("light");

  return {
    pdfTheme,
    togglePdfTheme: () => setPdfTheme((current) => (current === "dark" ? "light" : "dark")),
  };
}
