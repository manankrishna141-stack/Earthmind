import type { TechnicalTerm } from '../src/types/earthmind.ts';

/**
 * Modular Report Analysis Architecture (Prepared for Future Iteration)
 *
 * Current prototype supports image upload & plant analysis only.
 * PDF/document report analysis (soil health cards, lab reports) can be plugged in here
 * without changing the chat interface or instruction layer structure.
 */

export const REPORT_ANALYSIS_ENABLED = false;

export interface ReportAnalysisRequest {
  fileName: string;
  mimeType: string;
  base64Data: string;
  language: string;
}

export interface ReportAnalysisResult {
  summary: string;
  keyObservations: string[];
  measuredValues: Array<{ label: string; value: string; note?: string }>;
  generalSuggestions: string[];
  technicalTerms: TechnicalTerm[];
}
