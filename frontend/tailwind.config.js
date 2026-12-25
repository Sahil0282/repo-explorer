/** @type {import('tailwindcss').Config} */

// The look comes from green-bar printouts: striped computer paper that people
// used for reading code, marked up with a pen.
//
// One rule holds it together: `marker` (orange) is only ever used for code that
// an answer points to. Buttons and selected controls use `ink`.
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        paper: "#FFFFFF",
        bar: "#E4F2E1",          // the printed stripe
        mint: "#BCE0BE",         // coloured ground behind the paper
        forest: "#103A28",       // dark ground
        rule: "#C3D9C1",         // hairlines on paper
        ink: {
          DEFAULT: "#12241A",    // text, buttons
          soft: "#3B5145",       // secondary text
          faint: "#53675B",      // labels, line numbers (4.5:1 on `bar`)
        },
        marker: {
          DEFAULT: "#FFA552",    // the pen, behind text
          soft: "#FFD8B0",       // hover on marked things
          deep: "#B84300",       // the pen, as text or a small sign
        },
        removed: "#A3231B",      // deleted lines, failures
      },
      fontFamily: {
        display: ['"Special Gothic"', "system-ui", "sans-serif"],
        sans: ['"Public Sans"', "system-ui", "-apple-system", "sans-serif"],
        mono: ['"Sometype Mono"', "ui-monospace", "SFMono-Regular", "monospace"],
      },
      transitionTimingFunction: {
        feed: "cubic-bezier(0.23, 1, 0.32, 1)",
      },
    },
  },
  plugins: [],
}
