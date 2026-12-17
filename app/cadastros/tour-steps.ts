import type { TourStep } from "@/components/tour";

export const TOUR_STEPS: TourStep[] = [
  { key: "accounts", targets: ['[data-tour="setup-add-accounts"]', '[data-tour="setup-tab-accounts"]'] },
  { key: "categories", targets: ['[data-tour="setup-add-categories"]', '[data-tour="setup-tab-categories"]'] },
  { key: "methods", targets: ['[data-tour="setup-add-methods"]', '[data-tour="setup-tab-methods"]'] },
  { key: "archived", targets: ['[data-tour="setup-tab-archived"]'] },
];
