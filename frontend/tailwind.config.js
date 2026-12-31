/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "Poppins", "system-ui", "-apple-system", "sans-serif"],
        display: ["Poppins", "Inter", "system-ui", "sans-serif"],
      },
      colors: {
        ocean: {
          50: "#f0f9ff",
          100: "#e0f2fe",
          200: "#bae6fd",
          300: "#7dd3fc",
          400: "#38bdf8",
          500: "#0ea5e9",
          600: "#0284c7",
          700: "#0369a1",
          800: "#075985",
          900: "#0c4a6e",
          950: "#061428",
        },
        navy: {
          900: "#0a1628",
          950: "#050d1a",
        },
      },
      boxShadow: {
        glass: "0 10px 40px -10px rgba(2, 132, 199, 0.14)",
        "glass-dark": "0 12px 44px -12px rgba(0, 0, 0, 0.65)",
      },
    },
  },
  plugins: [],
};
