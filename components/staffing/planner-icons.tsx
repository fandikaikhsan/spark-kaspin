const paths = {
  back: "m14 6-6 6 6 6M8 12h12",
  staffing: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-4M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  refresh: "M20 7v5h-5M4 17v-5h5M5.6 8a7 7 0 0 1 11.6-3L20 8M4 16l2.8 3A7 7 0 0 0 18.4 16",
  undo: "M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2",
  settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Z",
  shuffle: "M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c2 0 3-2 5-5m2-2c2-3 3-5 5-5h3m-4-4 4 4-4 4",
  plus: "M12 5v14M5 12h14",
};
export function PlannerIcon({ name }: { name: keyof typeof paths }) { return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>; }
