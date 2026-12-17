import type { TourStep } from "@/components/tour";

// Painel's tour (T127): each step's copy is `tour.dashboard.<key>Title` and `Body`. The cards in page order, then the nav.
export const DASHBOARD_TOUR_STEPS: TourStep[] = [
  { key: "month", targets: [".month-hero"] },
  { key: "categories", targets: [".category-list"] },
  { key: "income", targets: [".income-split"] },
  { key: "balances", targets: [".section-card.balances"] },
  { key: "result", targets: [".dashboard-annual"] },
  { key: "transactions", targets: ['.app-nav a[href="/transactions"]', ".app-burger"] },
  { key: "budget", targets: ['.app-nav a[href="/budget"]', ".app-burger"] },
  { key: "setup", targets: ['.app-nav a[href="/cadastros"]', ".app-burger"] },
  { key: "settings", targets: ['.app-nav a[href="/configuracoes"]', ".app-burger"] },
];
