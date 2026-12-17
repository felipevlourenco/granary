import type { TourStep } from "@/components/tour";

export const TOUR_STEPS: TourStep[] = [
  { key: "summary", targets: ['[data-tour="investments-summary"]', '[data-tour="investments-tab-summary"]'] },
  { key: "accounts", targets: ['[data-tour="investments-new-account"]', '[data-tour="investments-tab-accounts"]'] },
  { key: "evolution", targets: ['[data-tour="investments-measures"]', '[data-tour="investments-tab-evolution"]'] },
  { key: "interest", targets: ['[data-tour="investments-interest-views"]', '[data-tour="investments-tab-interest"]'] },
  { key: "exchangeRates", targets: ['[data-tour="investments-missing-rates"]'] },
];
