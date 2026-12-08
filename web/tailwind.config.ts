import type { Config } from "tailwindcss";
import { heroui } from "@heroui/react";
import path from "node:path";

const heroThemePath = path.dirname(require.resolve("@heroui/theme", {
  paths: [require.resolve("@heroui/react")],
}));

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    `${heroThemePath.replace(/\\/g, "/")}/**/*.{js,ts,jsx,tsx}`,
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
      },
    },
  },
  darkMode: "class",
  plugins: [heroui({
    themes: {
      dark: {
        colors: {
          background: "#090b13",
          foreground: "#e9ebf3",
          content1: "#121622",
          content2: "#1b2030",
          content3: "#272d3e",
          content4: "#343c50",
          default: {
            50: "#0e121e",
            100: "#1b2131",
            200: "#2a3246",
            300: "#3c465c",
            400: "#8190ae",
            500: "#a2abc1",
            600: "#bac3d9",
            700: "#d0d7e7",
            800: "#e1e6f1",
            900: "#f4f6fb",
            DEFAULT: "#313b51",
            foreground: "#e9ebf3",
          },
          primary: { DEFAULT: "#efc078", foreground: "#21180c" },
          secondary: { DEFAULT: "#9faee5", foreground: "#101525" },
          focus: "#efc078",
        },
      },
    },
  })],
};
export default config;
