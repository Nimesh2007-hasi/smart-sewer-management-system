import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: { DEFAULT: "hsl(var(--primary))", foreground: "hsl(var(--primary-foreground))" },
        secondary: { DEFAULT: "hsl(var(--secondary))", foreground: "hsl(var(--secondary-foreground))" },
        muted: { DEFAULT: "hsl(var(--muted))", foreground: "hsl(var(--muted-foreground))" },
        accent: { DEFAULT: "hsl(var(--accent))", foreground: "hsl(var(--accent-foreground))" },
        card: { DEFAULT: "hsl(var(--card))", foreground: "hsl(var(--card-foreground))" },
        destructive: { DEFAULT: "hsl(var(--destructive))", foreground: "0 0% 100%" },
        navy: { 950: "#07162B", 900: "#0A1F3D", 800: "#10305A", 700: "#1A4378", 600: "#255A9B" },
        teal: { DEFAULT: "#0FA3A3", 700: "#0B7F80", 100: "#D5F1F0", 50: "#EAF8F7" },
        blue: { DEFAULT: "#1E6FD9", soft: "#E4EEFC" },
        ok: { DEFAULT: "#1E9E5A", soft: "#E3F5EB" },
        warn: { DEFAULT: "#B97500", soft: "#FFF1D2" },
        crit: { DEFAULT: "#D9342B", soft: "#FDE8E6" },
      },
      fontFamily: { sans: ["var(--font-plex)", "system-ui", "sans-serif"] },
      borderRadius: { lg: "var(--radius)", md: "calc(var(--radius) - 2px)", sm: "calc(var(--radius) - 4px)" },
    },
  },
  plugins: [animate],
};
export default config;
