const paths = {
  arrow: "M5 12h13m-5-5 5 5-5 5",
  down: "M12 5v14m-5-5 5 5 5-5",
  up: "M12 19V5m-5 5 5-5 5 5",
  code: "m9 6-6 6 6 6m6-12 6 6-6 6",
  image: "M4 4h16v16H4zM4 17l5-5 4 4 3-3 4 4M15 8h.01",
  pen: "m4 20 4-1 11-11-3-3L5 16l-1 4Zm10-13 3 3",
  book: "M3 5c4-1 7 0 9 2 2-2 5-3 9-2v13c-4-1-7 0-9 2-2-2-5-3-9-2V5Zm9 2v13",
  spark: "M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10C8 12 12 8 12 2Z",
  bolt: "m13 2-9 12h7l-1 8 10-12h-7l1-8Z",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm5 11.5L20 20",
  pin: "m9 3 8 3-2 4 2 4-10 2 3-5-1-8ZM7 16l-3 5",
  plus: "M12 5v14M5 12h14",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "m6 6 12 12M18 6 6 18",
  clip: "m8 13 7-7a3 3 0 0 1 4 4L9 20a4 4 0 0 1-6-6L13 4",
  layers: "m3 9 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5m-18 4 9 5 9-5",
  download: "M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4",
  copy: "M8 8h12v12H8zM4 16V4h12",
  refresh: "M20 10a8 8 0 1 0 0 4M20 4v6h-6",
  chevron: "m7 10 5 5 5-5",
} as const;

export function LandingIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
