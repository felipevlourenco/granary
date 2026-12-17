import type { TourStep } from "@/components/tour";

export const TOUR_STEPS: TourStep[] = [
  { key: "bill", targets: ['[data-tour="cards-bill-total"]', '[data-tour="cards-bill-header"]'] },
  { key: "upcoming", targets: ['[data-tour="cards-upcoming"]'] },
  { key: "payment", targets: ['[data-tour="cards-pay-bill"]'] },
  { key: "add", targets: ['[data-tour="cards-add"]'] },
];
