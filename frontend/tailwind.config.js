const c = (v) => `rgb(var(--${v}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        bg: c("bg"),
        surface: c("surface"),
        "surface-elevated": c("surface-elevated"),
        line: c("line"),
        ink: c("ink"),
        main: c("ink"),
        muted: c("muted"),
        accent: c("accent"),
        ok: c("ok"),
        bad: c("bad"),
        warn: c("warn"),
        success: c("ok"),
        danger: c("bad"),
        warning: c("warn"),
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', "system-ui", "sans-serif"],
      },
      borderRadius: {
        DEFAULT: "6px",
      },
    },
  },
};
