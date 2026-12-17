import type { TourStep } from "@/components/tour";

export const TOUR_STEPS: TourStep[] = [
  { key: "charts", targets: ['[data-tour="analysis-heatmap"]'] },
  { key: "pace", targets: ['[data-tour="analysis-pace"]'] },
];
